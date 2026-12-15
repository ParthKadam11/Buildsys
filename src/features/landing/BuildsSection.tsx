"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { PRESETS } from "../../vendor/sim/sim/presets";
import { QUESTIONS } from "../../vendor/sim/learn/interview/questions";
import { SegmentedControl } from "../../components/ui/primitives";

type BuildFilter = "all" | "foundation" | "ai";

interface BuildCard {
  kind: "Foundation" | "Applied AI";
  name: string;
  blurb: string;
}

const FOUNDATION_BUILDS: BuildCard[] = PRESETS.map((preset) => ({
  kind: "Foundation",
  name: preset.name,
  blurb: preset.tagline,
}));

const AI_BUILDS: BuildCard[] = QUESTIONS.filter((q) => q.id.startsWith("ai-p")).map((q) => ({
  kind: "Applied AI",
  name: q.name,
  blurb: q.blurb,
}));

export default function BuildsSection() {
  const [filter, setFilter] = useState<BuildFilter>("all");

  const builds = useMemo(() => {
    if (filter === "foundation") return FOUNDATION_BUILDS;
    if (filter === "ai") return AI_BUILDS;
    return [...FOUNDATION_BUILDS, ...AI_BUILDS];
  }, [filter]);

  return (
    <section id="builds" className="landing-builds" aria-labelledby="builds-title">
      <div className="landing-wrap landing-builds-inner">
        <div className="landing-builds-head">
          <span className="landing-eyebrow">Build library</span>
          <h2 id="builds-title">Foundation and AI builds</h2>
          <p className="landing-builds-sub">
            Every build is a lesson you can open in the workspace. Start with the foundations, then assemble whole AI products.
          </p>
        </div>

        <div className="landing-builds-filter">
          <SegmentedControl<BuildFilter>
            label="Build type"
            value={filter}
            onValueChange={setFilter}
            options={[
              { label: `All (${FOUNDATION_BUILDS.length + AI_BUILDS.length})`, value: "all" },
              { label: `Foundations (${FOUNDATION_BUILDS.length})`, value: "foundation" },
              { label: `Applied AI (${AI_BUILDS.length})`, value: "ai" },
            ]}
          />
        </div>

        <div className="landing-builds-grid" key={filter}>
          {builds.map((build, i) => (
            <Link
              key={`${build.kind}-${build.name}`}
              href="/workspace"
              className="landing-build-card"
              style={{ animationDelay: `${Math.min(i * 40, 320)}ms` }}
            >
              <span className="landing-build-card-top">
                <span className="landing-build-card-kind">{build.kind}</span>
                <ArrowUpRight size={15} aria-hidden="true" className="landing-build-card-arrow" />
              </span>
              <span className="landing-build-card-title">{build.name}</span>
              <span className="landing-build-card-blurb">{build.blurb}</span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
