# Decisions

## 1. Canvas-first App Router application

**Decision:** Use Next.js App Router, React, strict TypeScript, Tailwind CSS, and `@xyflow/react` for the graph surface.

**Reason:** The product's defining interaction is building an architecture graph. The rest of the interface is workspace chrome around the canvas.

## 2. Registry as the extension boundary

**Decision:** Store component metadata, Zod config schemas/defaults, connection policy, and learning content in one registry. Render library cards, canvas node labels, and inspector fields from it.

**Reason:** Adding a component should not require branching in canvas logic; a single source prevents those views from drifting.

## 3. Typed document + Zustand + Zod validation

**Decision:** Keep workspace editing in Zustand; validate data at the serialization and hydration boundary with a version field and migration seam.

**Reason:** The graph, inspector, undo/redo, and activity panel share state, while validation prevents untrusted local storage from becoming application state.

## 4. Replaceable local persistence

**Decision:** Define an async storage adapter and start with localStorage; keep save status derived from actual load/save outcomes.

**Reason:** This supports a later backend without implying auth or cloud sync now.

## 5. Existing accessible primitives over custom overlays

**Decision:** Use Base UI for menus/popovers/dialog behavior, Sonner for toasts, and `react-resizable-panels` for panel mechanics; style them with Archflow tokens. Use `@dnd-kit/core` for accessible library-to-canvas drag and provide explicit add buttons.

**Reason:** Focus management, keyboard mechanics, pointer tracking, and panel constraints are substantial edge-case surfaces and should not be reimplemented casually.

## 6. No simulation or AI engine in the foundation

**Decision:** Keep component data and state boundaries ready for later simulation/AI, but do not add fake outputs, placeholder metrics, or a chat panel.

**Reason:** Honest learning experiments require a real behavior model; a mock result would mislead learners.

## 7. Geist is self-hosted

**Decision:** Use local Geist Sans and Geist Mono font files, restricted to real 400/500/600 faces, with a system fallback.

**Reason:** The type system is a product constraint and should not depend on a runtime Google Fonts fetch or synthesized faces.

## 8. Light theme via a `data-theme` attribute on `<html>`

**Decision:** A pre-paint script in the root layout reads `archflow.theme.v1` from localStorage (falling back to the OS `prefers-color-scheme`, then dark) and sets `data-theme` on `<html>`. Archflow components keep using semantic role tokens; the light values live in a `:root[data-theme="light"]` block in `globals.css`. The vendored BreakScale canvas already ships a measured light palette, so its dark token block is scoped to `:not([data-theme="light"])` and the light palette applies unchanged. The toggle sits in the top-right workspace menu.

**Reason:** One switching mechanism for shell and canvas, no component changes per theme, and no dark flash before first paint.
