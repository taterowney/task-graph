/**
 * Node & document schema for the task tree.
 *
 * This module is PURE: no React, no I/O, no side effects beyond generating ids
 * and timestamps. Everything here is safe to unit-test in isolation.
 *
 * The document is a normalized map of nodes (`nodes[id]`) plus a `rootId`.
 * `childIds` on each node is the *authoritative* structure (ordered); `parentId`
 * is a maintained convenience for upward lookups. Tree mutations live in
 * `tree.js` and are responsible for keeping the two consistent.
 */

/** @typedef {"task" | "group"} NodeType */

/**
 * @typedef {Object} Node
 * @property {string} id
 * @property {string|null} parentId      null only for the root node
 * @property {NodeType} type             "task" has a checkbox; "group" does not
 * @property {string} title
 * @property {string} description        markdown; "" when empty
 * @property {boolean} done              meaningful for tasks
 * @property {string|null} dueDate       ISO 8601 string, or null
 * @property {string|null} recurrence    RRULE string, or null
 * @property {boolean} collapsed         UI state: children hidden
 * @property {string[]} childIds         ordered child ids
 * @property {string} createdAt          ISO 8601
 * @property {string} updatedAt          ISO 8601
 */

/**
 * @typedef {Object} TaskDocument
 * @property {number} version
 * @property {string} rootId
 * @property {Object.<string, Node>} nodes
 * @property {string} updatedAt          ISO 8601
 */

export const NODE_TYPES = Object.freeze({ TASK: "task", GROUP: "group" });

/** Current on-disk document schema version. Bump when shape changes. */
export const DOCUMENT_VERSION = 1;

/** Stable id of the root node (always a group, parentId === null). */
export const ROOT_ID = "root";

/** Generate a unique id, preferring crypto.randomUUID when available. */
export function newId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // Fallback for older environments; collision-resistant enough for local use.
  return `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

/** Current timestamp as an ISO 8601 string. */
export function now() {
  return new Date().toISOString();
}

/**
 * Create a node with sensible defaults. Callers (tree.js) are responsible for
 * inserting it into a document and wiring up `parentId` / `childIds`.
 *
 * @param {Partial<Node>} [partial]
 * @returns {Node}
 */
export function createNode(partial = {}) {
  const ts = partial.createdAt || now();
  return {
    id: partial.id || newId(),
    parentId: partial.parentId ?? null,
    type: partial.type === NODE_TYPES.GROUP ? NODE_TYPES.GROUP : NODE_TYPES.TASK,
    title: typeof partial.title === "string" ? partial.title : "",
    description: typeof partial.description === "string" ? partial.description : "",
    done: Boolean(partial.done),
    dueDate: partial.dueDate ?? null,
    recurrence: partial.recurrence ?? null,
    collapsed: Boolean(partial.collapsed),
    childIds: Array.isArray(partial.childIds) ? [...partial.childIds] : [],
    createdAt: ts,
    updatedAt: partial.updatedAt || ts,
  };
}

/** The root node: a group with no parent. */
export function createRootNode() {
  return createNode({ id: ROOT_ID, type: NODE_TYPES.GROUP, title: "Tasks", parentId: null });
}

/**
 * Create a fresh, valid document containing only the root node.
 * @returns {TaskDocument}
 */
export function createEmptyDocument() {
  const root = createRootNode();
  return {
    version: DOCUMENT_VERSION,
    rootId: ROOT_ID,
    nodes: { [root.id]: root },
    updatedAt: now(),
  };
}

export const isTask = (node) => node?.type === NODE_TYPES.TASK;
export const isGroup = (node) => node?.type === NODE_TYPES.GROUP;

/**
 * Is this document effectively "empty" — i.e. nothing worth persisting over
 * existing data? True when there is no document, no nodes, or only an empty
 * root with no children.
 *
 * This is a load/erase guard, NOT a structural check. Persistence layers use it
 * to refuse overwriting good data with an unloaded/blank document (see PLAN §3).
 *
 * @param {TaskDocument|null|undefined} doc
 * @returns {boolean}
 */
export function isEmptyDocument(doc) {
  if (!doc || typeof doc !== "object" || !doc.nodes) return true;
  const ids = Object.keys(doc.nodes);
  if (ids.length === 0) return true;
  if (ids.length === 1 && ids[0] === (doc.rootId || ROOT_ID)) {
    const root = doc.nodes[ids[0]];
    return !root || (Array.isArray(root.childIds) && root.childIds.length === 0);
  }
  return false;
}

/**
 * Structurally validate a document. Returns a list of human-readable problems;
 * an empty list means the document is well-formed.
 *
 * Checks: required fields, root presence/shape, parent<->child consistency,
 * dangling child references, and absence of cycles.
 *
 * @param {any} doc
 * @returns {string[]} problems (empty === valid)
 */
export function validateDocument(doc) {
  const problems = [];
  if (!doc || typeof doc !== "object") return ["document is not an object"];
  if (!doc.nodes || typeof doc.nodes !== "object") return ["document.nodes is missing"];

  const rootId = doc.rootId || ROOT_ID;
  const root = doc.nodes[rootId];
  if (!root) problems.push(`root node "${rootId}" is missing`);
  else if (root.parentId !== null) problems.push("root node must have parentId === null");

  for (const [id, node] of Object.entries(doc.nodes)) {
    if (!node || typeof node !== "object") {
      problems.push(`node "${id}" is not an object`);
      continue;
    }
    if (node.id !== id) problems.push(`node "${id}" has mismatched id "${node.id}"`);
    if (node.type !== NODE_TYPES.TASK && node.type !== NODE_TYPES.GROUP) {
      problems.push(`node "${id}" has invalid type "${node.type}"`);
    }
    if (!Array.isArray(node.childIds)) {
      problems.push(`node "${id}" childIds is not an array`);
      continue;
    }
    for (const childId of node.childIds) {
      const child = doc.nodes[childId];
      if (!child) {
        problems.push(`node "${id}" references missing child "${childId}"`);
      } else if (child.parentId !== id) {
        problems.push(
          `child "${childId}" parentId "${child.parentId}" disagrees with parent "${id}"`,
        );
      }
    }
  }

  // Cycle / reachability check from root via childIds.
  if (root) {
    const seen = new Set();
    const stack = [rootId];
    while (stack.length) {
      const id = stack.pop();
      if (seen.has(id)) {
        problems.push(`cycle detected at node "${id}"`);
        continue;
      }
      seen.add(id);
      const node = doc.nodes[id];
      if (node?.childIds) stack.push(...node.childIds);
    }
  }

  return problems;
}

/** Convenience boolean wrapper around {@link validateDocument}. */
export function isValidDocument(doc) {
  return validateDocument(doc).length === 0;
}
