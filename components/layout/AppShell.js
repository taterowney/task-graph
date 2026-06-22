"use client";

/**
 * Responsive application chrome: a sticky header and a centered, scrollable
 * content column. Kept presentational — it knows nothing about the task store.
 *
 * The `status` slot (right side of the header) is where the sync indicator and
 * sign-in button will live in later phases; for now callers can pass anything
 * or nothing.
 */

export function AppShell({ title = "Task Graph", status = null, children }) {
  return (
    <div className="min-h-screen text-gray-900">
      <header className="sticky top-0 z-10 bg-white shadow-[0_2px_8px_rgba(0,0,0,0.08)]">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-3 py-1.5 sm:px-6 sm:py-3">
          <h1 className="text-base font-semibold tracking-tight sm:text-lg">{title}</h1>
          <div className="flex items-center gap-2">{status}</div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-3 py-4 sm:px-6 sm:py-6">{children}</main>
    </div>
  );
}
