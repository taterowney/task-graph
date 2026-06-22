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
import { Markdown } from "@/components/markdown/Markdown";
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
  flash,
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
      id={`tg-node-${node.id}`}
      style={sortableStyle}
      className={exiting ? "tg-exiting" : undefined}
      onAnimationEnd={onExitAnimationEnd}
    >
      <div
        className={`tg-row group flex items-center gap-0.5 rounded pr-1 py-0.5 transition-shadow hover:bg-gray-50 sm:gap-1 ${
          flash ? "ring-2 ring-[#00007c]/50" : ""
        }`}
        style={{ "--tg-depth": depth }}
      >
        {/* drag handle */}
        <button
          type="button"
          aria-label="Drag to move"
          {...attributes}
          {...listeners}
          className="w-3.5 shrink-0 cursor-grab touch-none text-sm text-gray-300 opacity-100 hover:text-gray-600 active:cursor-grabbing sm:w-4 sm:text-base sm:opacity-0 sm:group-hover:opacity-100"
        >
          ⠿
        </button>

        {/* collapse caret */}
        <button
          type="button"
          aria-label={node.collapsed ? "Expand" : "Collapse"}
          onClick={() => hasChildren && actions.setCollapsed(node.id, !node.collapsed)}
          className={`w-4 shrink-0 text-sm text-gray-400 sm:w-5 sm:text-base ${hasChildren ? "hover:text-gray-700" : "invisible"}`}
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
            className="min-w-0 flex-1 border-b border-[#00007c] bg-transparent px-0.5 text-xs font-bold outline-none sm:px-1 sm:text-sm"
          />
        ) : (
          <button
            type="button"
            title={node.title || "Untitled"}
            onClick={() => {
              setDraft(node.title);
              setEditing(true);
            }}
            className={`min-w-0 flex-1 truncate px-0.5 text-left text-xs font-bold sm:px-1 sm:text-sm ${
              node.done ? "text-gray-400 line-through" : "text-gray-800"
            }`}
          >
            {node.title || <span className="text-gray-400">Untitled</span>}
          </button>
        )}

        {/* description preview — also the opener for the details panel */}
        <DescriptionPreview node={node} isOpen={isOpen} onClick={onToggleOpen} />

        {/* due-date badge — also a shortcut to open the details/description */}
        <DueBadge node={node} onClick={onToggleOpen} />

        {/* add sub-item */}
        <button
          type="button"
          title="Add sub-item"
          onClick={addChild}
          className="w-7 shrink-0 text-lg text-gray-400 opacity-100 hover:text-gray-700 sm:w-6 sm:text-base sm:opacity-0 sm:group-hover:opacity-100"
        >
          +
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

/**
 * Opens the details panel; occupies up to half the row. Shows a single-line
 * rendered preview of the description, or — when there is none — a faint row of
 * dots that appears on hover. Has a minimum width so it never fully disappears.
 */
function DescriptionPreview({ node, isOpen, onClick }) {
  const hasDescription = !!node.description && node.description.trim().length > 0;
  return (
    <button
      type="button"
      title="Details"
      onClick={onClick}
      className={`flex h-6 min-w-[2.5rem] max-w-[50%] flex-1 items-center overflow-hidden rounded px-1 text-left hover:bg-gray-100 ${
        isOpen ? "bg-gray-100" : ""
      }`}
    >
      {hasDescription ? (
        // pointer-events-none so clicks (incl. on rendered links) open details.
        <div className="md-content md-inline-preview pointer-events-none w-full text-sm text-gray-500">
          <Markdown source={node.description} />
        </div>
      ) : (
        <span className="flex w-full items-center opacity-0 group-hover:opacity-100">
          <span className="w-full border-t border-dotted border-gray-400" />
        </span>
      )}
    </button>
  );
}

/**
 * Due-date pill. When given `onClick` it becomes a button that acts as a
 * shortcut to open the task's details/description.
 */
export function DueBadge({ node, onClick }) {
  if (!node.dueDate) return null;
  const due = new Date(node.dueDate);
  if (Number.isNaN(due.getTime())) return null;
  const overdue = !node.done && isBefore(due, startOfDay(new Date()));
  const className = `shrink-0 rounded px-1.5 py-0.5 text-xs ${
    overdue ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-500"
  }`;
  const label = `${format(due, "MMM d")}${node.recurrence ? " ↻" : ""}`;

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title="Open details"
        className={`${className} cursor-pointer hover:opacity-80`}
      >
        {label}
      </button>
    );
  }
  return (
    <span className={className} title={node.recurrence ? "Recurring" : undefined}>
      {label}
    </span>
  );
}
