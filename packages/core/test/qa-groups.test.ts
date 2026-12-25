import { describe, expect, it } from "vitest";
import { base, fixtures } from "@sdlc-hub/fixtures";
import { caseAddChanges, caseEditChange, checkChange, detectFeature, loadProject, memorySource, platformsOf, readCases, settingsChange, settingsEdit, type CaseInput } from "../src/index.ts";

const at = "2026-12-25T10:00:00Z";
const one: CaseInput = { title: "Unread on the phone", ac: "AC-01", expect: "The bell shows one", run: "person" };

describe("test cases", () => {
  it("are numbered files that QA adds several at once, changes and removes", () => {
    const files: Record<string, string> = {};
    const add = caseAddChanges(memorySource(files), "alerts", [one, { ...one, title: "100 alerts", run: "autotest" }], "iryna.s", at);
    expect(add.map((c) => c.path)).toEqual(["docs/features/alerts/hub/cases/TC-0001.yaml", "docs/features/alerts/hub/cases/TC-0002.yaml"]);
    for (const c of add) files[c.path] = c.next!;
    expect(readCases(memorySource(files), "alerts").map((c) => [c.id, c.run])).toEqual([["TC-0001", "person"], ["TC-0002", "autotest"]]);
    expect(() => caseAddChanges(memorySource(files), "alerts", [one], "iryna.s", at)).toThrow(/already/);
    expect(() => caseAddChanges(memorySource(files), "alerts", [{ ...one, title: "x", expect: " " }], "iryna.s", at)).toThrow(/what must happen/);
    expect(caseEditChange(memorySource(files), "alerts", "TC-0001", null, "iryna.s", at)).toEqual({ path: add[0]!.path, base: add[0]!.next });
    const p = loadProject(memorySource(base())).value!;
    expect(checkChange("iryna.s", add[0]!, p).ok).toBe(true);
    expect(checkChange("petro.v", add[0]!, p).ok).toBe(false);
  });
});

describe("QA groups", () => {
  const config = base()[".hub/config.yaml"]!;
  const edited = (qa: object[]) => {
    const c = settingsChange(config, { qa } as never);
    return typeof c === "string" ? c : c.next!;
  };
  it("are written one on a line; a group cannot take a team's repository or check a team that is not there", () => {
    expect(edited([{ id: "qa-api", name: "API", checks: ["backend"], repo: "qa-api" }])).toMatch(/^qa:\n  - \{ id: qa-api, name: API, checks: \[ ?backend ?\], repo: \S+\/qa-api \}$/m);
    expect(edited([{ id: "qa-api", name: "API", checks: ["backend"], repo: "backend" }])).toMatch(/belongs to a team/);
    expect(edited([{ id: "qa-api", name: "API", checks: ["nope"] }])).toMatch(/not listed/);
    expect(edited([{ id: "web", name: "Web", checks: ["web"] }])).toMatch(/is a team/);
    expect(settingsEdit({ qa: [{ id: "qa", name: "QA", checks: [] }] })).toMatch(/Choose what QA checks/);
    // Removing the only team a group checks removes the group.
    const two = settingsChange(edited([{ id: "qa-api", name: "API", checks: ["ios"] }, { id: "qa-ui", name: "UI", checks: ["ios", "web"] }]), { removeTeam: "ios" });
    if (typeof two === "string") throw new Error(two);
    expect(loadProject(memorySource({ ...base(), ".hub/config.yaml": two.next! })).value!.config.qa).toEqual([{ id: "qa-ui", name: "UI", checks: ["web"] }]);
  });

  const demo = fixtures["demo"]!;
  const withApi = { ...demo.main, ".hub/config.yaml": demo.main[".hub/config.yaml"]!.replace("qa:\n", "qa:\n  - { id: qa-api, name: API, checks: [backend], repo: shop/qa-api }\n") };
  const p = loadProject(memorySource(withApi)).value!;
  const state = (result?: string) =>
    detectFeature(p, { specs: memorySource(withApi), hubState: memorySource({ ...demo.hubState, ...(result ? { "features/tasks-issues/tests/ci-qa-api-1.json": JSON.stringify({ source: "ci", team: "qa-api", result, at: "2026-10-05T09:00:00Z" }) } : {}) }), now: "2026-10-06T10:00:00Z" } as never, "tasks-issues");
  const auto = (s: ReturnType<typeof state>) => s.steps.find((x) => x.id === "autotests")!;
  it("a red run of the group's own repository stops the autotests; a missing one does not", () => {
    expect(auto(state()).status).toBe("done");
    expect(auto(state("passed")).status).toBe("done");
    expect(auto(state("failed"))).toMatchObject({ status: "blocked", reason: expect.stringMatching(/red in qa-api/), waitingOn: ["iryna.s"] });
  });
  it("its people have what waits for QA, and any QA may still sign", () => {
    const two = (people: string) => {
      const m: Record<string, string> = { ...withApi, ".hub/config.yaml": withApi[".hub/config.yaml"]!.replace("checks: [backend]", `checks: [backend], people: [${people}]`), ".hub/roles.yaml": `${demo.main[".hub/roles.yaml"]!.trimEnd()}\n  - { user: vira.q, name: Vira Q., role: qa }\n` };
      const s = detectFeature(loadProject(memorySource(m)).value!, { specs: memorySource(m), hubState: memorySource(demo.hubState!), now: "2026-10-06T10:00:00Z" } as never, "tasks-issues");
      return s.steps.find((x) => x.role === "qa" && x.waitingOn?.length)!;
    };
    expect(two("vira.q").waitingOn).toEqual(["vira.q"]);
    expect(two("gone").waitingOn).toEqual(expect.arrayContaining(["iryna.s", "vira.q"]));
  });
  it("a group that checks the backend gives it a column of its own", () => {
    expect(platformsOf(p.config, state())).toEqual(["web", "android", "ios", "backend"]);
    expect(platformsOf(loadProject(memorySource(demo.main)).value!.config, state())).toEqual(["web", "android", "ios"]);
  });
});
