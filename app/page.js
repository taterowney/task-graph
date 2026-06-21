"use client";

/**
 * Home page: wires the task store to the outliner inside the app shell.
 *
 * Everything here runs client-side (static export friendly). Persistence and,
 * later, Drive sync are handled inside the store hook — this component stays a
 * thin composition root.
 */

import { useTaskStore } from "@/lib/hooks/useTaskStore";
import { useSync } from "@/lib/hooks/useSync";
import { AppShell } from "@/components/layout/AppShell";
import { TreeView } from "@/components/tree/TreeView";
import { AuthControls } from "@/components/auth/AuthControls";
import { SyncIndicator } from "@/components/sync/SyncIndicator";

export default function Page() {
  const store = useTaskStore();
  const sync = useSync(store);

  return (
    <AppShell
      status={
        <>
          <SyncIndicator status={sync.status} error={sync.error} onSyncNow={sync.syncNow} />
          <AuthControls />
        </>
      }
    >
      <TreeView store={store} />
    </AppShell>
  );
}
