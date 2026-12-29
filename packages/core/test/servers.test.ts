import { describe, expect, it } from "vitest";
import { base } from "@sdlc-hub/fixtures";
import { buildChange, deployCheck, guard, holdChange, holdOf, loadProject, memorySource, readBuilds, settingsChange, settingsEdit, type Change } from "../src/index.ts";

const F = "docs/features";
const files: Record<string, string> = {
  ...base(),
  [`${F}/alerts/hub/feature.yaml`]: "title: Alerts\nowner: olena.k\nteams:\n  backend: { lead: taras.m }\n  web: { lead: petro.v }\n",
  [`${F}/export/hub/feature.yaml`]: "title: Export\nowner: olena.k\n",
};
files[".hub/config.yaml"] += 'servers:\n  - { id: dev-1, url: "https://dev-1.example", kind: dev, team: web, hold: true }\n  - { id: staging, url: "https://staging.example", kind: staging }\n';
const project = loadProject(memorySource(files)).value!;
const at = "2026-12-25T10:00:00Z";
const hold = (fs: Record<string, string>, edit: Parameters<typeof holdChange>[4], user: string, server = "dev-1") => holdChange(memorySource(fs), project.config, project.roles, server, edit, user, at);
const put = (fs: Record<string, string>, c: Change) => ({ ...fs, [c.path]: c.next! });
const judge = (fs: Record<string, string>, author: string, c: Change) => guard({ author, pushers: [author], changes: [c] }, { ...project, feature: (s) => fs[`${F}/${s}/hub/feature.yaml`], main: memorySource(fs) }).findings.map((f) => f.reason);
const held = put(files, hold(files, { feature: "alerts", tester: "iryna.s" }, "petro.v"));

describe("holding a test server", () => {
  it("one feature holds it; a second waits, and a deploy of another feature is refused", () => {
    expect(holdOf(memorySource(held), project.config, "dev-1")).toMatchObject({ feature: "alerts", by: "petro.v", tester: "iryna.s" });
    expect(() => hold(held, { feature: "export" }, "taras.m")).toThrow(/alerts holds dev-1; ask petro.v/);
    expect(() => hold(files, { feature: "alerts" }, "petro.v", "staging")).toThrow(/shared/);
    expect(deployCheck(memorySource(held), project.config, "dev-1", "alerts").ok).toBe(true);
    expect(deployCheck(memorySource(held), project.config, "dev-1", "export")).toMatchObject({ ok: false, text: expect.stringMatching(/under test for alerts/) });
    expect(deployCheck(memorySource(held), project.config, "dev-1", undefined).ok).toBe(false);
    expect(deployCheck(memorySource(files), project.config, "dev-1", "export").ok).toBe(true);
  });
  it("frees itself when QA signs the check, or the final check when Settings says so; an older sign-off does not count", () => {
    const signed = (step: string, when: string) => memorySource({ ...held, [`${F}/alerts/hub/signoffs.yaml`]: `- { step: ${step}, user: iryna.s, at: ${when} }\n` });
    expect(holdOf(signed("verify", "2026-12-26T10:00:00Z"), project.config, "dev-1")).toBeUndefined();
    expect(holdOf(signed("verify", "2026-12-24T10:00:00Z"), project.config, "dev-1")).toBeTruthy();
    const late = { ...project.config, hold_until: "qa-final" as const };
    expect(holdOf(signed("verify", "2026-12-26T10:00:00Z"), late, "dev-1")).toBeTruthy();
    expect(holdOf(signed("qa-final", "2026-12-26T10:00:00Z"), late, "dev-1")).toBeUndefined();
  });
  it("hub-guard lets the holder, the tester, the team's lead and the admin free it, and nobody take it over", () => {
    const free: Change = { path: "docs/servers/dev-1.yaml", base: held["docs/servers/dev-1.yaml"]! };
    for (const u of ["petro.v", "iryna.s", "nazar.t"]) expect(judge(held, u, free)).toEqual([]);
    expect(judge(held, "taras.m", free)[0]).toMatch(/held by alerts/);
    expect(judge(held, "taras.m", { ...free, next: free.base!.replace("alerts", "export").replace("petro.v", "taras.m") })[0]).toMatch(/alerts holds dev-1 already/);
    expect(judge(files, "taras.m", hold(files, { feature: "alerts" }, "petro.v"))[0]).toMatch(/must|names the merge request author/);
    expect(judge(files, "petro.v", hold(files, { feature: "alerts" }, "petro.v"))).toEqual([]);
  });
});

