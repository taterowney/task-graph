# Task Graph — Requirements & Implementation Plan

> Living document. This is a **full rewrite from scratch**; the previous
> implementation (see deleted files in git history) is considered buggy and is
> not to be reused or trusted as a reference for patterns.

## 1. Product requirements

- **Tree of nodes.** Tasks are organized as a tree. A node is either:
  - a **task** (has a checkbox / done state), or
  - a **group** (organizational, no checkbox).
- **Node fields:** title (required), description (optional, markdown), optional
  due date, optional recurrence on that due date.
- **Serverless / static hosting.** Deployed as a static export to GitHub Pages.
  No backend. User data syncs to the user's **Google Drive** via browser-only
  OAuth (Google Identity Services token model) into the hidden
  `appDataFolder`.
- **Auth caching.** After first consent, tokens are re-minted silently
  (`prompt: ''`) — no repeated sign-in UI while the Google session is alive.
  (Browser token flow issues no refresh tokens; silent re-grant is the
  achievable equivalent.)
- **Robust sync (see §3).** A frontend failure must never erase remote data.
  Maintain an edit history for recovery.
- **Responsive.** Works on desktop (sidebar) and mobile (drawer).
- **Modular, documented, non-spaghetti code.**

## 2. Architecture

```
app/                      Next.js App Router (thin route shells)
lib/
  model/                  PURE logic, no React, unit-testable
    nodes.js              node schema, types, factory, validation
    tree.js               immutable add/move/delete/reorder/traverse
    recurrence.js         due-date + recurrence (rrule)
    index.js              barrel
  storage/                I/O layer (Phase 2+)
    auth.js               GIS wrapper: silent refresh, sign in/out
    driveClient.js        raw Drive REST against appDataFolder
    localStore.js         localStorage write-ahead cache + guards
    syncEngine.js         reconcile, conflict, history snapshots
  hooks/                  React bridges (Phase 3+)
    useTaskStore.js, useAuth.js, useSync.js
components/
  tree/                   TreeView, NodeRow, NodeEditor, DueDate
  layout/                 responsive shell (sidebar -> drawer)
  auth/                   SignInButton, SyncIndicator
```

**UI paradigm:** outliner (nested, collapsible list). The node-graph deps
(`@xyflow/react`, `reactflow`, `dagre`) are removed.

### Document shape

```js
{
  version: 1,
  rootId: "root",
  nodes: { [id]: Node },   // normalized map
  updatedAt: "<ISO>",
}
```

### Node shape

```js
{
  id, parentId,            // parentId === null only for root
  type: "task" | "group",
  title, description,      // description is markdown
  done,                    // meaningful for tasks
  dueDate,                 // ISO string | null
  recurrence,             // RRULE string | null
  collapsed,               // UI: children hidden
  childIds: [],            // ordered children (authoritative structure)
  createdAt, updatedAt,    // ISO strings
}
```

`childIds` is the authoritative structure; `parentId` is a maintained
convenience for upward lookups. Tree operations keep both consistent;
`validateDocument` reconciles/reports drift.

## 3. Robustness principles (non-negotiable)

These exist because the prior build wiped data: localStorage initially loaded an
empty object, which was immediately written back, destroying saved state.

1. **Persistence is intent-driven, never state-diff-driven.** We never infer a
   deletion from "the in-memory object now has fewer nodes." Structural deletion
   happens **only** through an explicit delete operation (`removeNode`, wired to
   a delete button / command).
2. **Never overwrite good data with empty/partial data.** Before any write
   (localStorage or Drive), guard: if the in-memory document is empty/unloaded
   but stored data is non-empty, **abort the write**. Load failures are
   surfaced, never silently persisted.
3. **Load is fail-safe.** A parse/validation error on load yields an explicit
   error state — it does **not** fall through to an empty document that then
   gets saved.
4. **localStorage is the write-ahead source of truth.** UI edits commit locally
   first; Drive sync is async and additive. A Drive failure never loses data.
5. **Optimistic concurrency on Drive.** Track `headRevisionId`; detect a newer
   remote (another device) before writing and reconcile instead of clobbering.
6. **Edit history.** Keep a rolling set of snapshots in `appDataFolder/history/`
   plus Drive's native revisions as a second safety net.

## 4. Drive layout (hidden appDataFolder)

```
taskgraph.json                       current document
taskgraph.history-<ISO>.json         rolling last-20 snapshots (flat names)
```

(History uses flat, prefix-named files in appDataFolder rather than a
subfolder — simpler to list/prune and avoids folder-creation edge cases.)
Sync baseline (`fileId` + `headRevisionId` + last-synced `updatedAt`) is kept in
localStorage under `taskgraph:sync:meta` for optimistic concurrency.

## 5. Dependencies

- **Remove:** `@xyflow/react`, `reactflow`, `dagre`.
- **Add:** `date-fns`, `rrule`, `@dnd-kit/core`, `@dnd-kit/sortable`,
  `@dnd-kit/utilities`.
- **Keep:** CodeMirror + Markdoc (descriptions), Tailwind v4.

## 6. Build phases

1. **Model layer** — pure nodes/tree/recurrence (+ dep cleanup). ✅ done
2. **Local persistence** — localStorage WAL + guards (§3). ✅ done
3. **Outliner UI** — responsive tree, node editor, due dates. ✅ done
4. **Auth** — GIS silent-refresh wrapper. ✅ done
5. **Sync engine** — Drive client + reconcile + history + conflict UI. ✅ done
6. **Polish** — touch/mobile visibility, CodeMirror rich editor,
   drag-and-drop reorder/reparent. ✅ done

The app is fully usable offline after Phase 3; Drive is purely additive.

Note: the CodeMirror rich-markdoc module now lives at
`lib/codemirror-rich-markdoc/` (moved out of `app/`, which holds only routes).

## 7. External setup needed (Google Cloud Console)

- Create project, enable **Drive API**.
- OAuth consent screen: add scope `.../auth/drive.appdata`, add test user.
- OAuth client ID (**Web application**); Authorized JavaScript origins:
  `http://localhost:3000` and the GitHub Pages URL.
- Provide the **client ID** (public, safe to commit). Needed only at Phase 4.
