import { describe, expect, it } from "vitest";
import { CONFIG } from "@sdlc-hub/fixtures";
import { adoptRoles, configSchema, copyItems, featureDetailsChange, LINK_KINDS, MCP_PRESETS, memorySource, parseConfig, settingsChange, settingsEdit, stageTools, type Config, type FeatureState, type Project, type Roles } from "../src/index.ts";

const withTracker = (tracker: string): Config => {
  const r = parseConfig(CONFIG.replace(/^tracker:.*$/m, `tracker: ${tracker}`), "c");
  if (!r.value) throw new Error(r.issues.map((i) => i.message).join("; "));
  return r.value;
};
const roles = { schema_version: 1, people: [{ user: "petro.v", name: "Petro V.", roles: ["dev"], team: "backend", lead: true }, { user: "ivan.b", name: "Ivan B.", roles: ["dev"], team: "backend" }] } as unknown as Roles;
const state = {
  slug: "order-notes",
  title: "Order notes",
  teams: [
    { id: "backend", source: "hub-state", snapshot: { tasks: [{ id: "T1", title: "Notes table", layer: "data", deps: [], acs: ["AC-01"] }, { id: "T2", title: "Notes API", layer: "api", deps: ["T1"], acs: [], dod: "The contract tests pass" }], tracker: [{ id: "T1", status: "done", blocked_by: [] }, { id: "T2", status: "in_progress", blocked_by: ["T1"] }] } },
    { id: "web", source: "none" },
  ],
  owners: [{ team: "backend", task: "T2", owner: "ivan.b", from: "site" }],
  bugs: [
    { id: "BUG-0012", title: "Shown without access", team: "backend", severity: "critical", status: "open", ac: "AC-04" },
    { id: "BUG-0013", title: "Typo", team: "web", severity: "low", status: "rejected" },
  ],
} as unknown as FeatureState;
const project = (tracker: string) => ({ config: withTracker(tracker), roles }) as unknown as Project;

describe("TaskMe as the project's tracker", () => {
  it("needs no address, unlike Jira", () => {
    expect(withTracker("{ type: taskme }").tracker).toEqual({ type: "taskme" });
    expect(configSchema.shape.tracker.safeParse({ type: "trello" }).success).toBe(false);
  });

  it("suggests its MCP server, and a stage is told about it and the feature's list", () => {
    const preset = MCP_PRESETS.find((p) => p.id === "taskme")!;
    const config = withTracker("{ type: taskme }");
    expect(preset.suggested(config)).toBe(true);
    expect(preset.suggested(withTracker("{ type: none }"))).toBe(false);
    expect(preset.server(config)).toMatchObject({ url: "https://mcp.taskme.pro/mcp", roles: ["po", "pm", "dev", "qa"] });
    const list = "https://app.taskme.pro/list?id=l1";
    const r = stageTools({ project: { config: { ...config, mcp: { taskme: preset.server(config)! } }, flow: { steps: [] } } as unknown as Project, slug: "x", title: "X", step: "clarify", person: { roles: ["po"] }, assistant: "claude", feature: { title: "X", owner: "o", links: { taskme: list } } });
    expect(r.lines.join("\n")).toContain("- TaskMe (MCP server `taskme`)");
    expect(r.lines.join("\n")).toContain(`- TaskMe: ${list}`);
    expect(r.fill["taskme.list"]).toBe(list);
  });

  it("is a link of a feature: the address of a list or a task", () => {
    expect(LINK_KINDS).toContain("taskme");
    const main = memorySource({ "docs/features/x/hub/feature.yaml": "title: X\nowner: olena.k\n" });
    expect(featureDetailsChange(main, "x", { links: { taskme: "https://app.taskme.pro/list?id=l1" } }).next).toContain("https://app.taskme.pro/list?id=l1");
    expect(() => featureDetailsChange(main, "x", { links: { taskme: "https://app.taskme.pro/home" } })).toThrow(/a list or a task/);
    expect(adoptRoles("taskme", { kind: "unmatched", name: "n" })).toEqual(["po", "pm"]);
  });
});

describe("Settings: the tracker", () => {
  const next = (base: string, tracker: Record<string, unknown>) => {
    const edit = settingsEdit({ tracker });
    if (typeof edit === "string") return edit;
    const c = settingsChange(base, edit);
    return typeof c === "string" ? c : parseConfig(c.next!, "c").value!.tracker;
  };

  it("goes from Jira to TaskMe without Jira's fields, and back only with an address and a key", () => {
    expect(next(CONFIG, { type: "taskme", mirror_tasks: true, mirror_bugs: true })).toEqual({ type: "taskme", mirror_tasks: true, mirror_bugs: true });
    const taskme = CONFIG.replace(/^tracker:.*$/m, "tracker: { type: taskme, mirror_tasks: true }");
    expect(next(taskme, { type: "jira" })).toMatch(/Jira needs an address and a project key/);
    expect(next(taskme, { type: "jira", url: "https://j.example.com", project_key: "SHOP" })).toEqual({ type: "jira", url: "https://j.example.com", project_key: "SHOP" });
    expect(next(taskme, { type: "none" })).toEqual({ type: "none" });
  });

  it("refuses what the tracker does not have", () => {
    expect(next(CONFIG, { type: "trello" })).toMatch(/none, Jira or TaskMe/);
    expect(next(CONFIG, { type: "taskme", token: "x" })).toMatch(/no token/);
    expect(next(CONFIG, { type: "jira", url: "http://j", project_key: "S" })).toMatch(/https/);
    expect(next(CONFIG, { type: "taskme", mirror_bugs: "yes" })).toMatch(/on or off/);
  });
});

describe("what the one-way copy holds", () => {
  it("is each task and each bug under a key that never changes, with who has it and whether it is over", () => {
    const items = copyItems(project("{ type: taskme, mirror_tasks: true, mirror_bugs: true }"), state);
    expect(items.map((i) => [i.key, i.done])).toEqual([["order-notes/backend/T1", true], ["order-notes/backend/T2", false], ["order-notes/bugs/BUG-0012", false], ["order-notes/bugs/BUG-0013", true]]);
    // No owner: the lead has it.
    expect(items.map((i) => i.owner)).toEqual(["Petro V.", "Ivan B.", undefined, undefined]);
    expect(items[1]).toMatchObject({ title: "Backend · T2 Notes API", url: expect.stringMatching(/^https:\/\/.+\/docs\/features\/order-notes$/) });
    expect(items[1]!.details).toContain("Status in the hub: in progress");
    expect(items[1]!.details).toContain("Done when: The contract tests pass");
    expect(items[2]).toMatchObject({ title: "BUG-0012 Shown without access", priority: "high", url: expect.stringMatching(/hub\/bugs\/BUG-0012\.md$/) });
  });

  it("is only what Settings turns on", () => {
    expect(copyItems(project("{ type: taskme, mirror_bugs: true }"), state).map((i) => i.kind)).toEqual(["bug", "bug"]);
    expect(copyItems(project("{ type: taskme }"), state)).toEqual([]);
  });
});
