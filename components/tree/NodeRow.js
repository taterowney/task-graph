"use client";

/**
 * A single outliner row plus (when open) its detail panel.
 *
 * Inline: collapse caret, task checkbox / group bullet, inline-editable title,
 * due-date badge, add-child, and a details toggle. Structural editing lives in
 * NodeDetails to keep rows uncluttered.
 *
 * Keyboard (while editing the title): Enter = new sibling, Tab / Shift+Tab =
 * indent / outdent, Escape = cancel. These map directly onto the model's pure
 * move operations via the store actions.
 */

import { useEffect, useRef, useState } from "react";
import { format, isBefore, startOfDay } from "date-fns";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import { isTask } from "@/lib/model";
import { NodeDetails } from "./NodeDetails";

export function NodeRow({
  node,
  depth,
  doc,
  actions,
  isOpen,
  onToggleOpen,
  startEditing,
  requestEdit,
  onEditingDone,
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(node.title);
  const [exiting, setExiting] = useState(false);
  const inputRef = useRef(null);
  // Action to run once the exit animation finishes (the real model deletion).
  const pendingRemovalRef = useRef(null);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: node.id,
  });
  const sortableStyle = {
    transform: CSS.Translate.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
  };

  const hasChildren = node.childIds.length > 0;

  // Structural position (for move affordances), derived from the live doc.
  const parent = node.parentId ? doc.nodes[node.parentId] : null;
  const siblings = parent ? parent.childIds : [];
  const index = siblings.indexOf(node.id);
  const canMoveUp = index > 0;
  const canMoveDown = index >= 0 && index < siblings.length - 1;
  const canIndent = index > 0; // nest under previous sibling
  const canOutdent = !!parent && parent.parentId != null; // parent isn't root

  // Enter edit mode when the parent asks (e.g. just-created node).
  useEffect(() => {
    if (startEditing) {
      setDraft(node.title);
      setEditing(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startEditing]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const saveTitle = () => actions.updateNode(node.id, { title: draft });
  const commitAndExit = () => {
    saveTitle();
    setEditing(false);
    onEditingDone?.();
  };

  const move = (kind) => {
    switch (kind) {
      case "up":
        actions.reorderChild(node.id, index - 1);
        break;
      case "down":
        actions.reorderChild(node.id, index + 1);
        break;
      case "indent": {
        const prevId = siblings[index - 1];
        if (!prevId) break;
        actions.setCollapsed(prevId, false);
        actions.moveNode(node.id, prevId); // append as last child
        break;
      }
      case "outdent": {
        // Already top-level (parent is the root) — nothing to outdent into.
        const grandparent = parent ? doc.nodes[parent.parentId] : null;
        if (!grandparent) break;
        const parentIndex = grandparent.childIds.indexOf(parent.id);
        actions.moveNode(node.id, grandparent.id, parentIndex + 1);
        break;
      }
      default:
        break;
    }
  };

  // Play the exit animation, then perform the actual deletion on animation end.
  const animateThenRemove = (remove) => {
    pendingRemovalRef.current = remove;
    setExiting(true);
  };
  const onExitAnimationEnd = () => {
    if (exiting && pendingRemovalRef.current) pendingRemovalRef.current();
  };

  // Completing a leaf, non-recurring task deletes it — animate that case.
  const willDeleteOnComplete =
    isTask(node) && !node.done && node.childIds.length === 0 && !node.recurrence;
  const handleToggle = () => {
    if (willDeleteOnComplete) animateThenRemove(() => actions.toggleDone(node.id));
    else actions.toggleDone(node.id);
  };

  const addChild = () => {
    if (node.collapsed) actions.setCollapsed(node.id, false);
    const id = actions.addNode(node.id, { type: "task", title: "" });
    if (id) requestEdit(id);
  };

  const onKeyDown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      saveTitle();
      const id = actions.addNode(node.parentId, { type: node.type, title: "" }, index + 1);
      setEditing(false);
      if (id) requestEdit(id);
    } else if (e.key === "Tab") {
      e.preventDefault();
      saveTitle();
      move(e.shiftKey ? "outdent" : "indent");
      // The row instance persists (stable key), so focus stays in the input.
    } else if (e.key === "Escape") {
      e.preventDefault();
      setDraft(node.title);
      setEditing(false);
      onEditingDone?.();
    }
  };

  return (
    <div
      ref={setNodeRef}
      style={sortableStyle}
      className={exiting ? "tg-exiting" : undefined}
      onAnimationEnd={onExitAnimationEnd}
    >
      <div
        className="group flex items-center gap-1 rounded px-1 py-0.5 hover:bg-gray-50"
        style={{ paddingLeft: `${depth * 1.25 + 0.25}rem` }}
      >
        {/* drag handle */}
        <button
          type="button"
          aria-label="Drag to move"
          {...attributes}
          {...listeners}
          className="w-4 shrink-0 cursor-grab touch-none text-gray-300 opacity-100 hover:text-gray-600 active:cursor-grabbing sm:opacity-0 sm:group-hover:opacity-100"
        >
          ⠿
        </button>

        {/* collapse caret */}
        <button
          type="button"
          aria-label={node.collapsed ? "Expand" : "Collapse"}
          onClick={() => hasChildren && actions.setCollapsed(node.id, !node.collapsed)}
          className={`w-5 shrink-0 text-gray-400 ${hasChildren ? "hover:text-gray-700" : "invisible"}`}
        >
          {node.collapsed ? "▸" : "▾"}
        </button>

        {/* checkbox (task) or bullet (group) */}
        {isTask(node) ? (
          <input
            type="checkbox"
            checked={node.done}
            onChange={handleToggle}
            className="h-4 w-4 shrink-0 accent-[#00007c]"
          />
        ) : (
          <span className="w-4 shrink-0 text-center text-gray-400">•</span>
        )}

        {/* title */}
        {editing ? (
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitAndExit}
            onKeyDown={onKeyDown}
            placeholder="Untitled"
            className="min-w-0 flex-1 border-b border-[#00007c] bg-transparent px-1 text-sm outline-none"
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setDraft(node.title);
              setEditing(true);
            }}
            className={`min-w-0 flex-1 truncate px-1 text-left text-sm ${
              node.done ? "text-gray-400 line-through" : "text-gray-800"
            }`}
          >
            {node.title || <span className="text-gray-400">Untitled</span>}
          </button>
        )}

        {/* due-date badge */}
        <DueBadge node={node} />

        {/* row actions (revealed on hover/focus) */}
        <button
          type="button"
          title="Add sub-item"
          onClick={addChild}
          className="w-7 shrink-0 text-lg text-gray-400 opacity-100 hover:text-gray-700 sm:w-6 sm:text-base sm:opacity-0 sm:group-hover:opacity-100"
        >
          +
        </button>
        <button
          type="button"
          title="Details"
          onClick={onToggleOpen}
          className={`w-7 shrink-0 text-gray-400 hover:text-gray-700 sm:w-6 ${
            isOpen ? "opacity-100" : "opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
          }`}
        >
          ⋯
        </button>
      </div>

      {isOpen && (
        <NodeDetails
          node={node}
          actions={actions}
          canMoveUp={canMoveUp}
          canMoveDown={canMoveDown}
          canIndent={canIndent}
          canOutdent={canOutdent}
          onMove={move}
          onDelete={() => animateThenRemove(() => actions.removeNode(node.id))}
        />
      )}
    </div>
  );
}

function DueBadge({ node }) {
  if (!node.dueDate) return null;
  const due = new Date(node.dueDate);
  if (Number.isNaN(due.getTime())) return null;
  const overdue = !node.done && isBefore(due, startOfDay(new Date()));
  return (
    <span
      className={`shrink-0 rounded px-1.5 py-0.5 text-xs ${
        overdue ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-500"
      }`}
      title={node.recurrence ? "Recurring" : undefined}
    >
      {format(due, "MMM d")}
      {node.recurrence ? " ↻" : ""}
    </span>
  );
}
