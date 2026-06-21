/**
 * localStorage persistence with hard data-loss guards (see PLAN §3).
 *
 * This layer is deliberately low-level and (almost) stateless: every call reads
 * the current stored value fresh. It enforces the non-negotiable rules:
 *
 *   - A failed/garbled load NEVER falls through to an empty document. It is
 *     surfaced as `status: "error"`, and the raw bytes are quarantined (copied
 *     to a backup key) rather than discarded.
 *   - `saveDocument` refuses to write null/invalid documents, and refuses to
 *     overwrite a non-empty stored document with an EMPTY one unless the caller
 *     passes `allowEmpty` (i.e. an explicit delete). This is the guard against
 *     the classic "empty initial state nukes saved data" bug.
 *
 * The store does not decide WHEN to write — callers (the task store hook) do,
 * and only in response to explicit user actions.
 */

import {
  DOCUMENT_VERSION,
  isEmptyDocument,
  validateDocument,
} from "@/lib/model";

export const STORAGE_KEY = "taskgraph:document";
/** Where unreadable/invalid data is copied so a user can recover it manually. */
export const QUARANTINE_KEY = "taskgraph:document.corrupt";

/** @typedef {"loaded"|"empty"|"error"|"unavailable"} LoadStatus */

function isBrowser() {
  return typeof window !== "undefined" && !!window.localStorage;
}

/**
 * Load the document with fail-safe semantics.
 *
 * @returns {{ status: LoadStatus, doc: import("@/lib/model").TaskDocument|null, problems?: string[], raw?: string }}
 *   - "loaded":      a valid, non-empty document was read (`doc` set)
 *   - "empty":       nothing has been stored yet (`doc` null) — caller may init
 *   - "error":       stored data exists but is unparseable/invalid (`doc` null,
 *                    `problems` set, raw bytes quarantined) — DO NOT overwrite
 *   - "unavailable": no localStorage (e.g. SSR) (`doc` null)
 */
export function loadDocument() {
  if (!isBrowser()) return { status: "unavailable", doc: null };

  let raw;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch (e) {
    return { status: "error", doc: null, problems: [`localStorage read failed: ${e?.message || e}`] };
  }

  if (raw == null || raw === "") return { status: "empty", doc: null };

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    quarantine(raw);
    return { status: "error", doc: null, raw, problems: [`JSON parse failed: ${e?.message || e}`] };
  }

  const migrated = migrate(parsed);
  const problems = validateDocument(migrated);
  if (problems.length > 0) {
    quarantine(raw);
    return { status: "error", doc: null, raw, problems };
  }

  return { status: "loaded", doc: migrated };
}

/**
 * Persist a document, with guards. Returns a result rather than throwing so
 * callers can surface refusals without crashing the UI.
 *
 * @param {import("@/lib/model").TaskDocument} doc
 * @param {{ allowEmpty?: boolean }} [opts]
 *   `allowEmpty` must be true to write a document that {@link isEmptyDocument}
 *   reports as empty when non-empty data is already stored. This corresponds to
 *   an explicit user "delete" — never to an accidental/initial empty state.
 * @returns {{ ok: boolean, reason?: string }}
 */
export function saveDocument(doc, { allowEmpty = false } = {}) {
  if (!isBrowser()) return { ok: false, reason: "unavailable" };

  const problems = validateDocument(doc);
  if (problems.length > 0) {
    console.warn("[localStore] refusing to save invalid document:", problems);
    return { ok: false, reason: "invalid" };
  }

  if (isEmptyDocument(doc) && !allowEmpty && hasStoredDocument()) {
    // The core guard: do not let an empty document clobber real saved data
    // unless the emptiness is explicitly intended (a delete action).
    console.warn(
      "[localStore] blocked empty-over-nonempty write; pass { allowEmpty: true } for an intentional delete.",
    );
    return { ok: false, reason: "empty-overwrite-blocked" };
  }

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(doc));
    return { ok: true };
  } catch (e) {
    console.warn("[localStore] save failed:", e);
    return { ok: false, reason: "write-failed" };
  }
}

/** Is there a valid, non-empty document currently stored? */
export function hasStoredDocument() {
  if (!isBrowser()) return false;
  let raw;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return false;
  }
  if (!raw) return false;
  try {
    const doc = migrate(JSON.parse(raw));
    return validateDocument(doc).length === 0 && !isEmptyDocument(doc);
  } catch {
    return false;
  }
}

/** Copy raw bytes to the quarantine key so corrupt data is never lost. */
function quarantine(raw) {
  if (!isBrowser()) return;
  try {
    window.localStorage.setItem(QUARANTINE_KEY, raw);
  } catch {
    /* best effort */
  }
}

/**
 * Migrate a parsed document to the current schema version. Currently a no-op
 * beyond version tagging; future schema changes add cases here. Unknown future
 * versions are returned as-is so validation (not silent coercion) decides.
 *
 * @param {any} parsed
 * @returns {any}
 */
function migrate(parsed) {
  if (!parsed || typeof parsed !== "object") return parsed;
  // Example shape for future migrations:
  // if (parsed.version === 1) parsed = migrateV1toV2(parsed);
  if (parsed.version == null) parsed = { ...parsed, version: DOCUMENT_VERSION };
  return parsed;
}
