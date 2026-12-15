import { PRESETS } from "../../vendor/sim/sim/presets";
import { QUESTIONS } from "../../vendor/sim/learn/interview/questions";

export interface BuildEntry {
  slug: string;
  name: string;
  blurb: string;
}

export const FOUNDATION_BUILDS: BuildEntry[] = PRESETS.map((preset) => ({
  slug: preset.id,
  name: preset.name,
  blurb: preset.tagline,
}));

export const AI_BUILDS: BuildEntry[] = QUESTIONS.filter((q) => q.id.startsWith("ai-p")).map((q) => ({
  slug: q.id,
  name: q.name,
  blurb: q.blurb,
}));
