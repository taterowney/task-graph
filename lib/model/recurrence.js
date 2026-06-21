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
