import { describe, expect, it } from "vitest";
import { base, dir } from "@sdlc-hub/fixtures";
import { checkChange, designHashOf, designOf, fanoutFiles, guard, loadProject, memorySource, parseScreenInventory, parseScreensManifest, snapshotName, stampScreens, type Change } from "../src/index.ts";

const slug = "notes";
const F = dir(slug);
// Two tiny images, as base64: the in-memory source keeps a binary file's text as its base64.
const PNG_A = Buffer.from("png-a-bytes").toString("base64");
const PNG_B = Buffer.from("png-b-bytes").toString("base64");

/** SDD 2.3's screens manifest in figma mode, as its template has it, stamped by the hub. */
const screens = (hash?: string, version = "https://www.figma.com/design/KEY/Shop?node-id=40-0&version-id=2291583477") =>
  [
    "---",
    "status: draft",
    'tool: "figma"',
    ...(hash ? [`design_hash: "${hash}"`] : []),
    `design_version: "${version}"`,
    "---",
    "",
    "# Screens — notes",
    "",
    "## Source",
    "",
    "- **Tool:** figma (from `docs/design-system.md`)",
    "- **File:** https://www.figma.com/design/KEY/Shop",
    "",
    "## Screens",
    "",
    "### SCR-01 — Note panel",
    "",
    "| State | Trigger / condition | Components (from the inventory) | Source-ref |",
    "|---|---|---|---|",
    "| default | a note exists | `Card` | 40:12 |",
    "| empty | no note yet | `EmptyState` | 40:13 |",
    "",
    "## New components",
    "",
  ].join("\n");

const design = { [`${F}/design/SCR-01-default.png`]: PNG_A, [`${F}/design/SCR-01-empty.png`]: PNG_B };

describe("the screens manifest", () => {
  it("reads the tool, the file, the stamp and the frame of each state", () => {
    expect(parseScreensManifest(screens("sha256:abc"))).toEqual({
      tool: "figma",
      file: "https://www.figma.com/design/KEY/Shop",
      designHash: "sha256:abc",
      designVersion: "https://www.figma.com/design/KEY/Shop?node-id=40-0&version-id=2291583477",
      screens: [{ id: "SCR-01", name: "Note panel", states: [{ state: "default", ref: "40:12" }, { state: "empty", ref: "40:13" }] }],
    });
  });

  it("names the snapshot of each state, and stamps the hash into the front matter, replacing an older one", () => {
    expect(snapshotName("SCR-01", "error — 403")).toBe("SCR-01-error-403.png");
    const once = stampScreens(screens(), "sha256:one");
    expect(parseScreensManifest(once).designHash).toBe("sha256:one");
    expect(parseScreensManifest(stampScreens(once, "sha256:two")).designHash).toBe("sha256:two");
    expect(stampScreens(once, "sha256:two").split("\n").filter((l) => l.startsWith("design_hash:"))).toHaveLength(1);
  });
});

describe("the version of a feature's design", () => {
  it("is one hash over the snapshots' bytes and names; any change of an image, a name or the set changes it", () => {
    const h = designHashOf(memorySource(design), slug)!;
    expect(h).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(designHashOf(memorySource({ ...design, [`${F}/design/SCR-01-empty.png`]: PNG_A }), slug)).not.toBe(h);
    expect(designHashOf(memorySource({ [`${F}/design/SCR-01-default.png`]: PNG_A }), slug)).not.toBe(h);
    expect(designHashOf(memorySource({}), slug)).toBeUndefined();
    // The same files as changes on top of an empty main give the same hash.
    const changes: Change[] = Object.entries(design).map(([path, next]) => ({ path, next, encoding: "base64" }));
    expect(designHashOf(memorySource({}), slug, changes)).toBe(h);
  });

  it("says what a feature's design is: its manifest, its snapshots, whether the stamp matches, and frames with no snapshot", () => {
    const h = designHashOf(memorySource(design), slug)!;
    const ok = designOf(memorySource({ ...design, [`${F}/screens.md`]: screens(h) }), slug)!;
    expect(ok).toMatchObject({ tool: "figma", hash: h, matches: true, missing: [], snapshots: [{ screen: "SCR-01", state: "default", path: "design/SCR-01-default.png" }, { screen: "SCR-01", state: "empty", path: "design/SCR-01-empty.png" }] });
    const partial = designOf(memorySource({ [`${F}/design/SCR-01-default.png`]: PNG_A, [`${F}/screens.md`]: screens(h) }), slug)!;
    expect(partial).toMatchObject({ matches: false, missing: ["SCR-01 empty"] });
  });
});

