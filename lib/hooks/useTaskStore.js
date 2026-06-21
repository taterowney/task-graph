"use client";

/**
 * useTaskStore — the bridge between the pure model and the UI, with persistence
 * wired in an event-driven (NOT reactive) way.
 *
 * Why event-driven: we never run a `useEffect` that watches the document and
 * writes it. Such an effect is exactly what nuked data in the prior build — the
 * initial empty render state was saved before real data ever loaded. Instead,
 * every write happens *inside* an explicit action. The readiness gate
 * guarantees actions (and therefore writes) only run after a successful load or
 * fresh init.
 *
 * Status lifecycle:
 *   "loading" -> "ready"        (loaded existing, or created fresh)
 *   "loading" -> "error"        (stored data was corrupt — we DO NOT overwrite)
 *
 * In the "error" state, no actions mutate or persist; the UI should offer
 * recovery. The corrupt bytes have already been quarantined by localStore.
 */

import { useCallback, useEffect, useRef, useState } from "react";

import {
  advanceDueDate,
  createEmptyDocument,
  isTask,
  addNode as addNodeOp,
  moveNode as moveNodeOp,
  removeNode as removeNodeOp,
  reorderChild as reorderChildOp,
  setCollapsed as setCollapsedOp,
  toggleDone as toggleDoneOp,
  updateNode as updateNodeOp,
} from "@/lib/model";
import { loadDocument, saveDocument } from "@/lib/storage/localStore";

/** @typedef {"loading"|"ready"|"error"} StoreStatus */

export function useTaskStore() {
  const [doc, setDocState] = useState(null);
  const [status, setStatus] = useState(/** @type {StoreStatus} */ ("loading"));
  const [problems, setProblems] = useState(/** @type {string[]} */ ([]));
  /** Last persistence refusal/error reason, surfaced for a sync indicator. */
  const [saveError, setSaveError] = useState(/** @type {string|null} */ (null));

  // Mirror of `doc` for synchronous reads inside actions (avoids stale closures
  // without threading the doc through every callback).
  const docRef = useRef(null);
  const readyRef = useRef(false);

  /* ---- load once on mount (client only) -------------------------------- */
  useEffect(() => {
    const res = loadDocument();
    if (res.status === "loaded") {
      commitInternal(res.doc, { persist: false });
      readyRef.current = true;
      setStatus("ready");
    } else if (res.status === "empty" || res.status === "unavailable") {
      // Nothing stored (or no storage): start a fresh document and persist it.
      const fresh = createEmptyDocument();
      commitInternal(fresh, { persist: true, allowEmpty: true });
      readyRef.current = true;
      setStatus("ready");
    } else {
      // "error": stored data is corrupt. Do NOT touch it; surface for recovery.
      setProblems(res.problems || ["unknown load error"]);
      setStatus("error");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---- internal commit: the single place that updates + persists -------- */
  const commitInternal = useCallback((next, { persist = true, allowEmpty = false } = {}) => {
    docRef.current = next;
    setDocState(next);
    if (!persist) return;
    const res = saveDocument(next, { allowEmpty });
    setSaveError(res.ok ? null : res.reason || "save-failed");
  }, []);

  /**
   * Run a model operation against the current doc and persist the result.
   * No-ops unless the store is ready. `allowEmpty` is reserved for deletes.
   */
  const apply = useCallback(
    (op, { allowEmpty = false } = {}) => {
      if (!readyRef.current || !docRef.current) return;
      const next = op(docRef.current);
      if (next && next !== docRef.current) commitInternal(next, { persist: true, allowEmpty });
    },
    [commitInternal],
  );

  /* ---- public actions (thin wrappers over the pure model) -------------- */

  const addNode = useCallback(
    (parentId, partial, index) => {
      if (!readyRef.current || !docRef.current) return null;
      const { doc: next, id } = addNodeOp(docRef.current, parentId, partial, index);
      commitInternal(next, { persist: true });
      return id;
    },
    [commitInternal],
  );

  const updateNode = useCallback((id, patch) => apply((d) => updateNodeOp(d, id, patch)), [apply]);

  const setCollapsed = useCallback(
    (id, collapsed) => apply((d) => setCollapsedOp(d, id, collapsed)),
    [apply],
  );

  const moveNode = useCallback(
    (id, newParentId, index) => apply((d) => moveNodeOp(d, id, newParentId, index)),
    [apply],
  );

  const reorderChild = useCallback(
    (id, index) => apply((d) => reorderChildOp(d, id, index)),
    [apply],
  );

  /**
   * Toggle completion. Recurrence policy: completing a recurring task does not
   * mark it done — it rolls the due date forward to the next occurrence.
   */
  const toggleDone = useCallback(
    (id) =>
      apply((d) => {
        const node = d.nodes[id];
        if (!node) return d;
        if (isTask(node) && !node.done && node.recurrence) {
          const next = advanceDueDate(node);
          if (next) return updateNodeOp(d, id, { dueDate: next, done: false });
        }
        return toggleDoneOp(d, id);
      }),
    [apply],
  );

  /**
   * The ONLY structural deletion path. Allowed to persist an empty document
   * because the emptiness is explicitly intended by the user.
   */
  const removeNode = useCallback(
    (id) => apply((d) => removeNodeOp(d, id), { allowEmpty: true }),
    [apply],
  );

  /**
   * Replace the entire document with one adopted from a trusted source (the
   * sync engine, after it has validated the remote and applied the empty-data
   * guards). Persists locally so the two stay consistent.
   */
  const replaceDocument = useCallback(
    (next) => {
      if (!next) return;
      readyRef.current = true;
      commitInternal(next, { persist: true });
    },
    [commitInternal],
  );

  /**
   * Recovery from the "error" state: discard the (quarantined) corrupt data and
   * start fresh. Must be an explicit, user-initiated choice.
   */
  const discardAndStartFresh = useCallback(() => {
    const fresh = createEmptyDocument();
    readyRef.current = true;
    commitInternal(fresh, { persist: true, allowEmpty: true });
    setProblems([]);
    setStatus("ready");
  }, [commitInternal]);

  return {
    doc,
    status, // "loading" | "ready" | "error"
    problems, // load problems when status === "error"
    saveError, // last persistence refusal/error reason, or null
    actions: {
      addNode,
      updateNode,
      setCollapsed,
      moveNode,
      reorderChild,
      toggleDone,
      removeNode,
      replaceDocument,
      discardAndStartFresh,
    },
  };
}
