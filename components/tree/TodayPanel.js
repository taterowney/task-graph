"use client";

/**
 * Collapsible "Today" panel shown above the main outline. Lists every
 * incomplete task whose due date is today or earlier (overdue included), sorted
 * soonest-overdue first. Tasks can be checked off here directly, and clicking a
 * task reveals it in the main list (expanding its ancestors + scrolling to it).
 */

import { useMemo, useState } from "react";
import { startOfDay } from "date-fns";

import { isTask } from "@/lib/model";
import { DueBadge } from "./NodeRow";

/** Incomplete tasks due today or in the past, soonest due date first. */
function collectDueTodayOrPast(doc) {
  const today = startOfDay(new Date());
  const out = [];
  for (const id of Object.keys(doc.nodes)) {
    const node = doc.nodes[id];
    if (!node || !isTask(node) || node.done || !node.dueDate) continue;
    const due = new Date(node.dueDate);
    if (Number.isNaN(due.getTime())) continue;
    if (startOfDay(due) <= today) out.push(node);
  }
  out.sort((a, b) => (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  return out;
}

export function TodayPanel({ doc, actions, onReveal, onOpenDetails }) {
  const [open, setOpen] = useState(false);
  // Ids mid-exit-animation; the real completion runs when the animation ends.
  const [exitingIds, setExitingIds] = useState(() => new Set());
  const items = useMemo(() => collectDueTodayOrPast(doc), [doc]);

  const beginComplete = (id) =>
    setExitingIds((prev) => new Set(prev).add(id));

  const finishComplete = (id) => {
    if (!exitingIds.has(id)) return;
    actions.toggleDone(id);
    setExitingIds((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  return (
    <div className="mb-4 overflow-hidden rounded-lg border border-gray-200 bg-white/70 shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left"
      >
        <span className="w-4 text-gray-400">{open ? "▾" : "▸"}</span>
        <span className="font-bold text-gray-800">Today</span>
        <span className="rounded-full bg-gray-100 px-2 text-xs text-gray-500">{items.length}</span>
      </button>

      {open && (
        <div className="border-t border-gray-100 px-3 py-2">
          {items.length === 0 ? (
            <p className="text-sm text-gray-400">All caught up :)</p>
          ) : (
            <ul className="space-y-0.5">
              {items.map((node) => (
                <li
                  key={node.id}
                  onAnimationEnd={() => finishComplete(node.id)}
                  className={`flex items-center gap-2 ${
                    exitingIds.has(node.id) ? "tg-exiting" : ""
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={node.done}
                    onChange={() => beginComplete(node.id)}
                    className="h-4 w-4 shrink-0 accent-[#00007c]"
                  />
                  <button
                    type="button"
                    title={node.title || "Untitled"}
                    onClick={() => onReveal(node.id)}
                    className="min-w-0 flex-1 truncate px-1 text-left text-sm font-bold text-gray-800 hover:underline"
                  >
                    {node.title || <span className="font-normal text-gray-400">Untitled</span>}
                  </button>
                  <DueBadge node={node} onClick={() => onOpenDetails(node.id)} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
