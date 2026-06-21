"use client";

/**
 * Due-date + recurrence controls for a single node.
 *
 * Dates are stored on the node as full ISO strings; the date input works in the
 * user's local timezone (local midnight) to avoid off-by-one drift. Recurrence
 * is stored as an RRULE string chosen from {@link RECURRENCE_PRESETS}.
 */

import { format } from "date-fns";

import { RECURRENCE_PRESETS, describeRecurrence } from "@/lib/model";

/** ISO string -> "yyyy-MM-dd" for a date input (local tz), or "" when unset. */
function toDateInputValue(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : format(d, "yyyy-MM-dd");
}

/** "yyyy-MM-dd" (local) -> ISO string at local midnight, or null when cleared. */
function fromDateInputValue(value) {
  if (!value) return null;
  const d = new Date(`${value}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Find the preset key whose rule matches the node's recurrence. */
function presetKeyForRule(rule) {
  if (!rule) return "NONE";
  const entry = Object.entries(RECURRENCE_PRESETS).find(([, p]) => p.rule === rule);
  return entry ? entry[0] : "CUSTOM";
}

export function DueDateControls({ node, onChange }) {
  const presetKey = presetKeyForRule(node.recurrence);

  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label className="flex items-center gap-2">
        <span className="text-gray-500">Due</span>
        <input
          type="date"
          className="rounded border border-gray-300 px-2 py-1"
          value={toDateInputValue(node.dueDate)}
          onChange={(e) => onChange({ dueDate: fromDateInputValue(e.target.value) })}
        />
      </label>

      <label className="flex items-center gap-2">
        <span className="text-gray-500">Repeat</span>
        <select
          className="rounded border border-gray-300 px-2 py-1 disabled:opacity-50"
          disabled={!node.dueDate}
          value={presetKey === "CUSTOM" ? "CUSTOM" : presetKey}
          onChange={(e) => {
            const preset = RECURRENCE_PRESETS[e.target.value];
            onChange({ recurrence: preset ? preset.rule : node.recurrence });
          }}
        >
          {Object.entries(RECURRENCE_PRESETS).map(([key, p]) => (
            <option key={key} value={key}>
              {p.label}
            </option>
          ))}
          {presetKey === "CUSTOM" && <option value="CUSTOM">Custom…</option>}
        </select>
      </label>

      {node.recurrence && (
        <span className="text-xs text-gray-400">{describeRecurrence(node.recurrence)}</span>
      )}
    </div>
  );
}
