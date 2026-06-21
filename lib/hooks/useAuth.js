"use client";

/**
 * React adapter over the auth module. Exposes the current auth status and
 * sign-in/out actions, and kicks off the silent initial check on mount.
 *
 * Safe to use from multiple components — auth state lives in the module, so all
 * instances stay in sync via the subscription.
 */

import { useCallback, useEffect, useState } from "react";

import { AUTH_STATUS, getStatus, initAuth, signIn, signOut, subscribe } from "@/lib/storage/auth";

export function useAuth() {
  const [status, setStatus] = useState(getStatus);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const unsub = subscribe(setStatus);
    initAuth();
    return unsub;
  }, []);

  const doSignIn = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn();
    } catch (e) {
      setError(e?.message || "sign_in_failed");
    } finally {
      setBusy(false);
    }
  }, []);

  const doSignOut = useCallback(() => {
    setError(null);
    signOut();
  }, []);

  return {
    status, // AUTH_STATUS value
    isSignedIn: status === AUTH_STATUS.SIGNED_IN,
    isResolved: status !== AUTH_STATUS.UNKNOWN,
    busy,
    error,
    signIn: doSignIn,
    signOut: doSignOut,
  };
}
