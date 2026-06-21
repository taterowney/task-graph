/**
 * Thin Drive v3 REST client scoped to the hidden `appDataFolder`.
 *
 * Browser-only: every call takes an OAuth access token (obtained via auth.js)
 * and talks to googleapis over CORS. No SDK — just `fetch` — to keep the bundle
 * small and the behavior transparent.
 *
 * This layer is deliberately dumb: it does I/O and surfaces errors. All policy
 * (when to write, conflict handling, the empty-response suspicion rule) lives in
 * syncEngine.js.
 */

const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const APP_FOLDER = "appDataFolder";

/** Error carrying the HTTP status so callers can distinguish auth/transient. */
export class DriveError extends Error {
  constructor(status, message) {
    super(message || `Drive request failed (${status})`);
    this.name = "DriveError";
    this.status = status;
  }
}

async function api(token, url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) },
  });
  if (!res.ok) {
    let detail = "";
    try {
      detail = await res.text();
    } catch {
      /* ignore */
    }
    throw new DriveError(res.status, detail);
  }
  return res;
}

/**
 * Find a file by exact name in appDataFolder.
 * @returns {Promise<{id:string, name:string, headRevisionId:string, modifiedTime:string}|null>}
 */
export async function findFile(token, name) {
  const q = encodeURIComponent(`name='${name}' and trashed=false`);
  const fields = encodeURIComponent("files(id,name,headRevisionId,modifiedTime)");
  const url = `${DRIVE}/files?spaces=${APP_FOLDER}&q=${q}&fields=${fields}&pageSize=10`;
  const res = await api(token, url);
  const data = await res.json();
  return data.files && data.files.length ? data.files[0] : null;
}

/** Fetch raw file content as text. Throws on HTTP error. */
export async function getContent(token, fileId) {
  const res = await api(token, `${DRIVE}/files/${fileId}?alt=media`);
  return res.text();
}

/**
 * Create a new file in appDataFolder with the given text content.
 * @returns {Promise<{id:string, headRevisionId:string}>}
 */
export async function createFile(token, name, content, { mimeType = "application/json" } = {}) {
  const boundary = `tg_${Math.random().toString(36).slice(2)}`;
  const metadata = { name, parents: [APP_FOLDER], mimeType };
  const body =
    `--${boundary}\r\n` +
    "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${mimeType}\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`;

  const res = await api(token, `${UPLOAD}/files?uploadType=multipart&fields=id,headRevisionId`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body,
  });
  return res.json();
}

/**
 * Replace an existing file's content.
 * @returns {Promise<{id:string, headRevisionId:string}>}
 */
export async function updateContent(token, fileId, content, { mimeType = "application/json" } = {}) {
  const res = await api(
    token,
    `${UPLOAD}/files/${fileId}?uploadType=media&fields=id,headRevisionId`,
    { method: "PATCH", headers: { "Content-Type": mimeType }, body: content },
  );
  return res.json();
}

/** Delete a file (used to prune old history snapshots). */
export async function deleteFile(token, fileId) {
  await api(token, `${DRIVE}/files/${fileId}`, { method: "DELETE" });
}

/**
 * List files in appDataFolder whose name contains `substring` (e.g. a history
 * prefix), newest-name first.
 * @returns {Promise<{id:string, name:string}[]>}
 */
export async function listByNameContains(token, substring) {
  const q = encodeURIComponent(`name contains '${substring}' and trashed=false`);
  const fields = encodeURIComponent("files(id,name)");
  const url = `${DRIVE}/files?spaces=${APP_FOLDER}&q=${q}&fields=${fields}&pageSize=100`;
  const res = await api(token, url);
  const data = await res.json();
  const files = data.files || [];
  return files.sort((a, b) => (a.name < b.name ? 1 : a.name > b.name ? -1 : 0));
}
