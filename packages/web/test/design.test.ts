import { describe, expect, it } from "vitest";
import type { FeatureDetail } from "../src/api.ts";
import { DesignCard } from "../src/design.tsx";

/** The images of a drawn card, without a browser: the card uses no hooks. */
const images = (node: unknown): string[] => {
  if (Array.isArray(node)) return node.flatMap(images);
  const v = node as { type?: unknown; props?: { alt?: string; children?: unknown } } | null;
  if (!v?.props) return [];
  return [...(v.type === "img" ? [v.props.alt ?? ""] : []), ...images(v.props.children)];
};

describe("the design card", () => {
  const states = ["default", "loading", "empty", "error", "no access", "wide"];
  const snapshots = states.map((state) => ({ screen: "SCR-01", name: "List", state, ref: "1:2", path: `design/SCR-01-${state}.png` }));
  const detail = { state: { slug: "a" }, design: { tool: "figma", matches: true, hash: "h", snapshots, missing: [] } } as unknown as FeatureDetail;

  it("shows every state in the sign-off review, as on Documents: the sign-off covers them all", () => {
    const all = states.map((s) => `SCR-01 ${s}`);
    expect(images(DesignCard({ detail }))).toEqual(all);
    expect(images(DesignCard({ detail, compact: true }))).toEqual(all);
  });
});
