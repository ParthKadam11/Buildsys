# Architecture

## Runtime boundaries

- **App Router shell** (`src/app`) owns document metadata, global tokens, and the workspace route.
- **Workspace feature** (`src/features/workspace`) composes the header, library, canvas, inspector, and activity panel. It is the only module that knows the overall panel layout.
- **Component registry** (`src/lib/registry.ts`, schemas in `src/lib/domain.ts`) is the source of truth for component identity, category, icon, description, connection compatibility, configuration schema, defaults, and learning content. Canvas code must not branch on component kinds.
- **Canvas feature** (`src/features/canvas`) renders the document through the vendored BreakScale canvas (`src/vendor/breakscale/`) via `BreakscaleAdapter.tsx`, which maps the document to a vendor Topology and translates gestures back into document actions. (`ArchflowCanvas.tsx` in the same folder is an earlier XYFlow prototype and is not wired into the app.)
- **Inspector and library features** read the registry; inspector writes validated config/resource changes through workspace actions.
- **Workspace state** (`src/store`) uses Zustand for nodes, edges, selection, activity, undo/redo, and transient UI state.
- **Serialization and persistence** (`src/lib/domain.ts`, `src/lib/storage.ts`, `src/lib/workspace-actions.ts`) validate a versioned workspace document with Zod and use a replaceable storage adapter. The initial adapter is browser localStorage only.
- **UI primitives** (`src/components/ui`) own shared control states and Base UI-backed overlay behavior. Token values live in global CSS, not feature components.

## Data flow

`Registry → Library/Inspector/Canvas` is read-only definition flow. User changes go through typed workspace actions → Zustand document → Zod serialization → `WorkspaceStorage` adapter. Hydration uses the same validator and version/migration seam. Invalid saved data produces a recoverable error and a clean workspace rather than being trusted as application state.

Canvas node data contains a registry type key, editable display name, typed configuration, and persisted simulation-bound resource estimates. Learning content remains registry-owned and is rendered in the inspector; no LMS state or simulation result is stored on the canvas.

## Extension seams

- New component types are registry entries plus config/learning definitions; canvas rendering remains generic.
- Simulation consumes a read-only architecture snapshot through the shared topology builder (`src/lib/sim/topology.ts`) feeding the vendored engine, live in the browser and batch via `POST /api/simulate`. See `docs/SIMULATION.md`.
- AI infrastructure may occupy its own registry category with typed schemas, including streaming/usage fields when real entries are added. No AI component or assistant is implied by an empty category.
- Persistence can be replaced by a backend adapter without changing canvas and inspector features. No authentication or cloud sync is included.

## Workspace sizing

Three floating panels (library, inspector, activity dock) resize from embedded edge separators with explicit minimums, collapse states, keyboard adjustment, double-click reset, and persisted sizes. The canvas retains a minimum usable viewport. Small screens default to collapsed side panels and a compact activity view. See `docs/DESIGN_SYSTEM.md`.

## State ownership

Persistent document fields: workspace name, nodes, edges, node config/resource values, grid preference, and onboarding dismissal. Ephemeral fields: selection, open context menu, active dialog, save indicator, and current-session activity entries. Panel sizes persist independently under a versioned localStorage key.