describe("hub-guard and the design", () => {
  const files = { ...base(), ...design, [`${F}/hub/feature.yaml`]: "title: Notes\nowner: olena.k\n" };
  const project = loadProject(memorySource(files)).value!;
  const h = designHashOf(memorySource(design), slug)!;
  const run = (main: Record<string, string>, changes: Change[]) =>
    guard({ author: "daria.l", pushers: ["daria.l"], changes }, { config: project.config, roles: project.roles, flow: project.flow, feature: () => files[`${F}/hub/feature.yaml`], main: memorySource(main) });

  it("lets the designer write the snapshots and the .pen file", () => {
    const ctx = { config: project.config, roles: project.roles };
    expect(checkChange("daria.l", { path: `${F}/design/SCR-01-default.png`, next: PNG_A, encoding: "base64" }, ctx)).toMatchObject({ ok: true });
    expect(checkChange("daria.l", { path: `${F}/screens.pen`, next: PNG_A, encoding: "base64" }, ctx)).toMatchObject({ ok: true });
    expect(checkChange("taras.m", { path: `${F}/design/SCR-01-default.png`, next: PNG_A, encoding: "base64" }, ctx)).toMatchObject({ ok: false });
  });

  it("passes snapshots that come with a manifest stamped with their hash", () => {
    const changes: Change[] = [...Object.entries(design).map(([path, next]): Change => ({ path, next, encoding: "base64" })), { path: `${F}/screens.md`, next: screens(h) }];
    expect(run({ ...base(), [`${F}/hub/feature.yaml`]: files[`${F}/hub/feature.yaml`]! }, changes)).toMatchObject({ ok: true });
  });

  it("refuses, in any mode, a snapshot changed without the manifest, and a manifest stamped with another hash", () => {
    const main = { ...files, [`${F}/screens.md`]: screens(h) };
    const swapped = run(main, [{ path: `${F}/design/SCR-01-empty.png`, base: PNG_B, next: PNG_A, encoding: "base64" }]);
    expect(swapped).toMatchObject({ ok: false, hard: true, findings: [{ path: `${F}/screens.md`, reason: expect.stringMatching(/does not match the snapshots in design\//) }] });
    const wrong = run(main, [{ path: `${F}/screens.md`, base: screens(h), next: screens("sha256:0000") }]);
    expect(wrong).toMatchObject({ ok: false, hard: true });
  });
});

describe("fan-out of the design", () => {
  it("copies the snapshots to the team's repository with the manifest, keeping their bytes", () => {
    const files = { ...base(), ...design, [`${F}/screens.md`]: screens(), [`${F}/hub/feature.yaml`]: "title: Notes\nowner: olena.k\nteams:\n  web: { lead: petro.v }\n" };
    const project = loadProject(memorySource(files)).value!;
    const out = fanoutFiles(memorySource(files), project.config, "web", "abc");
    expect(out[`${F}/design/SCR-01-default.png`]).toBe(PNG_A);
    expect(out[`${F}/_handoff.md`]).toContain("`design/SCR-01-default.png`");
  });
});

// SDD 2.3's ux-flows.md screen inventory, as the cycle's low-stock-alerts has it (shortened).
const UX_FLOWS = [
  "# UX flows — notes",
  "",
  "## Screen inventory",
  "",
  "| ID | Screen | Purpose | Entry | Exit |",
  "|---|---|---|---|---|",
  "| SCR-01 | Product page (admin) | Shows a product. | Admin search; a row of the Low stock list (SCR-02); the alert email link (SCR-04) | Back to where the user came from |",
  "| SCR-02 | Low stock list (admin) | Every product at or below its threshold. | Admin navigation | A row, which opens the product's page (SCR-01) |",
  "| SCR-04 | Low-stock alert email | One email per crossing. | Delivered to the Follower's inbox | The link, which leads to the product's page (SCR-01), through sign-in (SCR-07) |",
  "| SCR-05 | Access denied (admin) | Not for you. | Opening the list without the role | The admin navigation |",
  "| SCR-07 | Admin sign-in (existing) | Sign-in. | Any admin page opened while signed out | The page that was asked for, once signed in; access denied (SCR-05) without the role |",
  "",
  "## Flows",
  "",
].join("\n");

describe("the map of the screens", () => {
  it("reads the inventory's screens and how one leads to another, from both columns, once per pair", () => {
    expect(parseScreenInventory(UX_FLOWS)).toEqual({
      nodes: [
        { id: "SCR-01", name: "Product page (admin)" },
        { id: "SCR-02", name: "Low stock list (admin)" },
        { id: "SCR-04", name: "Low-stock alert email" },
        { id: "SCR-05", name: "Access denied (admin)" },
        { id: "SCR-07", name: "Admin sign-in (existing)" },
      ],
      edges: [
        { from: "SCR-02", to: "SCR-01", label: "A row, which opens the product's page" },
        { from: "SCR-04", to: "SCR-01", label: "The link, which leads to the product's page" },
        { from: "SCR-04", to: "SCR-07", label: "through sign-in" },
        { from: "SCR-07", to: "SCR-05", label: "access denied" },
      ],
    });
    expect(parseScreenInventory("# UX flows\n\nNo inventory.\n")).toEqual({ nodes: [], edges: [] });
  });

  it("comes with the design, with the files developers build from beside the snapshots", () => {
    const h = designHashOf(memorySource({ ...design, [`${F}/design/prototype.html`]: "<html></html>", [`${F}/design/tokens.json`]: "{}" }), slug)!;
    const claude = screens(h, "https://claude.ai/design/p/abc").replace('tool: "figma"', 'tool: "claude"');
    const d = designOf(memorySource({ ...design, [`${F}/design/prototype.html`]: "<html></html>", [`${F}/design/tokens.json`]: "{}", [`${F}/screens.md`]: claude, [`${F}/ux-flows.md`]: UX_FLOWS }), slug)!;
    expect(d).toMatchObject({ tool: "claude", version: "https://claude.ai/design/p/abc", matches: true, missing: [] });
    expect(d.files).toEqual([{ path: "design/prototype.html", kind: "html" }, { path: "design/tokens.json", kind: "json" }]);
    expect(d.map.edges).toHaveLength(4);
    // A Claude design is drawn: a state without its snapshot is missing, as in Figma.
    const partial = designOf(memorySource({ [`${F}/design/SCR-01-default.png`]: PNG_A, [`${F}/screens.md`]: claude }), slug)!;
    expect(partial.missing).toEqual(["SCR-01 empty"]);
  });
});

