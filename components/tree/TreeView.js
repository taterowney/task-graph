"use client";

/**
 * Renders the whole outliner from the task store: handles the load lifecycle
 * (loading / error / ready), flattens the tree into rows, and owns the small
 * amount of view state that spans rows (which detail panel is open, which row
 * is being edited).
 */

import { useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { restrictToWindowEdges } from "@dnd-kit/modifiers";

import { ROOT_ID, flatten, getDescendantIds, isAncestor } from "@/lib/model";
import { NodeRow } from "./NodeRow";
import { TodayPanel } from "./TodayPanel";
import { getProjection } from "./dndProjection";

/** Pixels per indentation level — must match NodeRow's `depth * 1.25rem`. */
const INDENT_PX = 20;

export function TreeView({ store }) {
  const { doc, status, problems, actions } = store;
  const [openId, setOpenId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [activeId, setActiveId] = useState(null);
  const [flashId, setFlashId] = useState(null);

  // Pointer needs a small drag threshold so taps still register as clicks;
  // touch uses a short press-and-hold so the page can still be scrolled.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor),
  );

  if (status === "loading") {
    return <Centered>Loading…</Centered>;
  }

  if (status === "error") {
    return <ErrorPanel problems={problems} onReset={actions.discardAndStartFresh} />;
  }

  const allRows = flatten(doc);

  // While dragging, hide the active node's descendants so the drop projection
  // (and the visuals) operate on a stable, non-nested list.
  const hidden = activeId ? new Set(getDescendantIds(doc, activeId)) : null;
  const rows = hidden ? allRows.filter(({ node }) => !hidden.has(node.id)) : allRows;

  const addRoot = () => {
    const id = actions.addNode(ROOT_ID, { type: "task", title: "" });
    if (id) {
      setEditingId(id);
      setOpenId(null);
    }
  };

  // Reveal a task in the main list: expand its ancestors, scroll to it, and
  // briefly highlight it.
  const revealNode = (id) => {
    actions.expandAncestors(id);
    setFlashId(id);
    // Wait for the expansion to render before scrolling.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        document
          .getElementById(`tg-node-${id}`)
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }),
    );
    setTimeout(() => setFlashId((cur) => (cur === id ? null : cur)), 1600);
  };

  // Reveal the task and open its details panel (where the description lives).
  const revealAndOpenDetails = (id) => {
    setOpenId(id);
    revealNode(id);
  };

  const handleDragEnd = ({ active, over, delta }) => {
    setActiveId(null);
    if (!over || active.id === over.id) return;
    const projection = getProjection(rows, doc, active.id, over.id, delta.x, INDENT_PX);
    if (!projection) return;
    // Never drop a node into itself or one of its descendants.
    if (projection.parentId === active.id || isAncestor(doc, active.id, projection.parentId)) return;
    try {
      actions.moveNode(active.id, projection.parentId, projection.index);
    } catch {
      /* invalid move (e.g. concurrent change) — ignore */
    }
  };

  return (
    <div>
      <TodayPanel
        doc={doc}
        actions={actions}
        onReveal={revealNode}
        onOpenDetails={revealAndOpenDetails}
      />

      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs uppercase tracking-wide text-gray-400">
          {allRows.length} item{allRows.length === 1 ? "" : "s"}
        </span>
        <button
          type="button"
          onClick={addRoot}
          className="add-task-btn rounded px-3 py-1.5 text-sm font-medium text-white"
        >
          + Add task
        </button>
      </div>

      {allRows.length === 0 ? (
        <Empty onAdd={addRoot} />
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          // Keep the dragged row clamped to the viewport. Auto-scroll stays on
          // (so you can drag into off-screen list regions) but is slowed and
          // limited to the vertical axis to avoid the runaway-scroll behavior.
          modifiers={[restrictToWindowEdges]}
          autoScroll={{ acceleration: 5, threshold: { x: 0, y: 0.2 } }}
          onDragStart={({ active }) => setActiveId(active.id)}
          onDragCancel={() => setActiveId(null)}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={rows.map(({ node }) => node.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="space-y-0.5">
              {rows.map(({ node, depth }) => (
                <NodeRow
                  key={node.id}
                  node={node}
                  depth={depth}
                  doc={doc}
                  actions={actions}
                  isOpen={openId === node.id}
                  onToggleOpen={() => setOpenId((cur) => (cur === node.id ? null : node.id))}
                  startEditing={editingId === node.id}
                  requestEdit={(id) => setEditingId(id)}
                  onEditingDone={() => setEditingId((cur) => (cur === node.id ? null : cur))}
                  flash={flashId === node.id}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}

function Centered({ children }) {
  return <div className="py-16 text-center text-gray-400">{children}</div>;
}

function Empty({ onAdd }) {
  return (
    <div className="rounded-lg border border-dashed border-gray-300 py-12 text-center">
      <p className="mb-3 text-gray-500">No tasks yet.</p>
      <button
        type="button"
        onClick={onAdd}
        className="add-task-btn rounded px-4 py-2 text-sm font-medium text-white"
      >
        Create your first task
      </button>
    </div>
  );
}

/**
 * Shown when stored data could not be read. We never auto-overwrite it (the raw
 * bytes are quarantined in localStorage); recovery is an explicit user choice.
 */
function ErrorPanel({ problems, onReset }) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-4">
      <h2 className="mb-1 font-medium text-red-800">Couldn’t load your saved data</h2>
      <p className="mb-2 text-sm text-red-700">
        Your existing data was left untouched (backed up in this browser). You can keep
        troubleshooting, or start fresh.
      </p>
      {problems?.length > 0 && (
        <ul className="mb-3 list-disc pl-5 text-xs text-red-600">
          {problems.slice(0, 5).map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={onReset}
        className="rounded border border-red-300 bg-white px-3 py-1.5 text-sm text-red-700 hover:bg-red-100"
      >
        Start fresh
      </button>
    </div>
  );
}
