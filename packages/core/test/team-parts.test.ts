import { describe, expect, it } from "vitest";
import { fixtures } from "@sdlc-hub/fixtures";
import { buildTeamSnapshot, detectFeature, loadProject, memorySource, nextFor } from "../src/index.ts";

// tasks runs in every team's repository. Backend has pushed its split; the web and iOS teams have not.
const slug = "bulk-order-export";
const f = fixtures["demo"]!;
const signoffs = f.main[`docs/features/${slug}/hub/signoffs.yaml`]!;
// Before the test plan too, which comes later in the flow.
const main = { ...Object.fromEntries(Object.entries(f.main).filter(([p]) => p !== `docs/features/${slug}/test-plan.md`)), [`docs/features/${slug}/hub/signoffs.yaml`]: signoffs.slice(0, signoffs.indexOf("- step: tasks")) };
const snapshot = (team: string, withTasks: boolean) => {
  const s = JSON.parse(f.hubState![`features/${slug}/teams/${team}.json`]!);
  return JSON.stringify({ ...s, files: withTasks ? s.files : [], tasks: withTasks ? s.tasks : [], tracker: withTasks ? s.tracker.map((r: object) => ({ ...r, status: "todo" })) : [] });
};
const at = (...finished: string[]) => {
  const hubState = {
    [`features/${slug}/teams/backend.json`]: snapshot("backend", finished.includes("backend")),
    [`features/${slug}/teams/web.json`]: snapshot("web", finished.includes("web")),
    [`features/${slug}/teams/ios.json`]: snapshot("ios", finished.includes("ios")),
    [`features/${slug}/teams/android.json`]: snapshot("ios", finished.includes("android")).replace('"team":"ios"', '"team":"android"'),
    [`features/${slug}/events.jsonl`]: '{"step":"tasks","event":"started","role":"dev","assistant":"claude","at":"2026-10-06T10:00:00Z"}\n',
  };
  const specs = memorySource(main);
  const project = loadProject(specs).value!;
  const state = detectFeature(project, { specs, hubState: memorySource(hubState, { [`features/${slug}/events.jsonl#L1`]: "taras.m" }), teamClone: () => null, now: f.now }, slug);
  return { project, state, tasks: state.steps.find((s) => s.id === "tasks")! };
};

describe("a lead with unpushed work of their own", () => {
  it("still sees the tasks another developer finished and the team published", () => {
    const published = JSON.parse(snapshot("backend", true));
    const rows = (t1: string, t2: string) => `# Tracker\n\n| # | Task | Owner | Blocked by | Status |\n|---|---|---|---|---|\n| T1 | a | oleh.b | — | ${t1} |\n| T2 | b | taras.m | — | ${t2} |\n`;
    published.tracker = [{ id: "T1", status: "done", blocked_by: [], owner: "oleh.b" }, { id: "T2", status: "todo", blocked_by: [], owner: "taras.m" }];
    const clone = memorySource({ [`docs/features/${slug}/tasks.json`]: "[]", [`docs/features/${slug}/tasks/tracker.md`]: rows("todo", "done") });
    const specs = memorySource(f.main);
    const s = detectFeature(loadProject(specs).value!, { specs, hubState: memorySource({ [`features/${slug}/teams/backend.json`]: JSON.stringify(published) }), teamClone: (id) => (id === "backend" ? clone : null), teamCloneAhead: () => true, now: f.now }, slug);
    const tracker = s.teams.find((t) => t.id === "backend")!.snapshot!.tracker!;
    expect(Object.fromEntries(tracker.map((r) => [r.id, r.status]))).toEqual({ T1: "done", T2: "done" });
  });
});

describe("the owner of a team's open item", () => {
  const owner = (text: string) => {
    const web = { ...JSON.parse(snapshot("web", true)), open_items: [{ text: "Who owns the host page", severity: "Open question", mitigation: "Due: before sprint", owner: text, before: "sprint", file: "sad.md" }] };
    const specs = memorySource(main);
    const project = loadProject(specs).value!;
    return detectFeature(project, { specs, hubState: memorySource({ [`features/${slug}/teams/web.json`]: JSON.stringify(web) }), teamClone: () => null, now: f.now }, slug).questions.find((q) => q.from === "web")?.user;
  };
  it("is the person it names, first or in brackets, and no one when it names two or none", () => {
    expect(owner("petro.v")).toBe("petro.v");
    expect(owner("olena.k (PO)")).toBe("olena.k");
    expect(owner("Web lead (petro.v)")).toBe("petro.v");
    expect(owner("Security Lead (role source), Web lead (petro.v) (navigation)")).toBe("petro.v");
    expect(owner("Web lead (petro.v) or Backend lead (taras.m)")).toBeUndefined();
    expect(owner("Security Lead")).toBeUndefined();
  });
});

