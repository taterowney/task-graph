/**
 * Sync orchestration between the local document and Google Drive's appDataFolder.
 *
 * Robustness rules (PLAN §3), in priority order:
 *
 *  1. SUSPICION OF EMPTY/UNREADABLE REMOTE. If Drive returns an empty body,
 *     unparseable JSON, or a structurally invalid document, we treat it as a
 *     transient glitch — we DO NOT modify local data and we DO NOT push over it.
 *     We back off and report so the next attempt can recover.
 *  2. NON-EMPTY BEATS EMPTY, ALWAYS. When one side is empty and the other is
 *     not, the non-empty side wins regardless of timestamps. This protects both
 *     directions: a blank Drive copy can't wipe local, and a freshly-created
 *     empty local doc (new device) can't wipe real Drive data.
 *  3. OPTIMISTIC CONCURRENCY. We remember the Drive `headRevisionId` we synced
 *     from; a changed revision means the remote moved under us.
 *  4. HISTORY. Before any overwrite (local->remote or remote->local) of real
 *     data, the version being replaced is archived to a Drive history snapshot.
 *
 * Conflicts where both sides changed and both are non-empty are auto-resolved
 * last-writer-wins by `document.updatedAt`, with the loser archived to history.
 *
 * Returns a plain result object; applying a pulled document to the UI is the
 * caller's job (see useSync). This module is framework-agnostic.
 */

import { isEmptyDocument, validateDocument, DOCUMENT_VERSION } from "@/lib/model";
import {
  createFile,
  deleteFile,
  findFile,
  getContent,
  listByNameContains,
  updateContent,
} from "./driveClient";

const FILE_NAME = "taskgraph.json";
const HISTORY_PREFIX = "taskgraph.history-";
const MAX_HISTORY = 20;
const SYNC_META_KEY = "taskgraph:sync:meta";

/* ---- baseline meta (survives reloads) ----------------------------------- */
// { fileId, headRevisionId, localUpdatedAt }

function loadMeta() {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SYNC_META_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveMeta(meta) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
  } catch {
    /* best effort */
  }
}

export function clearSyncMeta() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(SYNC_META_KEY);
  } catch {
    /* best effort */
  }
}

/* ---- helpers ------------------------------------------------------------- */

const serialize = (doc) => JSON.stringify(doc);

/**
 * Parse + validate remote text. Returns the document, or null when the content
 * is empty / unparseable / invalid — i.e. "suspicious" and not to be trusted.
 */
function parseRemote(text) {
  if (text == null || text.trim() === "") return null; // blank body -> suspicious
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed && typeof parsed === "object" && parsed.version == null) {
    parsed.version = DOCUMENT_VERSION;
  }
  if (validateDocument(parsed).length > 0) return null;
  return parsed;
}

