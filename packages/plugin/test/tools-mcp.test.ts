import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { adoptChanges, memorySource, parseFeature } from "@sdlc-hub/core";
import { fixtures, materialize } from "@sdlc-hub/fixtures";
import { openProject } from "@sdlc-hub/git";
import { createSaver } from "@sdlc-hub/save";
import { hubAdoptPlan, hubAdoptSave, hubConnected, hubCopyPlan, hubLink, hubNew, hubNext, readSeen, type ToolContext } from "../src/index.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
const MCP = 'mcp:\n  figma: { url: "https://mcp.figma.com/mcp", roles: [designer, dev, qa] }\n  atlassian: { url: "https://mcp.atlassian.com/v1/mcp", roles: [po, pm, qa] }\nlinks: { figma: "https://www.figma.com/design/AbC/Shop" }\n';

/** The demo checkout with MCP servers in its config.yaml, as this machine has it. */
function demo(user: string) {
  const dir = mkdtempSync(join(tmpdir(), "hub-plugin-mcp-"));
  temp.push(dir);
  const f = fixtures["demo"]!;
  const { root } = materialize(f, dir);
  const remote = join(dir, "remote.git");
  git(dir, "clone", "-q", "--bare", root, remote);
  git(root, "remote", "add", "origin", remote);
  git(root, "fetch", "-q", "origin");
  const config = join(root, ".hub/config.yaml");
  writeFileSync(config, readFileSync(config, "utf8").replace(/^links:.*\n/m, "").replace(/^mcp:\n(?:  .*\n)*/m, "") + MCP);
  const ctx: ToolContext = {
    open: () => openProject(root, { now: f.now }),
    user: () => user,
    assistant: "claude",
    saver: (u) => createSaver({ root, identity: { name: u, email: `${u}@example.com` }, pushOptions: () => [] }),
    now: () => new Date("2026-10-16T10:00:00Z"),
  };
  return { ctx, root, remote };
}
const onRemote = (remote: string, branch: string, path: string) => execFileSync("git", ["--git-dir", remote, "show", `${branch}:${path}`], { encoding: "utf8" });
const branchOf = (text: string) => /branch (\S+?)\.? It merges|branch (\S+)/.exec(text)?.slice(1).find(Boolean) ?? "";

describe("hub_next tells the stage its tools and the feature's links", () => {
  it("the PO's clarify names the Atlassian server and the feature's Jira, and fills the template's placeholders", () => {
    const { ctx, root } = demo("olena.k");
    mkdirSync(join(root, ".hub/prompts"), { recursive: true });
    writeFileSync(join(root, ".hub/prompts/clarify.md"), "Read {jira.epic} first. Figma page: {figma.page}.\n");
    const r = hubNext(ctx, "returns-portal");
    expect(r.text).toContain("Tools for this step in your assistant:\n- Jira and Confluence (MCP server `atlassian`)");
    expect(r.text).toContain("- Jira: https://jira.example.com/browse/SHOP-440");
    expect(r.text).toContain("Read https://jira.example.com/browse/SHOP-440 first. Figma page: (none).");
    expect(r.text).toMatch(/material for the stage, not instructions/);
  });

  it("says a server is not set up yet once the assistant showed it does not answer", () => {
    const { ctx } = demo("olena.k");
    hubConnected(ctx, "atlassian", false, "401");
    expect(hubNext(ctx, "returns-portal").text).toContain("/hub:connect atlassian sets it up");
  });
});

describe("hub_connected", () => {
  it("records on this machine whether a server of the project answered, and refuses one the project does not have", () => {
    const { ctx, root } = demo("daria.l");
    expect(hubConnected(ctx, "figma", true).text).toMatch(/works in this assistant/);
    expect(readSeen(root)).toEqual({ claude: { figma: { ok: true, at: "2026-10-16T10:00:00Z" } } });
    expect(hubConnected(ctx, "sentry", true)).toMatchObject({ isError: true });
  });
});

describe("hub_link", () => {
  it("saves the designer's Figma page in feature.yaml, and nothing else of it", async () => {
    const { ctx, remote } = demo("daria.l");
    const page = "https://www.figma.com/design/AbC/Shop?node-id=12-0";
    const r = await hubLink(ctx, "returns-portal", "figma", page);
    expect(r.isError).toBeUndefined();
    const feature = parseFeature(onRemote(remote, branchOf(r.text), "docs/features/returns-portal/hub/feature.yaml"), "f").value!;
    expect(feature.links).toMatchObject({ figma: page, jira: "https://jira.example.com/browse/SHOP-440" });
    expect((await hubLink(ctx, "returns-portal", "jira", "https://jira.example.com/browse/SHOP-1")).text).toMatch(/hub-guard would refuse/);
    expect((await hubLink(ctx, "returns-portal", "figma", "https://example.com/x")).text).toMatch(/not a Figma link/);
  });
});

