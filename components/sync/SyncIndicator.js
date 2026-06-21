"use client";

/**
 * Compact Drive sync status for the header. Purely presentational — it renders
 * whatever the sync hook reports. Click to force a sync.
 */

const LABELS = {
  disabled: { dot: "bg-gray-300", text: "Not syncing" },
  syncing: { dot: "bg-blue-500 animate-pulse", text: "Syncing…" },
  synced: { dot: "bg-green-500", text: "Synced" },
  offline: { dot: "bg-amber-500", text: "Offline" },
  error: { dot: "bg-red-500", text: "Sync error" },
};

export function SyncIndicator({ status, error, onSyncNow }) {
  const cfg = LABELS[status] || LABELS.disabled;
  const title = error ? `${cfg.text}: ${error}` : cfg.text;

  return (
    <button
      type="button"
      onClick={onSyncNow}
      title={title}
      disabled={status === "disabled"}
      className="flex items-center gap-1.5 rounded px-2 py-1 text-xs text-gray-600 hover:bg-gray-100 disabled:cursor-default disabled:hover:bg-transparent"
    >
      <span className={`h-2 w-2 rounded-full ${cfg.dot}`} />
      <span className="hidden sm:inline">{cfg.text}</span>
    </button>
  );
}
