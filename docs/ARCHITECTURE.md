# Architecture

## Runtime boundaries

- **App Router shell** (`src/app`) owns document metadata, global tokens, and the workspace route.
- **Workspace feature** (`src/features/workspace`) composes the header, library, canvas, inspector, and activity panel. It is the only module that knows the overall panel layout.
- **Component registry** (`src/lib/components`) is the source of truth for component identity, category, icon, description, connection compatibility, configuration schema, defaults, and learning content. Canvas code must not branch on component kinds.
- **Canvas feature** (`src/features/canvas`) adapts the typed workspace document to `@xyflow/react`; custom nodes and edges render neutral chrome. It may translate user gestures into document actions, but it does not simulate requests or runtime behavior.
- **Inspector and library features** read the registry; inspector writes validated config/resource changes through workspace actions.
- **Workspace state** (`src/store`) uses Zustand for nodes, edges, selection, activity, undo/redo, and transient UI state.
- **Serialization and persistence** (`src/lib/workspace`) validate a versioned workspace document with Zod and use a replaceable storage adapter. The initial adapter is browser localStorage only.
- **UI primitives** (`src/components/ui`) own shared control states and Base UI-backed overlay behavior. Token values live in global CSS, not feature components.

## Data flow

`Registry → Library/Inspector/Canvas` is read-only definition flow. User changes go through typed workspace actions → Zustand document → Zod serialization → `WorkspaceStorage` adapter. Hydration uses the same validator and version/migration seam. Invalid saved data produces a recoverable error and a clean workspace rather than being trusted as application state.

Canvas node data contains a registry type key, editable display name, typed configuration, and persisted simulation-bound resource estimates. Learning content remains registry-owned and is rendered in the inspector; no LMS state or simulation result is stored on the canvas.

## Extension seams

- New component types are registry entries plus config/learning definitions; canvas rendering remains generic.
- Future simulation consumes a read-only architecture snapshot through a separate interface. Simulation is not implemented in the initial build.
- AI infrastructure may occupy its own registry category with typed schemas, including streaming/usage fields when real entries are added. No AI component or assistant is implied by an empty category.
- Persistence can be replaced by a backend adapter without changing canvas and inspector features. No authentication or cloud sync is included.

## Workspace sizing

Three panels (library, inspector, activity) use a resizable panel group with explicit minimums, collapse states, keyboard-accessible separators, reset behavior, and persisted layout. The canvas retains a minimum usable viewport. Small screens default to collapsed side panels and a compact activity view.

## State ownership

Persistent document fields: workspace name, nodes, edges, node config/resource values, grid preference, and onboarding dismissal. Ephemeral fields: selection, open context menu, active dialog, save indicator, and current-session activity entries. Panel sizes persist independently under a versioned localStorage key.
