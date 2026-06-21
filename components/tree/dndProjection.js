/**
 * Pure projection helper for drag-and-drop in the outliner.
 *
 * Given the currently-rendered flat list of rows, the live document, and the
 * horizontal drag offset, compute where a dragged node should land: its new
 * parent, the insertion index among that parent's children, and the resulting
 * depth (used for a live drop indicator). Adapted from the canonical dnd-kit
 * sortable-tree algorithm, specialized to our normalized document.
 *
 * Kept pure (no React) so the indent/reparent math can be unit-tested.
 */

import { ROOT_ID } from "@/lib/model";

const clamp = (v, min, max) => Math.min(Math.max(v, min), max);

function arrayMove(arr, from, to) {
  const copy = arr.slice();
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

/**
 * @param {{node: import("@/lib/model").Node, depth:number}[]} flat  rendered rows
 * @param {import("@/lib/model").TaskDocument} doc
 * @param {string} activeId  dragged node id
 * @param {string} overId    node id currently hovered
 * @param {number} offsetX   horizontal drag delta in px
 * @param {number} indentWidth  px per depth level
 * @returns {{ parentId:string, index:number, depth:number }|null}
 */
export function getProjection(flat, doc, activeId, overId, offsetX, indentWidth) {
  const overIndex = flat.findIndex((r) => r.node.id === overId);
  const activeIndex = flat.findIndex((r) => r.node.id === activeId);
  if (overIndex < 0 || activeIndex < 0) return null;

  const shifted = arrayMove(flat, activeIndex, overIndex);
  const prev = shifted[overIndex - 1];
  const next = shifted[overIndex + 1];

  const dragDepth = Math.round(offsetX / indentWidth);
  const projected = flat[activeIndex].depth + dragDepth;
  const maxDepth = prev ? prev.depth + 1 : 0; // at most one level under the row above
  const minDepth = next ? next.depth : 0; // at least as deep as the row below
  const depth = clamp(projected, minDepth, maxDepth);

  // Parent = nearest preceding row at depth-1.
  let parentId = ROOT_ID;
  if (depth > 0) {
    for (let i = overIndex - 1; i >= 0; i--) {
      if (shifted[i].depth === depth - 1) {
        parentId = shifted[i].node.id;
        break;
      }
      if (shifted[i].depth < depth - 1) break;
    }
  }

  // Insertion index = how many of parent's current children sit before the drop
  // slot (excluding the active node itself).
  let index = 0;
  for (let i = 0; i < overIndex; i++) {
    const id = shifted[i].node.id;
    if (id === activeId) continue;
    if (doc.nodes[id]?.parentId === parentId) index++;
  }

  return { parentId, index, depth };
}