describe("the line for a held server", () => {
  const asked = put(held, hold(held, { feature: "export", wait: true }, "taras.m"));
  const view = memorySource(asked);
  it("gives it to the next when the holder frees it, or when QA signs", () => {
    expect(holdOf(view, project.config, "dev-1")).toMatchObject({ feature: "alerts", next: [{ feature: "export", by: "taras.m" }] });
    expect(() => hold(asked, { feature: "export", wait: true }, "taras.m")).toThrow(/waits for dev-1 already/);
    const freed = put(asked, hold(asked, "free", "petro.v"));
    expect(holdOf(memorySource(freed), project.config, "dev-1")).toMatchObject({ feature: "export", by: "taras.m" });
    const signed = memorySource({ ...asked, [`${F}/alerts/hub/signoffs.yaml`]: "- { step: verify, user: iryna.s, at: 2026-12-26T10:00:00Z }\n" });
    expect(holdOf(signed, project.config, "dev-1")).toMatchObject({ feature: "export" });
    expect(deployCheck(signed, project.config, "dev-1", "export").ok).toBe(true);
    expect(holdOf(memorySource(put(asked, hold(asked, { leave: "export" }, "taras.m"))), project.config, "dev-1")!.next).toBeUndefined();
  });
  it("hub-guard lets a person add and take back only their own place, and nobody jump the line", () => {
    const ask = hold(held, { feature: "export", wait: true }, "taras.m");
    expect(judge(held, "taras.m", ask)).toEqual([]);
    expect(judge(held, "iryna.s", ask)[0]).toMatch(/Only taras.m/);
    const leave = hold(asked, { leave: "export" }, "taras.m");
    expect(judge(asked, "taras.m", leave)).toEqual([]);
    expect(judge(asked, "iryna.s", leave)[0]).toMatch(/taras.m asked/);
    const free = hold(asked, "free", "petro.v");
    expect(judge(asked, "petro.v", free)).toEqual([]);
    expect(judge(asked, "taras.m", free)[0]).toMatch(/held by alerts/);
    expect(judge(asked, "petro.v", { path: free.path, base: free.base! })[0]).toMatch(/export is next/);
    expect(judge(files, "petro.v", { path: free.path, next: asked[free.path]! })[0]).toMatch(/Nobody waits/);
  });
});

describe("a test build", () => {
  it("is added at the end by a developer of its team, with a link only", () => {
    const c = buildChange(memorySource(files), project.config, "alerts", { team: "web", version: "2.14.0 (638)", url: "https://testflight.apple.com/join/x", fixes: ["BUG-0020"] }, "petro.v", at);
    const one = put(files, c);
    expect(judge(files, "petro.v", c)).toEqual([]);
    expect(judge(files, "taras.m", { ...c, next: c.next!.replace("petro.v", "taras.m") })[0]).toMatch(/developer of web or Ops/);
    const two = buildChange(memorySource(one), project.config, "alerts", { team: "web", version: "2.14.0 (639)", url: "https://x.example/b" }, "petro.v", at);
    expect(two.next!.startsWith(two.base!)).toBe(true);
    expect(readBuilds(memorySource(put(one, two)), "alerts").map((b) => b.version)).toEqual(["2.14.0 (638)", "2.14.0 (639)"]);
    expect(() => buildChange(memorySource(files), project.config, "alerts", { team: "web", version: "1", url: "http://x" }, "petro.v", at)).toThrow(/https/);
  });
});

describe("the list of servers on Settings", () => {
  it("is written one on a line, and refuses a password in the address and a held production", () => {
    const servers = [{ id: "dev-2", url: "https://dev-2.example", kind: "dev" as const, team: "web", hold: true }];
    expect(settingsEdit({ servers })).toEqual({ servers });
    const c = settingsChange(base()[".hub/config.yaml"]!, { servers, hold_until: "qa-final" });
    if (typeof c === "string") throw new Error(c);
    expect(c.next).toMatch(/^servers:\n  - \{ id: dev-2, url: https:\/\/dev-2.example, kind: dev, team: web, hold: true \}$/m);
    // A removed team leaves its servers to every team.
    const gone = settingsChange(files[".hub/config.yaml"]!, { removeTeam: "web" });
    expect(typeof gone === "string" ? gone : gone.next).toContain('- { id: dev-1, url: "https://dev-1.example", kind: dev, hold: true }');
    expect(settingsEdit({ servers: [{ ...servers[0], url: "https://me:pw@x" }] })).toMatch(/password/);
    expect(settingsChange(base()[".hub/config.yaml"]!, { servers: [{ ...servers[0]!, kind: "production" }] })).toMatch(/No feature holds production/);
  });
});

describe("QA's tests after a deploy to a server", () => {
  const config = base()[".hub/config.yaml"]! + `qa:
  - { id: qa-web, name: Web, checks: [ web ], repo: shop/qa-web }
  - { id: qa-api, name: API, checks: [ backend ] }
`;
  const server = { id: "dev-2", url: "https://dev-2.example", kind: "dev" as const, team: "web", hold: true, tests: ["qa-web"] };
  const change = (from: string, edit: Parameters<typeof settingsChange>[1]) => {
    const c = settingsChange(from, edit);
    if (typeof c === "string") throw new Error(c);
    return c.next!;
  };
  it("a server names the QA groups whose tests run after a deploy", () => {
    expect(settingsEdit({ servers: [server] })).toEqual({ servers: [server] });
    expect(change(config, { servers: [server] })).toMatch(/dev-2.example, kind: dev, team: web, hold: true, tests: \[ qa-web \] \}$/m);
    expect(settingsEdit({ servers: [{ ...server, tests: "qa-web" }] })).toMatch(/list/);
  });
  it("refuses a group that is not listed, one with no repository of its own, and production", () => {
    expect(settingsChange(config, { servers: [{ ...server, tests: ["qa-x"] }] })).toMatch(/qa-x, which is not a QA group/);
    expect(settingsChange(config, { servers: [{ ...server, tests: ["qa-api"] }] })).toMatch(/API has no repository of its own/);
    expect(settingsChange(config, { servers: [{ id: "live", url: "https://shop.example", kind: "production", tests: ["qa-web"] }] })).toMatch(/never run on production/);
  });
  it("a group that goes, or gives up its repository, leaves the servers", () => {
    const from = change(config, { servers: [server] });
    expect(change(from, { qa: [{ id: "qa-api", name: "API", checks: ["backend"] }] })).not.toMatch(/tests:/);
    expect(change(from, { qa: [{ id: "qa-web", name: "Web", checks: ["web"] }] })).not.toMatch(/tests:/);
    expect(change(from, { removeTeam: "web" })).not.toMatch(/tests:/);
  });
});
