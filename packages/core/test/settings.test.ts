import { describe, expect, it } from "vitest";
import { CONFIG } from "@sdlc-hub/fixtures";
import { guardSettings, parseConfig, settingsChange, settingsEdit } from "../src/index.ts";

const commented = `# Written by setup\n${CONFIG}`;

describe("Settings: edits to .hub/config.yaml", () => {
  it("sets advisory mode and switches checks off, keeping the rest of the file and its comments", () => {
    const c = settingsChange(commented, { guard: { mode: "advisory", checks: { pushers: false } } });
    if (typeof c === "string") throw new Error(c);
    expect(c).toMatchObject({ path: ".hub/config.yaml", base: commented });
    expect(c.next).toMatch(/^# Written by setup\n/);
    const cfg = parseConfig(c.next!, "c").value!;
    expect(guardSettings(cfg)).toEqual({ mode: "advisory", checks: { files: true, signoffs: true, pushers: false, members: true } });
    expect(cfg.teams).toEqual(parseConfig(CONFIG, "c").value!.teams);
  });

  it("turns headless runs and assistants on and off, and sets or clears links", () => {
    const c = settingsChange(CONFIG, { headless: true, assistants: { cursor: true, codex: false }, links: { figma: "https://figma.com/p/1", confluence: "" } });
    if (typeof c === "string") throw new Error(c);
    const cfg = parseConfig(c.next!, "c").value!;
    expect(cfg.headless.enabled).toBe(true);
    expect(cfg.assistants).toEqual(["claude", "cursor"]);
    expect(cfg.links).toEqual({ figma: "https://figma.com/p/1" });
  });

  it("adds a team after install, with an id from its name, and refuses one that clashes", () => {
    const c = settingsChange(CONFIG, { addTeam: { name: "Desktop App", repo: "desktop", kind: "desktop" } });
    if (typeof c === "string") throw new Error(c);
    const cfg = parseConfig(c.next!, "c").value!;
    expect(cfg.teams.at(-1)).toEqual({ id: "desktop-app", name: "Desktop App", repo: "shop/desktop", kind: "desktop" });
    expect(settingsChange(CONFIG, { addTeam: { name: "Web", repo: "web2", kind: "web" } })).toMatch(/Two teams use the id web/);
    expect(settingsChange(CONFIG, { addTeam: { name: "Again", repo: "web-admin", kind: "web" } })).toMatch(/same repository/);
    expect(settingsEdit({ addTeam: { name: "X", repo: "x", kind: "spaceship" } })).toMatch(/kind/);
  });

  it("overrides a model's prices, and removes the override", () => {
    const price = { input: 3, cache_write_5m: 3.75, cache_write_1h: 6, cache_read: 0.3, output: 15 };
    const c = settingsChange(CONFIG, { prices: { "claude-opus-5-5": price } });
    if (typeof c === "string") throw new Error(c);
    expect(parseConfig(c.next!, "c").value!.prices).toEqual({ "claude-opus-5-5": price });
    const back = settingsChange(c.next!, { prices: { "claude-opus-5-5": null } });
    if (typeof back === "string") throw new Error(back);
    expect(parseConfig(back.next!, "c").value!.prices).toBeUndefined();
    expect(settingsEdit({ prices: { "claude-opus-5-5": { ...price, output: -1 } } })).toMatch(/price/);
    expect(settingsEdit({ prices: { "Bad Model": price } })).toMatch(/model/);
  });

  it("edits a team, keeps its id, and moves the API contract to it", () => {
    const c = settingsChange(CONFIG, { editTeam: { id: "web", name: "Web admin", repo: "admin-web", kind: "web", test: "npm test", api_contract: true } });
    if (typeof c === "string") throw new Error(c);
    const teams = parseConfig(c.next!, "c").value!.teams;
    expect(teams.find((t) => t.id === "web")).toEqual({ id: "web", name: "Web admin", repo: "shop/admin-web", kind: "web", test: "npm test", api_contract: true });
    expect(teams.find((t) => t.id === "backend")?.api_contract).toBeUndefined();
    expect(settingsChange(CONFIG, { editTeam: { id: "nope", name: "X" } })).toMatch(/no team nope/);
  });

  it("removes a team, but not the last one", () => {
    const c = settingsChange(CONFIG, { removeTeam: "ios" });
    if (typeof c === "string") throw new Error(c);
    expect(parseConfig(c.next!, "c").value!.teams.map((t) => t.id)).toEqual(["backend", "web", "android"]);
    const one = `schema_version: 1\ngit: { provider: gitlab, host: g, namespace: shop, repo: product-specs }\nproject: { name: P }\nteams:\n  - { id: app, name: App, repo: shop/app, kind: other }\ntracker: { type: none }\nassistants: [claude]\nengine: sdd\nheadless: { enabled: false }\n`;
    expect(settingsChange(one, { removeTeam: "app" })).toMatch(/at least one team/);
  });

  it("says when nothing changes, and refuses what is not a setting", () => {
    expect(settingsChange(CONFIG, { headless: parseConfig(CONFIG, "c").value!.headless.enabled })).toBe("Nothing to change");
    expect(settingsEdit({ guard: { mode: "loose" } })).toMatch(/mode/);
    expect(settingsEdit({ teams: [] })).toMatch(/teams/);
    expect(settingsEdit({ links: { figma: "not a link" } })).toMatch(/https/);
    expect(settingsEdit({ guard: { checks: { files: false } } })).toEqual({ guard: { checks: { files: false } } });
  });
});

describe("Settings: the MCP servers of the project", () => {
  it("adds a server on one line, changes it and removes it", () => {
    const c = settingsChange(CONFIG, { mcp: { figma: { url: "https://mcp.figma.com/mcp", roles: ["designer", "dev"], steps: ["screens"] } } });
    if (typeof c === "string") throw new Error(c);
    expect(c.next).toMatch(/^mcp:\n  figma: \{ url: https:\/\/mcp.figma.com\/mcp, roles: \[ designer, dev \], steps: \[ screens \] \}$/m);
    expect(parseConfig(c.next!, "c").value!.mcp).toEqual({ figma: { url: "https://mcp.figma.com/mcp", roles: ["designer", "dev"], steps: ["screens"] } });
    const gone = settingsChange(c.next!, { mcp: { figma: null } });
    if (typeof gone === "string") throw new Error(gone);
    expect(gone.next).not.toMatch(/mcp/);
  });

  it("refuses a header, a token or an address that is not http(s)", () => {
    expect(settingsEdit({ mcp: { x: { url: "https://x/mcp", roles: ["po"], headers: { a: "b" } } } })).toMatch(/no header or token/);
    expect(settingsEdit({ mcp: { x: { url: "ftp://x/mcp", roles: ["po"] } } })).toMatch(/https/);
    expect(settingsEdit({ mcp: { x: { url: "https://x/mcp", roles: [] } } })).toMatch(/roles/);
    expect(settingsEdit({ mcp: { X: null } })).toMatch(/not a server name/);
  });
});