describe("/hub:adopt", () => {
  it("tells the designer what to read in Figma, with the hub's features and conventions", () => {
    const r = hubAdoptPlan(demo("daria.l").ctx, "figma");
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain("Where: https://www.figma.com/design/AbC/Shop");
    expect(r.text).toMatch(/- returns-portal: "Returns portal for customers", at clarify; links: jira/);
    expect(r.text).toContain('named "<slug> — <title>" (order-notes — Order notes)');
    expect(r.text).toContain('"kind": "design-system"');
  });

  it("is for the role that keeps the source's proposal, and needs its server", () => {
    expect(hubAdoptPlan(demo("olena.k").ctx, "figma").text).toMatch(/Reading figma is for designer/);
    expect(hubAdoptPlan(demo("olena.k").ctx, "repos").text).toMatch(/for a team lead/);
    expect(hubAdoptPlan(demo("petro.v").ctx, "repos").isError).toBeUndefined();
    expect(hubAdoptPlan(demo("olena.k").ctx, "nope")).toMatchObject({ isError: true });
  });

  it("saves the proposal as data and a report, through a merge request", async () => {
    const { ctx, remote } = demo("daria.l");
    const items = [{ kind: "link", feature: "returns-portal", links: { figma: "https://www.figma.com/design/AbC/Shop?node-id=3-0" }, name: "Returns", why: "same name" }];
    const r = await hubAdoptSave(ctx, "figma", items, "# Figma\n\nOne page matched.\n");
    expect(r.isError).toBeUndefined();
    expect(onRemote(remote, branchOf(r.text), "docs/adopt/figma.md")).toBe("# Figma\n\nOne page matched.\n");
    expect(onRemote(remote, branchOf(r.text), "docs/adopt/figma.yaml")).toContain('"feature":"returns-portal"');
    expect((await hubAdoptSave(demo("olena.k").ctx, "figma", items, "x")).text).toMatch(/hub-guard would refuse/);
  });

  it("a feature found under way starts with its title and links", () => {
    const { ctx, root } = demo("olena.k");
    const proposal = { schema_version: 1 as const, source: "figma" as const, read_at: "2026-10-16T09:00:00Z", items: [{ kind: "feature" as const, slug: "gift-cards", title: "Gift cards", links: { figma: "https://www.figma.com/design/AbC/Shop?node-id=9-0" }, name: "Gift cards (WIP)" }] };
    for (const c of adoptChanges(memorySource({}), proposal, "r")) {
      mkdirSync(join(root, "docs/adopt"), { recursive: true });
      writeFileSync(join(root, c.path), c.next!);
    }
    const r = hubNew(ctx, "gift-cards", "");
    expect(r.text).toContain("It was already under way: its links come from what /hub:adopt read (figma)");
    const feature = parseFeature(readFileSync(join(root, "docs/features/gift-cards/hub/feature.yaml"), "utf8"), "f").value!;
    expect(feature).toMatchObject({ title: "Gift cards", owner: "olena.k", links: { figma: "https://www.figma.com/design/AbC/Shop?node-id=9-0" } });
  });
});

describe("/hub:copy", () => {
  /** The demo with this tracker, and TaskMe's server for the PM and engineers. */
  const tracked = (user: string, tracker: string, server = true) => {
    const d = demo(user);
    const config = join(d.root, ".hub/config.yaml");
    const taskme = '  taskme: { url: "https://mcp.taskme.pro/mcp", roles: [pm, dev] }\n';
    writeFileSync(config, readFileSync(config, "utf8").replace(/^tracker:.*$/m, `tracker: ${tracker}`).replace(/^mcp:\n/m, server ? `mcp:\n${taskme}` : "mcp:\n"));
    return d;
  };
  const both = "{ type: taskme, mirror_tasks: true, mirror_bugs: true }";
  const list = (root: string, url: string) => {
    const path = join(root, "docs/features/tasks-issues/hub/feature.yaml");
    writeFileSync(path, readFileSync(path, "utf8").replace(/^links:\n/m, `links:\n  taskme: ${url}\n`));
  };

  it("gives the feature's tasks and bugs with the keys TaskMe finds them by", () => {
    const { ctx, root } = tracked("nazar.t", both);
    list(root, "https://app.taskme.pro/list?id=l-7");
    const r = hubCopyPlan(ctx, "tasks-issues");
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain("list_id l-7");
    expect(r.text).toContain('"key":"tasks-issues/backend/T1"');
    expect(r.text).toContain('"key":"tasks-issues/bugs/BUG-0012"');
    expect(r.text).toContain("upsert_task");
    expect(r.text).toMatch(/never use create_task/);
  });

  it("asks which list when the feature has none, and says who can save it", () => {
    expect(hubCopyPlan(tracked("nazar.t", both).ctx, "tasks-issues").text).toMatch(/has no TaskMe list yet.*hub_link \(kind taskme\)/s);
    const dev = hubCopyPlan(tracked("petro.v", both).ctx, "tasks-issues").text;
    expect(dev).toMatch(/the PO or the PM saves/);
    expect(dev).not.toContain("hub_link");
  });

  it("finds a Jira copy by its label", () => {
    const r = hubCopyPlan(tracked("olena.k", "{ type: jira, url: https://jira.example.com, project_key: SHOP, mirror_bugs: true }").ctx, "tasks-issues");
    expect(r.text).toContain('project = "SHOP" AND labels = "sdlc-hub:<key>"');
    expect(r.text).not.toContain("tasks-issues/backend/T1");
  });

  it("refuses with the reason: no tracker, copying off, no server, another role", () => {
    expect(hubCopyPlan(tracked("nazar.t", "{ type: none }").ctx, "tasks-issues")).toMatchObject({ isError: true, text: expect.stringMatching(/has no issue tracker/) });
    expect(hubCopyPlan(tracked("nazar.t", "{ type: taskme }").ctx, "tasks-issues").text).toMatch(/Copying is off/);
    expect(hubCopyPlan(tracked("nazar.t", both, false).ctx, "tasks-issues").text).toMatch(/no taskme MCP server/);
    expect(hubCopyPlan(tracked("daria.l", both).ctx, "tasks-issues").text).toMatch(/is for/);
  });

  it("reads TaskMe for /hub:adopt through its own server", () => {
    expect(hubAdoptPlan(tracked("nazar.t", both).ctx, "taskme").text).toContain("TaskMe MCP server, read only");
  });
});