describe("a step that every team does in its own repository", () => {
  it("waits on the teams that have not finished, and says who has", () => {
    const { tasks } = at("backend", "android");
    expect(tasks).toMatchObject({ status: "running", waitingOn: ["petro.v", "sofiia.h"], teamsDone: ["backend", "android"] });
    expect(tasks.by).toBeUndefined(); // Taras started it, and his part is done
    expect(tasks.reason).toBe("Finished in Backend and Android; not yet in Web and iOS");
  });

  it("hands nothing more to a team whose part is finished, and the stage to the others", () => {
    const { project, state } = at("backend", "android");
    expect(nextFor(project, state, "taras.m")).toMatchObject({ kind: "not-yours", step: "tasks", yourPartDone: true, waitingOn: ["petro.v", "sofiia.h"] });
    expect(nextFor(project, state, "petro.v")).toMatchObject({ kind: "run", step: "tasks" });
  });

  it("knows a result that is pushed and waits for the team's pipeline from one that is only in the clone", () => {
    const { project, state } = at("backend", "android", "ios");
    expect(state.steps.find((s) => s.id === "tasks")!.pushed).toBeUndefined();
    const dir = `docs/features/${slug}`;
    const clone = memorySource({ [`${dir}/tasks.json`]: "[]", [`${dir}/tasks/tracker.md`]: "# Tracker\n" });
    const view = (pushed: boolean) => ({ specs: memorySource(main), hubState: null, teamClone: () => clone, teamClonePushed: () => pushed, now: f.now });
    const tasks = (pushed: boolean) => detectFeature(project, view(pushed), slug).steps.find((s) => s.id === "tasks")!;
    expect(tasks(true)).toMatchObject({ source: "local-clone", pushed: true });
    expect(tasks(false).pushed).toBeUndefined();
  });

  it("asks every lead to sign once all have finished", () => {
    const { tasks } = at("backend", "android", "web", "ios");
    expect(tasks).toMatchObject({ status: "signoff" });
    expect(tasks.teamsDone).toBeUndefined();
  });
});

describe("a team that finished before the others", () => {
  type Part = { status: "todo" | "in_progress" | "done"; review?: "PASS" | "CHANGES REQUESTED"; mr?: boolean };
  const states = (parts: Record<string, Part>) => {
    const hubState = Object.fromEntries(
      Object.entries(parts).map(([team, p]) => {
        const s = JSON.parse(f.hubState![`features/${slug}/teams/backend.json`]!);
        return [`features/${slug}/teams/${team}.json`, JSON.stringify({ ...s, team, tracker: [{ id: "T1", status: p.status, blocked_by: [] }], mr: p.mr ? { iid: 3, state: "opened" } : null, review: p.review ? { file: "_review/review-2026-10-08.md", verdict: p.review } : null })];
      }),
    );
    const specs = memorySource({ ...f.main });
    const project = loadProject(specs).value!;
    return { project, state: detectFeature(project, { specs, hubState: memorySource(hubState), teamClone: () => null, now: f.now }, slug) };
  };
  const working: Part = { status: "in_progress" };
  it("goes on with its review, then ships, while the feature stays where the others are", () => {
    const built = states({ backend: { status: "done" }, web: working, ios: working, android: working });
    expect(built.state.current).toBe("implement");
    expect(built.state.ahead).toEqual([{ team: "backend", step: "review", from: "implement", owner: "taras.m" }]);
    expect(nextFor(built.project, built.state, "taras.m")).toMatchObject({ kind: "run", step: "review", ahead: "implement", thenSignoff: false });
    expect(nextFor(built.project, built.state, "petro.v")).toMatchObject({ kind: "run", step: "implement" });
    expect(nextFor(built.project, built.state, "petro.v", "review")).toMatchObject({ kind: "waiting" });
    const reviewed = states({ backend: { status: "done", review: "PASS" }, web: working, ios: working, android: working });
    expect(reviewed.state.current).toBe("implement");
    expect(nextFor(reviewed.project, reviewed.state, "taras.m")).toMatchObject({ kind: "run", step: "ship", ahead: "implement" });
    const shipped = states({ backend: { status: "done", review: "PASS", mr: true }, web: working, ios: working, android: working });
    expect(shipped.state).toMatchObject({ current: "implement", ahead: [] });
    expect(nextFor(shipped.project, shipped.state, "taras.m")).toMatchObject({ kind: "not-yours", yourPartDone: true });
  });
  it("fixes what its review asked for, still ahead of the others", () => {
    const { project, state } = states({ backend: { status: "done", review: "CHANGES REQUESTED" }, web: working, ios: working, android: working });
    expect(state.current).toBe("implement");
    expect(nextFor(project, state, "taras.m")).toMatchObject({ kind: "run", step: "review", changes: "_review/review-2026-10-08.md" });
  });
  it("does not send the feature back when a team that was reviewed opens tasks for its fixes", () => {
    const { state } = states({ backend: { status: "done", review: "PASS" }, web: { status: "in_progress", review: "CHANGES REQUESTED" }, ios: { status: "done", review: "PASS" }, android: { status: "done", review: "PASS" } });
    expect(state.current).toBe("review");
  });
  it("goes past the others with its merge request, and the feature stays at the review that asked for changes", () => {
    const shipped: Part = { status: "done", review: "PASS", mr: true };
    for (const status of ["in_progress", "done"] as const) {
      const { project, state } = states({ backend: shipped, web: { status, review: "CHANGES REQUESTED" }, ios: shipped, android: shipped });
      expect(state.current).toBe("review");
      expect(nextFor(project, state, "petro.v")).toMatchObject({ kind: "run", step: "review", changes: "_review/review-2026-10-08.md" });
      expect(nextFor(project, state, "taras.m")).toMatchObject({ kind: "not-yours", yourPartDone: true });
    }
  });
  it("is not ahead once everyone is done", () => {
    const done: Part = { status: "done" };
    expect(states({ backend: done, web: done, ios: done, android: done }).state.ahead).toEqual([]);
  });
});

