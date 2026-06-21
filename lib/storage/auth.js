/**
 * Google OAuth via Google Identity Services (GIS), token model — browser only,
 * no backend, no client secret. Suitable for a static site (see PLAN §1).
 *
 * Token caching strategy: the browser token flow issues short-lived access
 * tokens (~1h) and NO refresh token. So "stay signed in" works by silently
 * re-minting a token (`prompt: ''`) whenever we need one — as long as the user's
 * Google session is alive and they consented once, this needs no UI. We never
 * persist access tokens (security); we only remember a "has consented" flag so
 * we know it's safe to attempt a silent grant on load without surprising popups.
 *
 * This module owns auth state and notifies subscribers; `useAuth` adapts it to
 * React. `driveClient` (Phase 5) calls `getToken()` to authorize requests.
 */

export const SCOPES = "https://www.googleapis.com/auth/drive.appdata";

const CLIENT_ID =
  process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID ||
  "515332392313-ai7bb9n5g30jv88ic202j8slu4f18h5n.apps.googleusercontent.com";

/** Marks that the user has granted consent at least once in this browser. */
const CONSENT_FLAG = "taskgraph:auth:consented";

export const AUTH_STATUS = Object.freeze({
  UNKNOWN: "unknown", // before the first silent check resolves
  SIGNED_IN: "signed-in",
  SIGNED_OUT: "signed-out",
});

/* ---- module state -------------------------------------------------------- */

let gisPromise = null;
let tokenClient = null;
let cached = null; // { accessToken, expiresAt }
let inflight = null; // dedupes concurrent token requests
let status = AUTH_STATUS.UNKNOWN;
let initStarted = false;
const listeners = new Set();

/* ---- helpers ------------------------------------------------------------- */

function isBrowser() {
  return typeof window !== "undefined";
}

function setStatus(next) {
  if (next === status) return;
  status = next;
  for (const cb of listeners) cb(status);
}

export function getStatus() {
  return status;
}

export function subscribe(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

function hasConsentedBefore() {
  if (!isBrowser()) return false;
  try {
    return window.localStorage.getItem(CONSENT_FLAG) === "1";
  } catch {
    return false;
  }
}

function rememberConsent() {
  try {
    window.localStorage.setItem(CONSENT_FLAG, "1");
  } catch {
    /* best effort */
  }
}

function forgetConsent() {
  try {
    window.localStorage.removeItem(CONSENT_FLAG);
  } catch {
    /* best effort */
  }
}

function cachedTokenValid() {
  return cached && cached.expiresAt - 60_000 > Date.now();
}

/** Load the GIS client script (idempotent; layout.js also includes it). */
function loadGis() {
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    if (!isBrowser()) return reject(new Error("not in browser"));
    if (window.google?.accounts?.oauth2) return resolve();
    const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    const onReady = () => {
      if (window.google?.accounts?.oauth2) resolve();
      else reject(new Error("GIS loaded but oauth2 unavailable"));
    };
    if (existing) {
      existing.addEventListener("load", onReady, { once: true });
      // It may already be loaded by the time we attach; poll briefly.
      if (window.google?.accounts?.oauth2) resolve();
      return;
    }
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.async = true;
    s.defer = true;
    s.onload = onReady;
    s.onerror = () => reject(new Error("failed to load Google Identity Services"));
    document.head.appendChild(s);
  });
  return gisPromise;
}

async function ensureTokenClient() {
  await loadGis();
  if (!tokenClient) {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: CLIENT_ID,
      scope: SCOPES,
      callback: () => {}, // set per-request in acquire()
    });
  }
  return tokenClient;
}

/**
 * Low-level token acquisition. `prompt: ""` is silent for already-consented
 * users and shows UI only on first consent; `prompt: "consent"` always asks.
 * Concurrent calls share a single in-flight request.
 */
function acquire(prompt) {
  if (inflight) return inflight;

  inflight = (async () => {
    const client = await ensureTokenClient();
    return new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => finish(() => reject(new Error("token_timeout"))), 30_000);
      const finish = (fn) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        fn();
      };

      client.callback = (resp) => {
        if (resp && resp.access_token) {
          cached = {
            accessToken: resp.access_token,
            expiresAt: Date.now() + (Number(resp.expires_in) || 3600) * 1000,
          };
          rememberConsent();
          setStatus(AUTH_STATUS.SIGNED_IN);
          finish(() => resolve(cached.accessToken));
        } else {
          finish(() => reject(new Error(resp?.error || "no_access_token")));
        }
      };
      client.error_callback = (err) => finish(() => reject(new Error(err?.type || "token_error")));

      try {
        client.requestAccessToken({ prompt });
      } catch (e) {
        finish(() => reject(e));
      }
    });
  })().finally(() => {
    inflight = null;
  });

  return inflight;
}

/* ---- public API ---------------------------------------------------------- */

/**
 * Get a valid access token. Returns the cached one when fresh; otherwise tries
 * a silent grant; if that fails and `interactive` is set, prompts the user.
 * Throws when no token can be obtained without interaction (and not interactive).
 *
 * @param {{ interactive?: boolean }} [opts]
 * @returns {Promise<string>} access token
 */
export async function getToken({ interactive = false } = {}) {
  if (cachedTokenValid()) return cached.accessToken;

  if (hasConsentedBefore()) {
    try {
      return await acquire(""); // silent for consented users
    } catch {
      /* fall through to interactive or throw */
    }
  }

  if (interactive) return acquire(""); // prompts as needed (first consent)

  setStatus(AUTH_STATUS.SIGNED_OUT);
  throw new Error("not_signed_in");
}

/** Interactive sign-in (shows account/consent UI as needed). */
export async function signIn() {
  await getToken({ interactive: true });
  return getStatus();
}

/** Sign out: revoke the current token (best effort) and clear local auth. */
export function signOut() {
  const token = cached?.accessToken;
  if (token && isBrowser() && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(token, () => {});
    } catch {
      /* best effort */
    }
  }
  cached = null;
  forgetConsent();
  setStatus(AUTH_STATUS.SIGNED_OUT);
}

/**
 * Resolve initial status on app load. If the user consented before, attempt a
 * silent grant (no UI); otherwise mark signed-out. Idempotent.
 */
export async function initAuth() {
  if (!isBrowser() || initStarted) return;
  initStarted = true;

  if (!hasConsentedBefore()) {
    setStatus(AUTH_STATUS.SIGNED_OUT);
    return;
  }
  try {
    await acquire(""); // silent
  } catch {
    setStatus(AUTH_STATUS.SIGNED_OUT);
  }
}
