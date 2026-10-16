import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { adoptChanges, adoptedFeature, adoptRoles, adoptSchema, adoptState, designSystemChange, memorySource, readAdoptions, type Adoption } from "../src/index.ts";

const FEATURE = "docs/features/order-notes/hub/feature.yaml";
const figma: Adoption = {
  schema_version: 1,
  source: "figma",
  read_at: "2026-10-16T10:00:00Z",
  items: [
    { kind: "link", feature: "order-notes", links: { figma: "https://www.figma.com/design/A/Shop?node-id=5-0" }, name: "Order notes", why: "the page's name is the feature's title" },
    { kind: "feature", slug: "gift-cards", title: "Gift cards", links: { figma: "https://www.figma.com/design/A/Shop?node-id=9-0" }, name: "Gift cards (WIP)" },
    { kind: "design-system", content: "# Design system\n\nColours: primary #3355ff.\n", name: "Tokens page" },
    { kind: "unmatched", name: "Old onboarding", link: "https://www.figma.com/design/A/Shop?node-id=7-0" },
  ],
};

describe("adopting the hub mid-project", () => {
  it("a proposal is written as data for the site and a report for people, and reads back", () => {
    const [data, report] = adoptChanges(memorySource({}), figma, "# What the Figma file has\n");
    expect(data!.path).toBe("docs/adopt/figma.yaml");
    expect(report).toMatchObject({ path: "docs/adopt/figma.md", next: "# What the Figma file has\n" });
    expect(adoptSchema.parse(parse(data!.next!))).toEqual(figma);
    const specs = memorySource({ [data!.path]: data!.next! });
    expect(readAdoptions(specs)).toEqual([{ source: "figma", adoption: figma }]);
  });

  it("refuses a proposal with a link that is not https", () => {
    const bad = { ...figma, items: [{ kind: "unmatched" as const, name: "x", link: "javascript:alert(1)" }] };
    expect(() => adoptChanges(memorySource({}), bad, "r")).toThrow(/https/);
  });

  it("each item is done by what main has, never by a field typed in", () => {
    const empty = memorySource({ [FEATURE]: "title: Order notes\nowner: olena.k\n" });
    expect(figma.items.map((i) => adoptState(empty, i))).toEqual(["todo", "todo", "todo", "info"]);
    const done = memorySource({
      [FEATURE]: 'title: Order notes\nowner: olena.k\nlinks: { figma: "https://www.figma.com/design/A/Shop?node-id=5-0" }\n',
      "docs/features/gift-cards/hub/feature.yaml": "title: Gift cards\nowner: olena.k\n",
      "docs/design-system.md": "# Design system\n\nColours: primary #3355ff.\n",
    });
    expect(figma.items.map((i) => adoptState(done, i))).toEqual(["done", "done", "done", "info"]);
    const other = memorySource({ [FEATURE]: 'title: Order notes\nowner: olena.k\nlinks: { figma: "https://www.figma.com/design/A/Other" }\n', "docs/design-system.md": "# Ours\n" });
    expect(adoptState(other, figma.items[0]!)).toBe("differs");
    expect(adoptState(other, figma.items[2]!)).toBe("exists");
    expect(adoptState(memorySource({}), figma.items[0]!)).toBe("no-feature");
  });

  it("names who acts on each item", () => {
    expect(figma.items.map((i) => adoptRoles("figma", i))).toEqual([["designer", "po", "pm"], ["po"], ["designer"], ["designer"]]);
    expect(adoptRoles("jira", { kind: "link", feature: "x", links: { jira: "https://j/browse/A-1" }, name: "A-1" })).toEqual(["po", "pm"]);
  });

  it("a new feature takes its title and links from every proposal that names it", () => {
    const jira: Adoption = { schema_version: 1, source: "jira", read_at: "2026-10-16T11:00:00Z", items: [{ kind: "feature", slug: "gift-cards", title: "Gift cards", links: { jira: "https://j/browse/SHOP-9" }, name: "SHOP-9" }] };
    const files = Object.fromEntries([...adoptChanges(memorySource({}), figma, "r"), ...adoptChanges(memorySource({}), jira, "r")].map((c) => [c.path, c.next!]));
    expect(adoptedFeature(memorySource(files), "gift-cards")).toEqual({ title: "Gift cards", links: { figma: "https://www.figma.com/design/A/Shop?node-id=9-0", jira: "https://j/browse/SHOP-9" }, from: ["figma", "jira"] });
    expect(adoptedFeature(memorySource(files), "order-notes")).toBeUndefined();
  });

  it("the design system's first version is a new file; the same text again is nothing to change", () => {
    expect(designSystemChange(memorySource({}), "# DS\n")).toEqual({ path: "docs/design-system.md", next: "# DS\n" });
    expect(() => designSystemChange(memorySource({ "docs/design-system.md": "# DS\n" }), "# DS")).toThrow(/Nothing to change/);
  });
});
