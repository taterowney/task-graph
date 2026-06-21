"use client";

/**
 * Header auth control: a sign-in button, or signed-in state with a sign-out
 * affordance. Self-contained (uses `useAuth`), so it can drop straight into the
 * AppShell `status` slot. The actual Drive sync indicator arrives in Phase 5.
 */

import { useAuth } from "@/lib/hooks/useAuth";

export function AuthControls() {
  const { isSignedIn, isResolved, busy, error, signIn, signOut } = useAuth();

  if (!isResolved) {
    return <span className="text-xs text-gray-400">…</span>;
  }

  if (isSignedIn) {
    return (
      <div className="flex items-center gap-2">
        <span className="flex items-center gap-1 text-xs text-green-700">
          <span className="h-2 w-2 rounded-full bg-green-500" />
          Drive connected
        </span>
        <button
          type="button"
          onClick={signOut}
          className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 hover:bg-gray-100"
        >
          Sign out
        </button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {error && <span className="text-xs text-red-600">Sign-in failed</span>}
      <button
        type="button"
        onClick={signIn}
        disabled={busy}
        className="rounded bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
      >
        {busy ? "Connecting…" : "Connect Google Drive"}
      </button>
    </div>
  );
}
