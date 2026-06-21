"use client";

/**
 * Expandable detail/edit panel shown beneath a node row. Holds the secondary
 * editing surface so rows stay clean: description (markdown), due date +
 * recurrence, type toggle, structural moves, and delete.
 *
 * All mutations go through the store actions (pure model ops + guarded persist).
 */

import { useState } from "react";
import dynamic from "next/dynamic";

import { NODE_TYPES, isTask } from "@/lib/model";
import { Markdown } from "@/components/markdown/Markdown";
import { DueDateControls } from "./DueDateControls";

// CodeMirror is client-only; load it lazily and keep it out of the prerender.
// A plain textarea stands in until the editor chunk arrives.
const MarkdownEditor = dynamic(
  () => import("@/components/markdown/MarkdownEditor").then((m) => m.MarkdownEditor),
  {
    ssr: false,
    loading: () => (
      <div className="rounded border border-gray-300 bg-white p-2 text-sm text-gray-400">
        Loading editor…
      </div>
    ),
  },
);

export function NodeDetails({
  node,
  actions,
  canMoveUp,
  canMoveDown,
  canIndent,
  canOutdent,
  onMove,
  onDelete,
}) {
  const [showPreview, setShowPreview] = useState(false);

  const handleDelete = () => {
    const ok = window.confirm(
      `Delete "${node.title || "Untitled"}"${
        node.childIds.length ? " and all of its sub-items" : ""
      }? This cannot be undone.`,
    );
    if (ok) onDelete();
  };

  return (
    <div className="ml-8 mb-2 rounded-md border border-gray-200 bg-gray-50 p-3 space-y-3">
      {/* Description */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium uppercase tracking-wide text-gray-400">
            Description
          </span>
          <button
            type="button"
            className="text-xs text-[#00007c] hover:underline"
            onClick={() => setShowPreview((v) => !v)}
          >
            {showPreview ? "Edit" : "Preview"}
          </button>
        </div>
        {showPreview ? (
          <div className="min-h-[3rem] rounded border border-gray-200 bg-white p-2">
            {node.description?.trim() ? (
              <Markdown source={node.description} />
            ) : (
              <span className="text-sm text-gray-400">Nothing here yet.</span>
            )}
          </div>
        ) : (
          <MarkdownEditor
            value={node.description || ""}
            placeholder="Add notes… (markdown supported)"
            onChange={(value) => actions.updateNode(node.id, { description: value })}
          />
        )}
      </div>

      {/* Due date + recurrence */}
      <DueDateControls node={node} onChange={(patch) => actions.updateNode(node.id, patch)} />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
        <button
          type="button"
          className="rounded border border-gray-300 bg-white px-2 py-1 hover:bg-gray-100"
          onClick={() =>
            actions.updateNode(node.id, {
              type: isTask(node) ? NODE_TYPES.GROUP : NODE_TYPES.TASK,
            })
          }
        >
          {isTask(node) ? "Make group" : "Make task"}
        </button>

        <span className="mx-1 h-4 w-px bg-gray-300" />

        <ToolbarButton disabled={!canMoveUp} onClick={() => onMove("up")} title="Move up">
          ↑
        </ToolbarButton>
        <ToolbarButton disabled={!canMoveDown} onClick={() => onMove("down")} title="Move down">
          ↓
        </ToolbarButton>
        <ToolbarButton disabled={!canOutdent} onClick={() => onMove("outdent")} title="Outdent">
          ⇤
        </ToolbarButton>
        <ToolbarButton disabled={!canIndent} onClick={() => onMove("indent")} title="Indent">
          ⇥
        </ToolbarButton>

        <span className="mx-1 h-4 w-px bg-gray-300" />

        <button
          type="button"
          className="rounded border border-red-200 bg-white px-2 py-1 text-red-600 hover:bg-red-50"
          onClick={handleDelete}
        >
          Delete
        </button>
      </div>
    </div>
  );
}

function ToolbarButton({ children, disabled, onClick, title }) {
  return (
    <button
      type="button"
      title={title}
      disabled={disabled}
      onClick={onClick}
      className="rounded border border-gray-300 bg-white px-2 py-1 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}