describe("the shared files a team builds from", () => {
  const F = `docs/features/${slug}`;
  const behind = (shared: Record<string, string> | undefined, status = "in_progress") => {
    const s = JSON.parse(f.hubState![`features/${slug}/teams/backend.json`]!);
    const snap = (team: string, extra: object) => [`features/${slug}/teams/${team}.json`, JSON.stringify({ ...s, team, tracker: [{ id: "T1", status, blocked_by: [] }], mr: null, review: null, ...extra })];
    const specs = memorySource({ ...f.main });
    const project = loadProject(specs).value!;
    return detectFeature(project, { specs, hubState: memorySource(Object.fromEntries([snap("web", shared ? { shared } : {}), snap("backend", {})])), teamClone: () => null, now: f.now }, slug);
  };
  const now = () => buildTeamSnapshot({ team: "web", slug, source: memorySource(f.main), commit: null, now: "2026-10-08T10:00:00Z" }).value!.shared!;
  it("are behind when the team's published branch has an older copy or none, and the lead is named", () => {
    const { ["screens.md"]: _none, ...rest } = now();
    expect(behind({ ...rest, "spec.md": "sha256:old" }).sharedBehind).toEqual([{ team: "web", files: ["screens.md", "spec.md"], lead: "petro.v" }]);
    expect(f.main[`${F}/spec.md`]).toBeDefined();
  });
  it("are not behind with the same copies, and nothing is said of a snapshot without the hashes", () => {
    expect(behind(now()).sharedBehind).toEqual([]);
    expect(behind(undefined).sharedBehind).toEqual([]);
  });
});

describe("a review that asked for changes", () => {
  const review = (verdicts: Record<string, "PASS" | "CHANGES REQUESTED" | undefined>) => {
    const tracker = [{ id: "T1", status: "done", blocked_by: [], owner: "x" }];
    const hubState = Object.fromEntries(
      Object.entries(verdicts).map(([team, verdict]) => {
        const s = JSON.parse(f.hubState![`features/${slug}/teams/backend.json`]!);
        return [`features/${slug}/teams/${team}.json`, JSON.stringify({ ...s, team, tracker, mr: null, review: verdict ? { file: "_review/review-2026-10-08.md", verdict } : null })];
      }),
    );
    const specs = memorySource({ ...f.main });
    const project = loadProject(specs).value!;
    const state = detectFeature(project, { specs, hubState: memorySource(hubState), teamClone: () => null, now: f.now }, slug);
    return { project, state, step: state.steps.find((s) => s.id === "review")! };
  };
  it("waits on those teams to fix it, and hands them the fixes before the next review", () => {
    const { project, state, step } = review({ backend: "PASS", web: "CHANGES REQUESTED", ios: undefined, android: "PASS" });
    expect(step.changesAsked).toEqual([{ team: "web", file: "_review/review-2026-10-08.md" }]);
    expect(step.reason).toBe("The review asked for changes in Web: fix them, then review again; no review yet in iOS");
    expect(step.waitingOn).toEqual(["petro.v", "sofiia.h"]);
    expect(nextFor(project, state, "petro.v", "review")).toMatchObject({ kind: "run", changes: "_review/review-2026-10-08.md", stages: ["implement", "review"] });
    expect(nextFor(project, state, "sofiia.h", "review")).toMatchObject({ kind: "run", stages: ["review"] });
  });
  it("is over when every team's latest review passed", () => {
    const { step } = review({ backend: "PASS", web: "PASS", ios: "PASS", android: "PASS" });
    expect(step.changesAsked).toBeUndefined();
  });
});

describe("a finished step to recheck", () => {
  it("is run again by its owner when they name it, and stays done for the others", () => {
    const { project, state } = at("backend", "web", "ios", "android");
    const file = `docs/features/${slug}/screens.md`;
    const done = { ...state, steps: state.steps.map((s) => (s.id === "tasks" ? { ...s, status: "done" as const } : { ...s, status: s.status === "signoff" ? ("done" as const) : s.status })), rechecks: [{ step: "tasks", file: "web", team: "web", because: [{ file, ids: [], at: "2026-10-08T10:00:00Z" }] }] };
    expect(nextFor(project, done, "petro.v", "tasks")).toMatchObject({ kind: "run", step: "tasks", recheck: [file], running: false });
    expect(nextFor(project, done, "taras.m", "tasks")).toEqual({ kind: "done", step: "tasks" });
    expect(nextFor(project, { ...done, rechecks: [] }, "petro.v", "tasks")).toEqual({ kind: "done", step: "tasks" });
  });
});
