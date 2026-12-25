import { describe, expect, it } from "vitest";
import type { Person, ProjectInfo, Save, Summary } from "../src/api.ts";
import { actionsFor } from "../src/home.tsx";

const project = { flow: { steps: [{ id: "screens" }, { id: "implement" }] }, teams: [], people: [], project: { provider: "gitlab" } } as unknown as ProjectInfo;
const olena = { user: "olena.k", name: "Olena K.", roles: ["po"], team: null, lead: false } as unknown as Person;
const feature = (earlier: Summary["earlier"]) =>
  ({ slug: "low-stock", current: "implement", status: "running", role: "dev", waitingOn: ["taras.m"], released: false, crossWaits: [], delegated: [], stepOwners: [], questions: [], rechecks: [], changesAsked: [], redCi: [], earlier }) as unknown as Summary;

describe("Home, when an earlier step came back while the feature went on", () => {
  it("asks for the sign-off again, on that step, though the current step is someone else's", () => {
    const f = feature([{ step: "screens", status: "signoff", waitingOn: ["olena.k"], reason: "Changed since sign-off", stale: true }]);
    expect(actionsFor(olena, project, [f])).toMatchObject([{ slug: "low-stock", step: "screens", kind: "step", tag: "Sign off again", bad: true, title: "Sign off screens again for low-stock", brief: "Sign off Screens again", why: "it changed after the sign-off" }]);
    expect(actionsFor({ ...olena, user: "x" }, project, [f])).toEqual([]);
    // Her sign-off on its way to main: nothing more waits for her.
    const sent = [{ state: "pending", meta: { kind: "signoff", slug: "low-stock", step: "screens", decision: "pass" } }] as unknown as Save[];
    expect(actionsFor(olena, project, [f], sent)).toEqual([]);
  });

  it("asks for a first sign-off as one, when the teams went on before the gate was signed", () => {
    const f = feature([{ step: "screens", status: "signoff", waitingOn: ["olena.k"], reason: null, stale: false }]);
    expect(actionsFor(olena, project, [f])).toMatchObject([{ step: "screens", tag: "Sign off", title: "Sign off screens for low-stock", brief: "Sign off Screens", why: "it was never signed" }]);
  });

  it("tells whoever reworks a step that was sent back", () => {
    const f = feature([{ step: "screens", status: "returned", waitingOn: ["olena.k"], reason: "The empty state is missing" }]);
    expect(actionsFor(olena, project, [f])).toMatchObject([{ step: "screens", tag: "Returned", bad: true, title: "screens came back to you", brief: "Rework Screens", why: "The empty state is missing", text: expect.stringContaining("The empty state is missing") }]);
  });
});

describe("Home, when a review asked for changes", () => {
  const petro = { user: "petro.v", name: "Petro V.", roles: ["dev"], team: "web", lead: true } as unknown as Person;
  const f = { ...feature([]), current: "review", waitingOn: ["petro.v"], changesAsked: ["web"] } as unknown as Summary;
  it("tells the lead of that team to fix and review again, and the other teams nothing", () => {
    expect(actionsFor(petro, project, [f])).toMatchObject([{ step: "review", tag: "Changes asked", bad: true, title: "The review of low-stock asked your team for changes" }]);
    expect(actionsFor({ ...petro, user: "taras.m", team: "backend" }, project, [f])).toEqual([]);
  });
});

describe("Home, when a team is ahead of the others", () => {
  const sofiia = { user: "sofiia.h", name: "Sofiia H.", roles: ["dev"], team: "ios", lead: true } as unknown as Person;
  const at = (changes?: boolean) => ({ ...feature([]), waitingOn: ["andrii.p"], ahead: [{ team: "ios", step: "review", from: "implement", owner: "sofiia.h", ...(changes ? { changes } : {}) }] }) as unknown as Summary;
  it("goes on with its own next step, or fixes what its review asked for", () => {
    expect(actionsFor(sofiia, project, [at()])[0]).toMatchObject({ tag: "Your step", step: "review", brief: expect.stringMatching(/^Go on with/) });
    expect(actionsFor(sofiia, project, [at(true)])[0]).toMatchObject({ tag: "Changes asked", step: "review", brief: "Fix what the review found" });
  });
});

describe("Home, when QA found a bug", () => {
  const petro = { user: "petro.v", name: "Petro V.", roles: ["dev"], team: "web", lead: true } as unknown as Person;
  const iryna = { user: "iryna.s", name: "Iryna S.", roles: ["qa"], team: null, lead: false } as unknown as Person;
  const at = (fixed: boolean) => ({ ...feature([]), current: "verify", role: "qa", waitingOn: fixed ? ["iryna.s"] : ["petro.v"], bugWork: [{ id: "BUG-0002", title: "Printed twice", team: "web", lead: "petro.v", fixed }] }) as unknown as Summary;
  it("is the lead's of the team that owns it, then QA's to retest", () => {
    expect(actionsFor(petro, project, [at(false)])).toMatchObject([{ kind: "bugs", bad: true, title: "Fix BUG-0002 in low-stock", text: "Printed twice", brief: "Fix BUG-0002", why: "Printed twice" }]);
    expect(actionsFor(iryna, project, [at(false)]).filter((a) => a.tag === "Retest")).toEqual([]);
    expect(actionsFor(iryna, project, [at(true)])).toContainEqual(expect.objectContaining({ tag: "Retest", title: "Retest BUG-0002 in low-stock", brief: "Retest BUG-0002" }));
    expect(actionsFor(petro, project, [at(true)])).toEqual([]);
  });
});

describe("Home, when a team's pipeline is red after the code is built", () => {
  const taras = { user: "taras.m", name: "Taras M.", roles: ["dev"], team: "backend", lead: true } as unknown as Person;
  const iryna = { user: "iryna.s", name: "Iryna S.", roles: ["qa"], team: null, lead: false } as unknown as Person;
  const f = { ...feature([]), current: "autotests", status: "blocked", role: "qa", waitingOn: ["taras.m"], redCi: [{ team: "backend", lead: "taras.m" }] } as unknown as Summary;
  it("is the lead's to fix, not QA's", () => {
    expect(actionsFor(taras, project, [f])).toMatchObject([{ kind: "red", tag: "Red pipeline", bad: true }]);
    expect(actionsFor(iryna, project, [f])).toEqual([]);
  });
});
