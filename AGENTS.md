# Buildsys engineering and interface standards

## Required skills before UI work

Before building, reviewing, or polishing UI, load the narrowest relevant skills via the skill tool. For every substantial UI phase, reload the skills that govern that phase. Start with `docs/DESIGN_SYSTEM.md` for a descriptive tour of the current system (tokens, shell, canvas cards, vendor seam, simulation data flow), then `better-interface` plus its owning domains, then select as relevant: `better-layout`, `better-colors`, `better-typography`, `better-ui`, `better-writing`, `better-accessibility`, `emil-design-eng`, `apple-design`, `gestures`, `animate`, `better-motion`, `transitions-dev`, `transitions-polish`, `review-animations`, `animation-performance`, `pick-ui-library`, `state-machine`, `break`, and `viewport-audit`. Do not invent UI primitives or interactions before consulting `pick-ui-library`.

## Product and architecture

Buildsys is a canvas-first system-design learning tool. The workspace canvas is the primary surface; do not turn it into a generic dashboard or chatbot. Keep the registry, config schemas, learning material, canvas rendering, workspace state, persistence adapter, and UI shell in separate modules. Registering a component must not require changes to canvas behavior. Simulation and AI are interfaces/seams only until implemented; never imply they work.

## Locked design tokens

Dark is the primary and only implemented theme. Components must use semantic role tokens; do not add raw hex literals to component styles.

- Background `#09090B`; surface `#101012`; panel `#131316`; raised `#1C1C1F`; border `#27272A`.
- Text `#FAFAFA`; secondary text `#A1A1AA`.
- Primary fill `#FAFAFA`, on-primary `#09090B`.
- Accent `#60A5FA`, hover `#3B82F6`. Accent is reserved for selection, active tools, focus rings, links, and connection endpoints.
- Success `#4ADE80`; warning `#FBBF24`; danger `#F87171`.
- Node chrome stays neutral. Category is conveyed by icon, label, and a small desaturated dot. Edges and minimap stay neutral unless selected.
- Measure actual foreground/background pairs. Text requires 4.5:1 (3:1 for large text); meaningful control boundaries and states require 3:1. Record the measured values in handoff notes.

## Locked typography

Self-host Geist Sans for UI/display and Geist Mono for numeric data/timecode/code. Use real 400/500/600 faces only and do not synthesize weights. Fallback: `"Geist", system-ui, "Helvetica Neue", Arial, sans-serif`, adjusted to avoid font-swap layout shift. No Inter/Roboto primary, serif display, or italics in UI chrome. User content is data and must not be restyled.

Use panel labels 11–12px, weight 600, uppercase, `0.05em` tracking; UI copy 13px/1.45; inputs 13px (16px on mobile); headings 15–20px/600 with tight tracking; nothing below 12px and no weight below 400 under 18px. Use unitless line-height, `tabular-nums` for changing values, logical layout properties, and root-level antialiasing once.

## Surfaces, controls, and motion

Use flat workspace panels separated by hairlines, 6–12px radii, one floating shadow level, and the z-order `canvas < panels < popovers < menus < dialogs < toasts`. Shared primitives own their variants and all hover/focus/active/disabled/loading/empty/error states. Icon-only controls need action names, keyboard focus is visible, Escape dismisses overlays, and focus returns to its trigger. Do not ship raw browser, XYFlow, or unstyled library surfaces.

Motion tokens belong in the design system. Use the project's custom ease-out curves and sub-300ms transform/opacity transitions; exits are shorter than enters. Popovers originate at their trigger. Honor `prefers-reduced-motion`. Canvas pan, zoom, connect, and node dragging are direct 1:1 interactions: no smoothing or React state updates per pointer move. Gestures must be interruptible and have keyboard/single-pointer alternatives.

## Workspace panels

Left library, right inspector, and bottom activity panel are resizable and collapsible. Keep a usable canvas minimum, persist panel layout through localStorage, support divider double-click reset and keyboard adjustment, and expose correctly named separators with ARIA. On narrow screens, collapse panels rather than making the canvas unusable.

## Commits

Use lowercase conventional commit subjects, one sentence each: `feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`, or `style:`, followed by a lowercase description with no trailing period (for example `fix: stop panels hiding under each other`). Never use title-case or sentence-case subjects.

## Verification and documentation

Do not claim an unfinished feature is implemented. Before handoff, run the available lint, typecheck, test, and production build commands; inspect desktop and narrow layouts; test keyboard/focus behavior; and report browser/device checks that could not be run. Update README and `docs/PRODUCT.md`, `docs/ARCHITECTURE.md`, `docs/ROADMAP.md`, and `docs/DECISIONS.md` to describe the shipped implementation and its limitations.

## Fast checks

Every command exits non-zero on failure. After each edit, run the fast loop:

- `pnpm typecheck` - tsrs, under a second.
- `pnpm exec vitest run --sinceLastRun` - only tests affected by files changed since the last run, plus tests that failed last time (experimental; about 1-2s for a one-file change). If it selects nothing after a real edit, run the full suite.

Before finishing, always run the full set: `pnpm typecheck`, `pnpm test` (whole suite), `pnpm lint` and `pnpm build`. The build type-checks again with TypeScript itself. Do not set Vitest `reporters` in a way that disables its agent reporter.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
