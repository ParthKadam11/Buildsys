import { describe, expect, it } from "vitest";
import { componentRegistry } from "./registry";
import { COMPONENT_CONNECTIONS, getConnectionGuide, resolveConnectionNames } from "./component-connections";

describe("component connection guides", () => {
  const validTypes = new Set(componentRegistry.map((c) => c.type));

  it("covers every component in the registry", () => {
    for (const def of componentRegistry) {
      const guide = getConnectionGuide(def.type);
      expect(guide, `missing connection guide for ${def.type}`).toBeDefined();
      expect(guide!.hint.trim().length).toBeGreaterThan(0);
      const totalLinks = (guide!.from?.length ?? 0) + (guide!.to?.length ?? 0);
      expect(totalLinks, `no from/to entries for ${def.type}`).toBeGreaterThan(0);
    }
  });

  it("only references valid registry component types", () => {
    for (const [type, guide] of Object.entries(COMPONENT_CONNECTIONS)) {
      expect(validTypes.has(type), `unknown key ${type}`).toBe(true);
      for (const upstream of guide.from ?? []) {
        expect(validTypes.has(upstream), `unknown upstream ${upstream} on ${type}`).toBe(true);
      }
      for (const downstream of guide.to ?? []) {
        expect(validTypes.has(downstream), `unknown downstream ${downstream} on ${type}`).toBe(true);
      }
    }
  });

  it("resolves component types to display names", () => {
    const resolved = resolveConnectionNames(getConnectionGuide("client")?.to);
    expect(resolved.map((r) => r.name)).toContain("Server");
    expect(resolved.map((r) => r.name)).toContain("API Gateway");
  });
});
