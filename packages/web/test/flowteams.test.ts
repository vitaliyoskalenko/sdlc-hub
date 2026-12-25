import { describe, expect, it } from "vitest";
import { rows, teamsAt, teamsOf } from "../src/flowteams.ts";

const order = ["tasks", "implement", "review", "ship"];
const step = (id: string) => ({ id, role: "dev", in: "teams" as const });
const people = [
  { user: "taras.m", name: "Taras M.", roles: ["dev"], team: "backend", lead: true },
  { user: "petro.v", name: "Petro V.", roles: ["dev"], team: "web", lead: true },
] as never[];
const state = (over: object) =>
  ({
    steps: [{ id: "implement", role: "dev", status: "running" }, { id: "review", role: "dev", status: "todo" }],
    teams: [
      { id: "backend", snapshot: { tracker: [{ id: "T1", status: "done" }, { id: "T2", status: "in_progress" }] } },
      { id: "web", snapshot: { tracker: [{ id: "T1", status: "done" }] } },
    ],
    contractTeam: "backend",
    waits: [],
    rechecks: [],
    current: "implement",
    ...over,
  }) as never;
const seen = (s: unknown, id: string) => teamsAt(step(id), order, s as never, people).map((t) => [t.team, t.status, t.note]);

describe("where each team is in a step they all do", () => {
  it("counts each team's own tasks while they build", () => {
    expect(seen(state({}), "implement")).toEqual([["backend", "running", "1 of 2 tasks"], ["web", "running", "1 of 1 tasks"]]);
  });
  it("says which task waits for which other team", () => {
    expect(seen(state({ waits: [{ team: "web", task: "T3", on: "backend:T2", known: true, done: false }] }), "implement")[1]).toEqual(["web", "waits", "1 of 1 tasks, T3 waits for backend T2"]);
  });
  it("shows the team others wait for at work, not blocked, and the team that waits as waiting", () => {
    const waits = [{ team: "web", task: "T3", on: "backend:T2", known: true, done: false }];
    const steps = [{ id: "implement", role: "dev", status: "blocked", reason: "web waits for backend:T2" }];
    const teams = (backend: string, web: string) => [
      { id: "backend", snapshot: { tracker: [{ id: "T2", status: backend }] } },
      { id: "web", snapshot: { tracker: [{ id: "T1", status: web }, { id: "T3", status: "todo" }] } },
    ];
    expect(seen(state({ waits, steps, teams: teams("in_progress", "done") }), "implement").map((x) => x[1])).toEqual(["running", "waits"]);
    expect(seen(state({ waits, steps, teams: teams("todo", "done") }), "implement").map((x) => x[1])).toEqual(["ready", "waits"]);
    // Web still has T1 to build, so it does not wait yet; its line says what will.
    expect(seen(state({ waits, steps: [{ ...steps[0], status: "running" }], teams: teams("todo", "in_progress") }), "implement")[1]).toEqual(["web", "running", "0 of 2 tasks, T3 waits for backend T2"]);
  });
  it("does not show a team at the step the others went on to", () => {
    const s = state({ steps: [{ id: "implement", role: "dev", status: "running", teamsDone: ["backend"] }, { id: "review", role: "dev", status: "running", teamsDone: ["backend"] }, { id: "ship", role: "dev", status: "running" }] });
    expect(seen(s, "ship").map((x) => x[1])).toEqual(["running", "todo"]);
  });
  it("says a team may start a step that so far only another team works on", () => {
    const steps = [{ id: "implement", role: "dev", status: "running", teamsDone: ["web"] }, { id: "ship", role: "dev", status: "running", by: "taras.m" }];
    const s = state({ steps, ahead: [{ team: "web", step: "ship", from: "implement" }] });
    expect(teamsAt(step("ship"), order, s, people).find((t) => t.team === "web")!.status).toBe("ready");
  });
  it("counts the tasks for the square of a team that builds, not of one that is done", () => {
    expect(teamsAt(step("implement"), order, state({}), people).map((t) => t.count)).toEqual(["1/2", "1/1"]);
    expect(teamsAt(step("review"), order, state({}), people).map((t) => t.count)).toEqual([undefined, undefined]);
  });
  it("shows a team that finished early as done, and at its next step", () => {
    const s = state({ steps: [{ id: "implement", role: "dev", status: "running", teamsDone: ["backend"] }, { id: "review", role: "dev", status: "todo" }], ahead: [{ team: "backend", step: "review", from: "implement" }] });
    expect(seen(s, "implement").map((x) => x[1])).toEqual(["done", "running"]);
    expect(seen(s, "review").map((x) => x[1])).toEqual(["ready", "todo"]);
    expect(seen(s, "ship").map((x) => x[1])).toEqual(["todo", "todo"]);
  });
  it("tells the team whose review asked for changes, and the leads who still sign", () => {
    expect(seen(state({ steps: [{ id: "review", role: "dev", status: "running", changesAsked: [{ team: "web", file: "x" }] }] }), "review").map((x) => x[1])).toEqual(["running", "returned"]);
    expect(seen(state({ steps: [{ id: "review", role: "dev", status: "signoff", waitingOn: ["petro.v"] }] }), "review").map((x) => x[1])).toEqual(["done", "signoff"]);
  });
  it("draws the contract's steps for the contract team, and QA's for no team", () => {
    expect(teamsOf({ role: "dev", in: "contract" }, state({}))).toEqual(["backend"]);
    expect(teamsOf({ role: "qa", in: "specs" }, state({}))).toEqual([]);
  });
});

describe("the rows of the diagram", () => {
  it("gives Engineering a row for each team, and one row when there is one team", () => {
    expect(rows(["po", "dev", "qa"], ["backend", "web"]).map((r) => r.team ?? r.lane)).toEqual(["po", "backend", "web", "qa"]);
    expect(rows(["po", "dev", "qa"], ["backend"]).map((r) => r.lane)).toEqual(["po", "dev", "qa"]);
  });
});
