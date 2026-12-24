import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { adoptChanges, loadProject, memorySource } from "@sdlc-hub/core";
import { fixtures } from "@sdlc-hub/fixtures";
import { startServer, type ReadinessHandler, type RunningServer } from "../src/index.ts";

let s: RunningServer;
let cookie = "";
const asked: string[] = [];
const handler: ReadinessHandler = {
  async get(user, assistant, fresh) {
    asked.push(`get ${user} ${assistant ?? "-"} ${fresh}`);
    return { assistant: assistant ?? "claude", checks: [{ id: "mcp:figma", ok: false }] };
  },
  async fix(user, id) {
    asked.push(`fix ${user} ${id}`);
    return id === "mcp:figma" ? { ok: true, text: "Added Figma" } : { ok: false, text: `There is no check ${id}` };
  },
};

beforeAll(async () => {
  const f = fixtures["demo"]!;
  // A Figma proposal of /hub:adopt: one link to take, one the feature already has, a new feature.
  const proposal = adoptChanges(memorySource({}), {
    schema_version: 1,
    source: "figma",
    read_at: "2026-10-16T09:00:00Z",
    items: [
      { kind: "link", feature: "returns-portal", links: { figma: "https://www.figma.com/design/A/S?node-id=1-0" }, name: "Returns" },
      { kind: "feature", slug: "gift-cards", title: "Gift cards", name: "Gift cards (WIP)" },
    ],
  }, "# Figma\n");
  const config = f.main[".hub/config.yaml"]!.replace(/^links:.*\n/m, "").replace(/^mcp:\n(?:  .*\n)*/m, "") + 'mcp:\n  figma: { url: "https://mcp.figma.com/mcp", roles: [designer] }\n';
  const specs = memorySource({ ...f.main, ".hub/config.yaml": config, ...Object.fromEntries(proposal.map((c) => [c.path, c.next!])) });
  const open = () => ({ root: "/demo", view: { specs, hubState: null, teamClone: () => null, now: f.now }, project: loadProject(specs).value!, issues: [] });
  s = await startServer({ open, user: "iryna.s", demo: true, port: 0, readiness: handler });
  const r = await fetch(`http://127.0.0.1:${s.port}/`);
  cookie = (r.headers.get("set-cookie") ?? "").split(";")[0]!;
});
afterAll(() => s.close());

const url = (p: string) => `http://127.0.0.1:${s.port}${p}`;

describe("the MCP servers and what /hub:adopt read, for the site", () => {
  it("names the project's servers and the ones the hub knows for this host", async () => {
    const p = (await (await fetch(url("/api/project"), { headers: { cookie } })).json()) as { mcp: unknown; mcpPresets: { id: string }[]; engine: { requires: Record<string, unknown> } };
    expect(p.mcp).toEqual({ figma: { url: "https://mcp.figma.com/mcp", roles: ["designer"] } });
    expect(p.mcpPresets.map((x: { id: string }) => x.id)).toEqual(["figma", "atlassian", "taskme", "gitlab", "playwright"]);
    expect(p.engine.requires.claude).toEqual({ check: "plugin:sdd@sdd", install: ["claude", "plugin", "install", "sdd@sdd", "--scope", "local"] });
  });

  it("lists each proposal's items with where they stand on main and whose they are", async () => {
    const r = (await (await fetch(url("/api/adopt"), { headers: { cookie } })).json()) as { sources: unknown };
    expect(r.sources).toEqual([
      {
        source: "figma",
        readAt: "2026-10-16T09:00:00Z",
        report: "# Figma\n",
        items: [
          expect.objectContaining({ kind: "link", state: "todo", roles: ["designer", "po", "pm"] }),
          expect.objectContaining({ kind: "feature", state: "todo", roles: ["po"] }),
        ],
      },
    ]);
  });
});

describe("the person's assistant and its tools, for the site", () => {
  it("reads the readiness of the person viewed, fresh when asked", async () => {
    const r = await fetch(url("/api/readiness?as=daria.l&assistant=cursor&fresh=1"), { headers: { cookie } });
    expect(await r.json()).toEqual({ readiness: { assistant: "cursor", checks: [{ id: "mcp:figma", ok: false }] } });
    expect(asked).toContain("get daria.l cursor true");
  });

  it("runs one check's fix, with the session cookie and JSON only", async () => {
    const post = (body: unknown, headers: Record<string, string> = { cookie, "content-type": "application/json" }) => fetch(url("/api/readiness/fix"), { method: "POST", headers, body: JSON.stringify(body) });
    expect((await post({ id: "mcp:figma" }, { "content-type": "application/json" })).status).toBe(401);
    expect((await post({ id: "mcp:figma" }, { cookie, "content-type": "text/plain" })).status).toBe(415);
    expect((await post({})).status).toBe(400);
    const ok = await post({ id: "mcp:figma" });
    expect([ok.status, await ok.json()]).toEqual([200, { ok: true, text: "Added Figma" }]);
    const no = await post({ id: "rm" });
    expect(no.status).toBe(409);
    expect(asked).toContain("fix iryna.s mcp:figma");
  });
});
