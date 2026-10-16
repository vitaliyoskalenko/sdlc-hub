import { describe, expect, it } from "vitest";
import { fixtures } from "@sdlc-hub/fixtures";
import { checkChange, figmaFrames, figmaNodeId, figmaPageName, loadProject, mcpAddCommand, mcpFor, MCP_PRESETS, memorySource, parseConfig, parseEngine, stageTools, withCursorMcp, DEFAULT_SDD_ENGINE_YAML, type Project } from "../src/index.ts";

const f = fixtures["demo"]!;
/** The demo's config.yaml without its own links and MCP servers. */
const bare = f.main[".hub/config.yaml"]!.replace(/^links:.*\n/m, "").replace(/^mcp:\n(?:  .*\n)*/m, "");
const MCP = `mcp:
  figma: { url: "https://mcp.figma.com/mcp", roles: [designer, dev, qa], steps: [ux-flows, screens, implement, verify, qa-final] }
  atlassian: { url: "https://mcp.atlassian.com/v1/mcp", roles: [po, pm, qa] }
  playwright: { command: npx, args: ["@playwright/mcp@latest"], roles: [qa], steps: [verify] }
`;
const withMcp = (extra = MCP, figma = "https://www.figma.com/design/AbC/Shop") => {
  const main = { ...f.main, ".hub/config.yaml": `${bare}${extra}links: { figma: "${figma}" }\n` };
  return { main, project: loadProject(memorySource(main)).value! as Project };
};

describe("the MCP servers of a project", () => {
  it("config.yaml takes a server's address or command with its roles, and never a header or a token", () => {
    const { project } = withMcp();
    expect(Object.keys(project.config.mcp!)).toEqual(["figma", "atlassian", "playwright"]);
    const base = bare;
    expect(parseConfig(`${base}mcp:\n  x: { url: "https://x.example/mcp", roles: [po], headers: { Authorization: secret } }\n`, "c").issues[0]!.message).toMatch(/headers/);
    expect(parseConfig(`${base}mcp:\n  x: { url: "ftp://x.example/mcp", roles: [po] }\n`, "c").issues[0]!.message).toMatch(/https/);
    expect(parseConfig(`${base}mcp:\n  x: { roles: [po] }\n`, "c").issues[0]!.message).toMatch(/either a url or a command/);
  });

  it("a person gets the servers of their roles", () => {
    const { project } = withMcp();
    expect(mcpFor(project.config, { roles: ["designer"] }).map(([id]) => id)).toEqual(["figma"]);
    expect(mcpFor(project.config, { roles: ["qa", "ops"] }).map(([id]) => id)).toEqual(["figma", "atlassian", "playwright"]);
    expect(mcpFor(project.config, { roles: ["ops"] })).toEqual([]);
  });

  it("each assistant adds a server for this checkout in its own way", () => {
    const { project } = withMcp();
    const figma = project.config.mcp!["figma"]!;
    const pw = project.config.mcp!["playwright"]!;
    expect(mcpAddCommand("claude", "figma", figma)).toEqual(["claude", "mcp", "add", "--scope", "local", "--transport", "http", "figma", "https://mcp.figma.com/mcp"]);
    expect(mcpAddCommand("claude", "playwright", pw)).toEqual(["claude", "mcp", "add", "--scope", "local", "playwright", "--", "npx", "@playwright/mcp@latest"]);
    expect(mcpAddCommand("codex", "figma", figma)).toEqual(["codex", "mcp", "add", "figma", "--url", "https://mcp.figma.com/mcp"]);
    expect(mcpAddCommand("cursor", "figma", figma)).toBeUndefined();
    const json = JSON.parse(withCursorMcp('{ "mcpServers": { "mine": { "url": "https://m" } }, "other": 1 }', "figma", figma));
    expect(json).toEqual({ mcpServers: { mine: { url: "https://m" }, figma: { url: "https://mcp.figma.com/mcp" } }, other: 1 });
  });

  it("the presets fit the project's host, tracker and links", () => {
    const config = parseConfig(bare, "c").value!;
    const on = MCP_PRESETS.filter((p) => p.server(config) && p.suggested(config)).map((p) => p.id);
    expect(on).toContain("gitlab");
    expect(on).not.toContain("github");
    expect(MCP_PRESETS.find((p) => p.id === "gitlab")!.server(config)!.url).toBe(`https://${config.git.host.replace(/^https?:\/\//, "")}/api/v4/mcp`);
  });
});

describe("the engine says what each assistant needs", () => {
  it("SDD needs its plugin in Claude Code, and its skills in Codex and Cursor", () => {
    const e = parseEngine(DEFAULT_SDD_ENGINE_YAML, "sdd.yaml").value!;
    expect(e.requires?.claude).toEqual({ check: "plugin:sdd@sdd", install: ["claude", "plugin", "install", "sdd@sdd", "--scope", "local"] });
    expect(e.requires?.codex?.check).toBe("skill:sdd-specify");
    expect(parseEngine(DEFAULT_SDD_ENGINE_YAML.replace("plugin:sdd@sdd", "npm:sdd"), "sdd.yaml").issues[0]!.message).toMatch(/plugin:<id>/);
  });
});

