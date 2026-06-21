/**
 * Immutable tree operations over a {@link TaskDocument}.
 *
 * PURE module: every mutator returns a NEW document and never mutates its
 * input, so React can rely on reference changes. `childIds` (ordered) is the
 * authoritative structure; these operations keep each node's `parentId` in
 * sync with its parent's `childIds`.
 *
 * Deletion is intentional and explicit: `removeNode` is the ONLY structural
 * removal path (see PLAN §3). Nothing here infers deletions from state diffs.
 */

import { createNode, now, ROOT_ID } from "./nodes";

/* --------------------------------------------------------------------------
 * Read helpers (no mutation)
 * ------------------------------------------------------------------------ */

/** @returns {Node|undefined} */
export function getNode(doc, id) {
  return doc.nodes[id];
}

/** Ordered child nodes of `id` (skips dangling refs defensively). */
export function getChildren(doc, id) {
  const node = doc.nodes[id];
  if (!node) return [];
  return node.childIds.map((cid) => doc.nodes[cid]).filter(Boolean);
}

/** @returns {Node|null} */
export function getParent(doc, id) {
  const node = doc.nodes[id];
  if (!node || node.parentId == null) return null;
  return doc.nodes[node.parentId] || null;
}

/** Ancestor nodes from nearest parent up to (and including) the root. */
export function getAncestors(doc, id) {
  const out = [];
  let current = doc.nodes[id];
  while (current && current.parentId != null) {
    const parent = doc.nodes[current.parentId];
    if (!parent) break;
    out.push(parent);
    current = parent;
  }
  return out;
}

/** All descendant ids of `id` (excludes `id` itself), depth-first. */
export function getDescendantIds(doc, id) {
  const out = [];
  const stack = [...(doc.nodes[id]?.childIds || [])];
  while (stack.length) {
    const cid = stack.pop();
    if (!doc.nodes[cid]) continue;
    out.push(cid);
    stack.push(...doc.nodes[cid].childIds);
  }
  return out;
}

/** True if `maybeAncestorId` is an ancestor of `id` (used for cycle guards). */
export function isAncestor(doc, maybeAncestorId, id) {
  let current = doc.nodes[id];
  while (current && current.parentId != null) {
    if (current.parentId === maybeAncestorId) return true;
    current = doc.nodes[current.parentId];
  }
  return false;
}

/**
 * Flatten the tree into an ordered list for outliner rendering. Each entry is
 * `{ node, depth }`. Children of a `collapsed` node are skipped. The root
 * itself is omitted by default (it is a container, not a visible row).
 *
 * @param {TaskDocument} doc
 * @param {{ includeRoot?: boolean, rootId?: string }} [opts]
 * @returns {{ node: Node, depth: number }[]}
 */
export function flatten(doc, opts = {}) {
  const rootId = opts.rootId || doc.rootId || ROOT_ID;
  const out = [];
  const walk = (id, depth) => {
    const node = doc.nodes[id];
    if (!node) return;
    if (id !== rootId || opts.includeRoot) out.push({ node, depth });
    if (node.collapsed && !(id === rootId && !opts.includeRoot)) return;
    const childDepth = id === rootId && !opts.includeRoot ? depth : depth + 1;
    for (const cid of node.childIds) walk(cid, childDepth);
  };
  walk(rootId, 0);
  return out;
}

/* --------------------------------------------------------------------------
 * Internal write helpers
 * ------------------------------------------------------------------------ */

/** Shallow-clone the document with a bumped top-level timestamp. */
function cloneDoc(doc) {
  return { ...doc, nodes: { ...doc.nodes }, updatedAt: now() };
}

/** Clamp an insert index into [0, length]. */
function clampIndex(index, length) {
  if (index == null || index < 0 || index > length) return length;
  return index;
}

/* --------------------------------------------------------------------------
 * Mutators (return a new document)
 * ------------------------------------------------------------------------ */

/**
 * Insert a new node under `parentId` at `index` (default: append).
 *
 * @returns {{ doc: TaskDocument, id: string }} new doc and the new node's id
 */
export function addNode(doc, parentId, partial = {}, index) {
  const parent = doc.nodes[parentId];
  if (!parent) throw new Error(`addNode: parent "${parentId}" not found`);

  const node = createNode({ ...partial, parentId });
  const next = cloneDoc(doc);
  const childIds = [...parent.childIds];
  childIds.splice(clampIndex(index, childIds.length), 0, node.id);

  next.nodes[node.id] = node;
  next.nodes[parentId] = { ...parent, childIds, updatedAt: now() };
  return { doc: next, id: node.id };
}