/** Archive a document as a timestamped history snapshot, then prune old ones. */
async function archive(token, doc) {
  if (!doc || isEmptyDocument(doc)) return; // nothing worth keeping
  const name = `${HISTORY_PREFIX}${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  try {
    await createFile(token, name, serialize(doc));
    await pruneHistory(token);
  } catch {
    // History is best-effort; never let it block the primary sync.
  }
}

async function pruneHistory(token) {
  const files = await listByNameContains(token, HISTORY_PREFIX); // newest first
  const stale = files.slice(MAX_HISTORY);
  await Promise.all(stale.map((f) => deleteFile(token, f.id).catch(() => {})));
}

/* ---- result helpers ------------------------------------------------------ */

const result = (status, extra = {}) => ({ status, ...extra });

/* ---- main entry ---------------------------------------------------------- */

/**
 * Reconcile `localDoc` with Drive.
 *
 * @param {import("@/lib/model").TaskDocument} localDoc
 * @param {{ getToken: (o?:{interactive?:boolean}) => Promise<string> }} deps
 * @returns {Promise<{
 *   status: "synced"|"offline"|"error",
 *   action?: "none"|"created"|"pushed"|"pulled"|"resolved-local"|"resolved-remote"|"kept-local",
 *   doc?: import("@/lib/model").TaskDocument,  // present when caller must adopt remote
 *   reason?: string,
 * }>}
 */
export async function sync(localDoc, { getToken }) {
  // 1. Need a token. Failure here means offline / not signed in — never fatal.
  let token;
  try {
    token = await getToken({ interactive: false });
  } catch {
    return result("offline", { reason: "no-token" });
  }

  // 2. Locate the remote file.
  let file;
  try {
    file = await findFile(token, FILE_NAME);
  } catch (e) {
    return result(e?.status === 401 ? "offline" : "error", { reason: "list-failed" });
  }

  const meta = loadMeta();

  // 3. No remote file yet -> create it from local (first sync from this account).
  if (!file) {
    try {
      const created = await createFile(token, FILE_NAME, serialize(localDoc));
      saveMeta({
        fileId: created.id,
        headRevisionId: created.headRevisionId,
        localUpdatedAt: localDoc.updatedAt,
      });
      return result("synced", { action: "created" });
    } catch {
      return result("error", { reason: "create-failed" });
    }
  }

  // 4. Read remote content.
  let remoteText;
  try {
    remoteText = await getContent(token, file.id);
  } catch (e) {
    return result(e?.status === 401 ? "offline" : "error", { reason: "read-failed" });
  }

  const remoteDoc = parseRemote(remoteText);

  // RULE 1: suspicious remote (empty body / unparseable / invalid). Do NOT
  // touch local and do NOT push over it; report and let a later attempt recover.
  if (!remoteDoc) {
    return result("error", { reason: "suspicious-remote" });
  }

  const remoteChanged = !meta || meta.headRevisionId !== file.headRevisionId;
  const localChanged = !meta || meta.localUpdatedAt !== localDoc.updatedAt;

  // Up to date.
  if (!remoteChanged && !localChanged) return result("synced", { action: "none" });

  const localEmpty = isEmptyDocument(localDoc);
  const remoteEmpty = isEmptyDocument(remoteDoc);

  // RULE 2: non-empty beats empty, regardless of who "changed".
  if (remoteEmpty && !localEmpty) {
    // A blank Drive copy must not wipe local. Keep local; push it up.
    return pushLocal(token, file.id, localDoc, /*archiveDoc*/ null, "kept-local");
  }
  if (localEmpty && !remoteEmpty) {
    // Local is empty while remote is not. Tell apart an INTENTIONAL deletion
    // from a fresh/never-synced device: if local diverged from the exact remote
    // revision we last synced (local changed, remote unchanged, baseline known),
    // the emptiness is a real edit -> push it, archiving the removed data to
    // history. Otherwise (first sync on this device, or remote also changed),
    // keep the safety default and adopt the real remote data.
    const intentionalDeletion = !!meta && localChanged && !remoteChanged;
    if (intentionalDeletion) {
      return pushLocal(token, file.id, localDoc, remoteDoc, "pushed");
    }
    saveMeta({
      fileId: file.id,
      headRevisionId: file.headRevisionId,
      localUpdatedAt: remoteDoc.updatedAt,
    });
    return result("synced", { action: "pulled", doc: remoteDoc });
  }

  // Fast-forward cases.
  if (remoteChanged && !localChanged) {
    saveMeta({
      fileId: file.id,
      headRevisionId: file.headRevisionId,
      localUpdatedAt: remoteDoc.updatedAt,
    });
    return result("synced", { action: "pulled", doc: remoteDoc });
  }
  if (!remoteChanged && localChanged) {
    return pushLocal(token, file.id, localDoc, /*archiveDoc*/ null, "pushed");
  }

  // RULE 3+4: both diverged and both non-empty -> last-writer-wins, archive loser.
  const remoteWins = remoteDoc.updatedAt > localDoc.updatedAt;
  if (remoteWins) {
    await archive(token, localDoc); // preserve the local version we're dropping
    saveMeta({
      fileId: file.id,
      headRevisionId: file.headRevisionId,
      localUpdatedAt: remoteDoc.updatedAt,
    });
    return result("synced", { action: "resolved-remote", doc: remoteDoc });
  }
  // Local wins: archive the remote version before overwriting it.
  return pushLocal(token, file.id, localDoc, remoteDoc, "resolved-local");
}

/** Push local content to the remote file, optionally archiving what it replaces. */
async function pushLocal(token, fileId, localDoc, archiveDoc, action) {
  try {
    if (archiveDoc) await archive(token, archiveDoc);
    const updated = await updateContent(token, fileId, serialize(localDoc));
    saveMeta({
      fileId: updated.id || fileId,
      headRevisionId: updated.headRevisionId,
      localUpdatedAt: localDoc.updatedAt,
    });
    return result("synced", { action });
  } catch (e) {
    return result(e?.status === 401 ? "offline" : "error", { reason: "write-failed" });
  }
}