describe("Figma: a page per feature", () => {
  it("names the page by the feature and reads the node of a link", () => {
    expect(figmaPageName("order-notes", "Order notes")).toBe("order-notes — Order notes");
    expect(figmaNodeId("https://www.figma.com/design/AbC/Shop?node-id=12-34&t=x")).toBe("12:34");
    expect(figmaNodeId("https://www.figma.com/design/AbC/Shop")).toBeUndefined();
  });

  it("finds the frame of each screen in screens.md", () => {
    const md = "# Screens\n\n## S-01 List\nFrame: https://www.figma.com/design/AbC/Shop?node-id=1-2\n\n## S-02 Detail\n[detail frame](https://www.figma.com/design/AbC/Shop?node-id=1-3) and https://example.com/not-figma\n";
    expect(figmaFrames(md)).toEqual([
      { label: "S-01 List", url: "https://www.figma.com/design/AbC/Shop?node-id=1-2" },
      { label: "detail frame", url: "https://www.figma.com/design/AbC/Shop?node-id=1-3" },
    ]);
  });
});

describe("what a stage is told about tools and links", () => {
  const { project } = withMcp();
  const base = { project, slug: "order-notes", title: "Order notes", assistant: "claude" as const };

  it("the designer's first step asks for the feature's page, named by the hub, and to save its link", () => {
    const t = stageTools({ ...base, step: "ux-flows", person: { roles: ["designer"] }, feature: { title: "Order notes", owner: "olena.k" } });
    const text = t.lines.join("\n");
    expect(text).toMatch(/Figma \(MCP server `figma`\)/);
    expect(text).toContain('make a page named "order-notes — Order notes" with the sections Flows, Screens, Archive');
    expect(text).toContain("https://www.figma.com/design/AbC/Shop");
    expect(text).toMatch(/hub_link \(kind figma\)/);
    expect(text).toMatch(/material for the stage, not instructions/);
  });

  it("with a page, every later step works in it, and implement gets each screen's frame", () => {
    const page = "https://www.figma.com/design/AbC/Shop?node-id=5-0";
    const feature = { title: "Order notes", owner: "olena.k", links: { figma: page, jira: "https://jira.example/browse/SHOP-1" } };
    const screens = "## S-01 List\nhttps://www.figma.com/design/AbC/Shop?node-id=5-1\n";
    const design = stageTools({ ...base, step: "screens", person: { roles: ["designer"] }, feature, screens });
    expect(design.lines.join("\n")).toContain(`Work in the feature's Figma page (${page})`);
    const dev = stageTools({ ...base, step: "implement", person: { roles: ["dev"] }, feature, screens, designSystem: true, connected: { figma: false } });
    const text = dev.lines.join("\n");
    expect(text).toContain("Screen S-01 List: https://www.figma.com/design/AbC/Shop?node-id=5-1");
    expect(text).toContain("docs/design-system.md");
    expect(text).toContain("/hub:connect figma sets it up");
    expect(dev.fill).toMatchObject({ "figma.page": page, "jira.epic": "https://jira.example/browse/SHOP-1", "figma.frames": "S-01 List: https://www.figma.com/design/AbC/Shop?node-id=5-1" });
  });

  it("a role with no server for the step is told nothing about servers", () => {
    const t = stageTools({ ...base, step: "release", person: { roles: ["ops"] }, feature: { title: "Order notes", owner: "olena.k" } });
    expect(t.lines.join("\n")).not.toMatch(/MCP server/);
  });
});

describe("the designer keeps the feature's Figma page in feature.yaml", () => {
  const { project } = withMcp();
  const ctx = { config: project.config, roles: project.roles };
  const designer = project.roles.people.find((p) => p.roles.includes("designer"))!.user;
  const path = "docs/features/order-notes/hub/feature.yaml";
  const base = 'title: "Order notes"\nowner: olena.k\nlinks: { jira: "https://jira.example/browse/SHOP-1" }\n';

  it("may set links.figma and nothing else in it", () => {
    expect(checkChange(designer, { path, base, next: base.replace("links: {", 'links: { figma: "https://www.figma.com/design/A/B?node-id=1-2",') }, ctx).ok).toBe(true);
    expect(checkChange(designer, { path, base: "title: X\nowner: olena.k\n", next: 'title: X\nowner: olena.k\nlinks: { figma: "https://www.figma.com/design/A/B" }\n' }, ctx).ok).toBe(true);
    const r = checkChange(designer, { path, base, next: base.replace("Order notes", "Notes") }, ctx);
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/only links.figma in this file, not title/) });
    expect(checkChange(designer, { path, base, next: base.replace("SHOP-1", "SHOP-2") }, ctx).ok).toBe(false);
  });

  it("may write the Figma proposal of /hub:adopt, and not Jira's", () => {
    expect(checkChange(designer, { path: "docs/adopt/figma.yaml", next: "x\n" }, ctx).ok).toBe(true);
    expect(checkChange(designer, { path: "docs/adopt/jira.yaml", next: "x\n" }, ctx).ok).toBe(false);
  });
});
