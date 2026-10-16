import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadProject, memorySource } from "@sdlc-hub/core";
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
  const specs = memorySource(f.main);
  const open = () => ({ root: "/demo", view: { specs, hubState: null, teamClone: () => null, now: f.now }, project: loadProject(specs).value!, issues: [] });
  s = await startServer({ open, user: "iryna.s", demo: true, port: 0, readiness: handler });
  const r = await fetch(`http://127.0.0.1:${s.port}/`);
  cookie = (r.headers.get("set-cookie") ?? "").split(";")[0]!;
});
afterAll(() => s.close());

const url = (p: string) => `http://127.0.0.1:${s.port}${p}`;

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