/**
 * Apply a field patch to a node. Structural fields (`id`, `parentId`,
 * `childIds`) are ignored here — use the dedicated movers for those.
 *
 * @param {TaskDocument} doc
 * @param {string} id
 * @param {Partial<Node>} patch
 * @returns {TaskDocument}
 */
export function updateNode(doc, id, patch) {
  const node = doc.nodes[id];
  if (!node) throw new Error(`updateNode: node "${id}" not found`);
  const { id: _i, parentId: _p, childIds: _c, ...safe } = patch;
  const next = cloneDoc(doc);
  next.nodes[id] = { ...node, ...safe, updatedAt: now() };
  return next;
}

/** Toggle a task's done state. No-op semantics for groups are caller's concern. */
export function toggleDone(doc, id) {
  const node = doc.nodes[id];
  if (!node) throw new Error(`toggleDone: node "${id}" not found`);
  return updateNode(doc, id, { done: !node.done });
}

/** Set a node's collapsed (children-hidden) UI state. */
export function setCollapsed(doc, id, collapsed) {
  return updateNode(doc, id, { collapsed: Boolean(collapsed) });
}

/**
 * Expand (un-collapse) every ancestor of `id` so the node is visible in the
 * tree. Returns the same document if nothing needed expanding.
 */
export function expandAncestors(doc, id) {
  const ancestors = getAncestors(doc, id);
  let next = null;
  for (const anc of ancestors) {
    if (anc.collapsed) {
      if (!next) next = { ...doc, nodes: { ...doc.nodes }, updatedAt: now() };
      next.nodes[anc.id] = { ...next.nodes[anc.id], collapsed: false, updatedAt: now() };
    }
  }
  return next || doc;
}

/**
 * Move `id` to be a child of `newParentId` at `index` (default: append).
 * Refuses moves that would create a cycle (into self or a descendant) and
 * refuses moving the root.
 *
 * @returns {TaskDocument}
 */
export function moveNode(doc, id, newParentId, index) {
  if (id === (doc.rootId || ROOT_ID)) throw new Error("moveNode: cannot move root");
  const node = doc.nodes[id];
  const newParent = doc.nodes[newParentId];
  if (!node) throw new Error(`moveNode: node "${id}" not found`);
  if (!newParent) throw new Error(`moveNode: parent "${newParentId}" not found`);
  if (id === newParentId || isAncestor(doc, id, newParentId)) {
    throw new Error("moveNode: cannot move a node into itself or a descendant");
  }

  const next = cloneDoc(doc);

  // Detach from current parent.
  const oldParent = doc.nodes[node.parentId];
  if (oldParent) {
    next.nodes[oldParent.id] = {
      ...oldParent,
      childIds: oldParent.childIds.filter((cid) => cid !== id),
      updatedAt: now(),
    };
  }

  // Attach to new parent. Recompute from the possibly-updated copy so that
  // moving within the same parent uses the post-removal array.
  const targetParent = next.nodes[newParentId];
  const childIds = [...targetParent.childIds];
  childIds.splice(clampIndex(index, childIds.length), 0, id);
  next.nodes[newParentId] = { ...targetParent, childIds, updatedAt: now() };
  next.nodes[id] = { ...node, parentId: newParentId, updatedAt: now() };

  return next;
}

/** Reorder a child within its current parent to `index`. */
export function reorderChild(doc, id, index) {
  const node = doc.nodes[id];
  if (!node) throw new Error(`reorderChild: node "${id}" not found`);
  if (node.parentId == null) throw new Error("reorderChild: cannot reorder root");
  return moveNode(doc, id, node.parentId, index);
}

/**
 * Explicitly remove a node and ALL of its descendants. This is the only
 * structural deletion path in the model (see PLAN §3). The root cannot be
 * removed.
 *
 * @param {TaskDocument} doc
 * @param {string} id
 * @returns {TaskDocument}
 */
export function removeNode(doc, id) {
  if (id === (doc.rootId || ROOT_ID)) throw new Error("removeNode: cannot remove root");
  const node = doc.nodes[id];
  if (!node) throw new Error(`removeNode: node "${id}" not found`);

  const toDelete = new Set([id, ...getDescendantIds(doc, id)]);
  const next = cloneDoc(doc);

  // Unlink from parent.
  const parent = doc.nodes[node.parentId];
  if (parent) {
    next.nodes[parent.id] = {
      ...parent,
      childIds: parent.childIds.filter((cid) => cid !== id),
      updatedAt: now(),
    };
  }

  for (const delId of toDelete) delete next.nodes[delId];
  return next;
}
