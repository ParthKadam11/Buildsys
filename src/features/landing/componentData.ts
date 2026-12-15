import { componentRegistry } from "../../lib/registry";

export interface ComponentEntry {
  slug: string;
  name: string;
  description: string;
}

export interface ComponentCategory {
  name: string;
  entries: ComponentEntry[];
}

const byCategory = new Map<string, ComponentEntry[]>();
for (const entry of componentRegistry) {
  const list = byCategory.get(entry.category) ?? [];
  list.push({ slug: entry.type, name: entry.name, description: entry.description });
  byCategory.set(entry.category, list);
}

export const COMPONENT_CATEGORIES: ComponentCategory[] = Array.from(byCategory, ([name, entries]) => ({
  name,
  entries,
}));

export function findComponent(slug: string): (ComponentEntry & { category: string }) | undefined {
  for (const category of COMPONENT_CATEGORIES) {
    const found = category.entries.find((entry) => entry.slug === slug);
    if (found) return { ...found, category: category.name };
  }
  return undefined;
}

export function categoryOf(slug: string): string | undefined {
  return COMPONENT_CATEGORIES.find((category) => category.entries.some((entry) => entry.slug === slug))?.name;
}

const AI_CATEGORY_NAMES = new Set(["RAG Pipeline", "AI Safety & Evals", "AI Inference", "AI Training & RL"]);

export type FlatComponent = ComponentEntry & { category: string };

export const FOUNDATION_COMPONENTS: FlatComponent[] = COMPONENT_CATEGORIES.filter(
  (category) => !AI_CATEGORY_NAMES.has(category.name),
).flatMap((category) => category.entries.map((entry) => ({ ...entry, category: category.name })));

export const AI_COMPONENTS: FlatComponent[] = COMPONENT_CATEGORIES.filter((category) =>
  AI_CATEGORY_NAMES.has(category.name),
).flatMap((category) => category.entries.map((entry) => ({ ...entry, category: category.name })));
