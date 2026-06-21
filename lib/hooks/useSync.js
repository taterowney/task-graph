"use client";

/**
 * Drives Drive sync for the task store:
 *  - runs a reconcile when the user signs in and the store is ready,
 *  - debounces a push after local edits,
 *  - adopts remote data when the engine says to (validated + guarded).
 *
 * Sync is always additive to the local-first store: if it fails or the user is
 * offline, the app keeps working on localStorage. We never block the UI on it.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { getToken } from "@/lib/storage/auth";
import { sync as runEngineSync } from "@/lib/storage/syncEngine";
import { useAuth } from "@/lib/hooks/useAuth";

/** Debounce window for pushing local edits to Drive. */
const PUSH_DEBOUNCE_MS = 1500;

export function useSync(store) {
  const { isSignedIn } = useAuth();
  const [status, setStatus] = useState("disabled"); // disabled|syncing|synced|offline|error
  const [error, setError] = useState(null);
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  // Latest values for use inside callbacks without re-binding them.
  const docRef = useRef(store.doc);
  docRef.current = store.doc;
  const readyRef = useRef(store.status === "ready");
  readyRef.current = store.status === "ready";
  const signedInRef = useRef(isSignedIn);
  signedInRef.current = isSignedIn;

  const runningRef = useRef(false);
  const pendingRef = useRef(false);
  const debounceRef = useRef(null);
  // updatedAt that is known to be in sync with Drive (skip redundant pushes).
  const syncedUpdatedAtRef = useRef(null);

  const runSync = useCallback(async () => {
    if (!signedInRef.current || !readyRef.current || !docRef.current) {
      setStatus("disabled");
      return;
    }
    if (runningRef.current) {
      pendingRef.current = true; // coalesce; re-run after the current pass
      return;
    }

    runningRef.current = true;
    setStatus("syncing");
    try {
      const res = await runEngineSync(docRef.current, { getToken });

      if (res.doc) {
        store.actions.replaceDocument(res.doc);
        syncedUpdatedAtRef.current = res.doc.updatedAt;
      } else if (res.status === "synced") {
        syncedUpdatedAtRef.current = docRef.current.updatedAt;
      }

      if (res.status === "synced") {
        setStatus("synced");
        setError(null);
        setLastSyncedAt(Date.now());
      } else if (res.status === "offline") {
        setStatus("offline");
      } else {
        setStatus("error");
        setError(res.reason || "sync-failed");
      }
    } catch (e) {
      setStatus("error");
      setError(e?.message || "sync-failed");
    } finally {
      runningRef.current = false;
      if (pendingRef.current) {
        pendingRef.current = false;
        runSync();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.actions]);

  // Reconcile on sign-in / when the store becomes ready.
  useEffect(() => {
    if (isSignedIn && store.status === "ready") {
      runSync();
    } else if (!isSignedIn) {
      setStatus("disabled");
      syncedUpdatedAtRef.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSignedIn, store.status]);

  // Debounced push after local edits (detected via the document's updatedAt).
  useEffect(() => {
    if (!isSignedIn || store.status !== "ready" || !store.doc) return;
    if (store.doc.updatedAt === syncedUpdatedAtRef.current) return;

    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(runSync, PUSH_DEBOUNCE_MS);
    return () => clearTimeout(debounceRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.doc?.updatedAt, isSignedIn, store.status]);

  const syncNow = useCallback(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    runSync();
  }, [runSync]);

  return { status, error, lastSyncedAt, syncNow };
}
