# Product foundation

## Product

**Archflow** teaches system design by letting people build systems. The main workspace is a visual architecture canvas, supported by a component library and contextual learning inspector—not a general-purpose dashboard and not a chatbot.

## Initial user loop

1. Start with an empty canvas or load a real example architecture.
2. Search or browse components and add them by click/keyboard or drag.
3. Connect compatible components, arrange the graph, and inspect its configuration and learning notes.
4. Return to the workspace later; local persistence restores the document and its panel layout.

## Initial component families

Compute, Networking, Databases, Caching, Messaging, Storage, Reliability, Observability, and an intentionally empty AI Infrastructure category. The component registry owns defaults, typed config validation, connection rules, and learning content.

## Learning content

The inspector surfaces short, registry-owned material: what a component is, why it is used, how it behaves, use cases, trade-offs, performance considerations, failure scenarios, and real examples. The first release is a foundation, not a course platform or full LMS.

## Explicit non-goals for this build

No request-flow simulation, traffic/fault injection, performance engine, live metrics, auth, cloud collaboration, AI assistant, AI infrastructure entries, or guided course/challenge system. UI language must not suggest those systems are operational.

## Product quality bar

The canvas remains the primary surface. Neutral node chrome keeps architectures readable at scale; category is carried by icon, label, and a restrained dot. Library, inspector, and activity panes are resizable and collapsible. Every drag action has a non-drag path. Saved status reflects the active persistence adapter. Dark is the default theme; a light theme is available from the top-right workspace menu and persists across visits.
