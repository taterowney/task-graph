/**
 * Due-date recurrence helpers, built on `rrule`.
 *
 * PURE module. Recurrence is stored on a node as an RRULE string (e.g.
 * "FREQ=WEEKLY;BYDAY=MO"). The node's `dueDate` is the current occurrence; when
 * a recurring task is completed we advance `dueDate` to the next occurrence.
 *
 * We intentionally keep a small set of presets for the common UI cases while
 * still accepting any valid RRULE string for power users.
 */

import { RRule, rrulestr } from "rrule";
import { startOfDay } from "date-fns";

import { NODE_TYPES } from "./nodes";

/** Common recurrence presets surfaced in the UI. */
export const RECURRENCE_PRESETS = Object.freeze({
  NONE: { label: "Does not repeat", rule: null },
  DAILY: { label: "Daily", rule: "FREQ=DAILY" },
  WEEKLY: { label: "Weekly", rule: "FREQ=WEEKLY" },
  MONTHLY: { label: "Monthly", rule: "FREQ=MONTHLY" },
  YEARLY: { label: "Yearly", rule: "FREQ=YEARLY" },
});

/** Parse an RRULE string into an RRule instance anchored at `dtstart`. */
function parseRule(recurrence, dtstart) {
  if (!recurrence) return null;
  // Accept both bare "FREQ=..." and full "RRULE:FREQ=..." forms.
  const text = recurrence.startsWith("RRULE:") ? recurrence : `RRULE:${recurrence}`;
  const options = RRule.parseString(text);
  if (dtstart instanceof Date && !Number.isNaN(dtstart.getTime())) {
    options.dtstart = dtstart;
  }
  return new RRule(options);
}

/**
 * Compute the next occurrence strictly after `from`.
 *
 * @param {string|null} recurrence  RRULE string
 * @param {Date|string} [from]      anchor date (default: now)
 * @returns {Date|null}             next occurrence, or null if none / no rule
 */
export function nextOccurrence(recurrence, from = new Date()) {
  if (!recurrence) return null;
  const anchor = from instanceof Date ? from : new Date(from);
  if (Number.isNaN(anchor.getTime())) return null;
  const rule = parseRule(recurrence, anchor);
  if (!rule) return null;
  // `after(date, false)` => strictly after the given date.
  return rule.after(anchor, false);
}

/**
 * Given a recurring node, return its next `dueDate` (ISO string) after the
 * current one — used when a recurring task is checked off. Returns null when
 * there is no recurrence or no further occurrence.
 *
 * @param {{ dueDate: string|null, recurrence: string|null }} node
 * @returns {string|null}
 */
export function advanceDueDate(node) {
  if (!node?.recurrence) return null;
  const base = node.dueDate ? new Date(node.dueDate) : new Date();
  const next = nextOccurrence(node.recurrence, base);
  return next ? next.toISOString() : null;
}

/**
 * Human-readable description of a recurrence rule (e.g. "every week on
 * Monday"). Falls back to the raw string if it cannot be parsed.
 *
 * @param {string|null} recurrence
 * @returns {string}
 */
export function describeRecurrence(recurrence) {
  if (!recurrence) return "Does not repeat";
  try {
    const text = recurrence.startsWith("RRULE:") ? recurrence : `RRULE:${recurrence}`;
    return rrulestr(text).toText();
  } catch {
    return recurrence;
  }
}

/**
 * Roll completed recurring tasks forward (called once on load).
 *
 * For every task that is recurring, checked, and whose due date is today or in
 * the past, advance its due date to the first upcoming occurrence (strictly
 * after the current due date AND not before today) and uncheck it. Recurring
 * tasks whose due date is still in the future are left checked, as are tasks
 * whose recurrence has no further occurrences.
 *
 * Pure: returns a new document only if something changed, otherwise the input.
 *
 * @param {import("./nodes").TaskDocument} doc
 * @param {Date} [now]
 * @returns {import("./nodes").TaskDocument}
 */
export function rolloverRecurringTasks(doc, now = new Date()) {
  if (!doc || !doc.nodes) return doc;
  const today = startOfDay(now);
  let nextNodes = null;

  for (const id of Object.keys(doc.nodes)) {
    const node = doc.nodes[id];
    if (
      !node ||
      node.type !== NODE_TYPES.TASK ||
      !node.done ||
      !node.recurrence ||
      !node.dueDate
    ) {
      continue;
    }

    const due = new Date(node.dueDate);
    if (Number.isNaN(due.getTime())) continue;
    if (startOfDay(due) > today) continue; // due in the future -> leave checked

    // First occurrence strictly after the current due date, advancing past any
    // occurrences that are still before today.
    let nextDue = nextOccurrence(node.recurrence, due);
    let guard = 0;
    while (nextDue && startOfDay(nextDue) < today && guard < 1000) {
      nextDue = nextOccurrence(node.recurrence, nextDue);
      guard += 1;
    }
    if (!nextDue) continue; // recurrence exhausted -> leave as-is

    if (!nextNodes) nextNodes = { ...doc.nodes };
    nextNodes[id] = {
      ...node,
      dueDate: nextDue.toISOString(),
      done: false,
      updatedAt: new Date().toISOString(),
    };
  }

  if (!nextNodes) return doc;
  return { ...doc, nodes: nextNodes, updatedAt: new Date().toISOString() };
}

/** Validate that a string is a parseable RRULE. */
export function isValidRecurrence(recurrence) {
  if (!recurrence) return true; // null/"" means "no recurrence", which is valid
  try {
    parseRule(recurrence, new Date());
    return true;
  } catch {
    return false;
  }
}
