import { describe, expect, it } from "vitest";
import { base } from "@sdlc-hub/fixtures";
import { estimateChange, featureDetailsChange, guard, parseFeature, validationChange, loadProject, memorySource, parseRelease, releaseChange, releaseView } from "../src/index.ts";

const slug = "tasks-issues";
const path = `docs/features/${slug}/hub/release.yaml`;
const project = loadProject(memorySource(base())).value!;
const ctx = { config: project.config, roles: project.roles, flow: project.flow, feature: () => undefined };
const at = "2026-10-08T10:00:00Z";
const apply = (main: Record<string, string>, user: string, edit: Parameters<typeof releaseChange>[3]) => {
  const c = releaseChange(memorySource(main), project.flow, slug, edit, user, at);
  expect(guard({ author: user, pushers: [], changes: [c] }, ctx).ok, `${user} ${JSON.stringify(edit)}`).toBe(true);
  return { ...main, [path]: c.next! };
};

describe("the release of a feature", () => {
  it("goes from staging to rollout, each role writing only its own fields, and 100% starts the watch period", () => {
    let main: Record<string, string> = { ...base() };
    expect(releaseView(memorySource(main), project.flow, slug).checklist.map((c) => c.done)).toEqual([false, false, false, false]);
    main = apply(main, "bohdan.r", { kind: "smoke", value: "passed" });
    main = apply(main, "maksym.d", { kind: "go", value: "go" });
    main = apply(main, "bohdan.r", { kind: "check", item: "The rollback plan is checked", done: true });
    main = apply(main, "bohdan.r", { kind: "add-item", item: "Store listing updated" });
    main = apply(main, "bohdan.r", { kind: "rollout", stage: 25 });
    main = apply(main, "bohdan.r", { kind: "rollout", stage: 100 });
    const r = parseRelease(main[path]!, path).value!;
    expect(r.staging).toEqual({ smoke: "passed", at });
    expect(r.go).toEqual({ value: "go", user: "maksym.d", at });
    expect(r.checklist!.map((c) => [c.item, c.done])).toEqual([
      ["Every team's production deploy is done", false],
      ["The rollback plan is checked", true],
      ["Monitoring and alerts are on for the feature", false],
      ["Release notes are published", false],
      ["Store listing updated", false],
    ]);
    expect(r.rollout).toEqual({ stage: 100, at });
    expect(r.watch).toEqual({ started: at, days: 7 });
  });
  it("saves several checklist items and versions in one change, for Ops only", () => {
    const main: Record<string, string> = { ...base() };
    const edit = { kind: "batch" as const, edits: [{ kind: "add-item" as const, item: "Tell support" }, { kind: "check" as const, item: "Tell support", done: true }, { kind: "check" as const, item: "The rollback plan is checked", done: true }, { kind: "version" as const, team: "web", value: "v2.30.0" }] };
    const r = parseRelease(apply(main, "bohdan.r", edit)[path]!, path).value!;
    expect(r.checklist!.filter((c) => c.done).map((c) => [c.item, c.user])).toEqual([["The rollback plan is checked", "bohdan.r"], ["Tell support", "bohdan.r"]]);
    expect(r.versions).toEqual({ web: "v2.30.0" });
    const c = releaseChange(memorySource(main), project.flow, slug, edit, "maksym.d", at);
    expect(guard({ author: "maksym.d", pushers: [], changes: [c] }, ctx).ok).toBe(false);
    expect(() => releaseChange(memorySource(main), project.flow, slug, { kind: "batch", edits: [] }, "bohdan.r", at)).toThrow(/at least one/);
    expect(() => releaseChange(memorySource(main), project.flow, slug, { kind: "batch", edits: [{ kind: "check", item: "No such", done: true }] }, "bohdan.r", at)).toThrow(/no item/);
  });
  it("records the version each team shipped, and clears one, as Ops", () => {
    let main: Record<string, string> = { ...base() };
    main = apply(main, "bohdan.r", { kind: "version", team: "backend", value: "v2.30.0" });
    main = apply(main, "bohdan.r", { kind: "version", team: "web", value: "admin build 870" });
    expect(parseRelease(main[path]!, path).value!.versions).toEqual({ backend: "v2.30.0", web: "admin build 870" });
    main = apply(main, "bohdan.r", { kind: "version", team: "web", value: "" });
    expect(parseRelease(main[path]!, path).value!.versions).toEqual({ backend: "v2.30.0" });
    expect(() => releaseChange(memorySource(main), project.flow, slug, { kind: "version", team: "Back End", value: "x" }, "bohdan.r", at)).toThrow(/team/);
    expect(() => releaseChange(memorySource(main), project.flow, slug, { kind: "version", team: "web", value: "a\nb" }, "bohdan.r", at)).toThrow(/one line/);
  });
  it("lets the PM change a feature's title and links in feature.yaml, keeping the rest", () => {
    const main = { ...base(), [`docs/features/${slug}/hub/feature.yaml`]: "# the PM's file\ntitle: Tasks\nowner: olena.k\nlinks: { jira: https://jira.example.com/SHOP-1 }\n" };
    const c = featureDetailsChange(memorySource(main), slug, { title: "Tasks and issues", links: { figma: "https://figma.com/f/1", jira: "" } });
    expect(c.next).toBe("# the PM's file\ntitle: Tasks and issues\nowner: olena.k\nlinks: { figma: https://figma.com/f/1 }\n");
    expect(guard({ author: "maksym.d", pushers: [], changes: [c] }, ctx).ok).toBe(true);
    expect(guard({ author: "daria.l", pushers: [], changes: [c] }, ctx).ok).toBe(false);
    expect(() => featureDetailsChange(memorySource(main), slug, { title: " " })).toThrow(/title/);
    expect(() => featureDetailsChange(memorySource(main), slug, { links: { jira: "jira" } })).toThrow(/https/);
    expect(() => featureDetailsChange(memorySource(main), slug, { title: "Tasks" })).toThrow(/Nothing to change/);
  });
  it("makes a Jira key a link on the project's Jira, and keeps a link to another Jira out", () => {
    const main = { ...base(), [`docs/features/${slug}/hub/feature.yaml`]: "title: Tasks\nowner: olena.k\n" };
    const jira = { url: "https://jira.example.com" };
    expect(featureDetailsChange(memorySource(main), slug, { links: { jira: "SHOP-412" } }, jira).next).toContain("jira: https://jira.example.com/browse/SHOP-412");
    expect(() => featureDetailsChange(memorySource(main), slug, { links: { jira: "https://other.atlassian.net/browse/X-1" } }, jira)).toThrow(/not on this project's Jira \(jira\.example\.com\)/);
    expect(() => featureDetailsChange(memorySource(main), slug, { links: { jira: "SHOP-412" } })).toThrow(/Jira is not set up/);
  });
  it("names the teams and their leads, and whether the feature has a user interface, at the epic step", () => {
    const main = { ...base(), [`docs/features/${slug}/hub/feature.yaml`]: "title: Tasks\nowner: olena.k\n" };
    const known = { teams: ["backend", "web"], people: [{ user: "taras.m", roles: ["dev"], team: "backend" }, { user: "petro.v", roles: ["dev"], team: "web" }, { user: "olena.k", roles: ["po"], team: null }] };
    const next = featureDetailsChange(memorySource(main), slug, { teams: { backend: { lead: "taras.m" }, web: { lead: "petro.v" } }, ui: true }, undefined, known).next!;
    expect(parseFeature(next, "f").value).toEqual({ title: "Tasks", owner: "olena.k", teams: { backend: { lead: "taras.m" }, web: { lead: "petro.v" } }, ui: true });
    expect(() => featureDetailsChange(memorySource(main), slug, { teams: { ios: { lead: "taras.m" } } }, undefined, known)).toThrow(/There is no team ios in config\.yaml/);
    expect(() => featureDetailsChange(memorySource(main), slug, { teams: { web: { lead: "taras.m" } } }, undefined, known)).toThrow(/taras\.m is not in the team web/);
    expect(() => featureDetailsChange(memorySource(main), slug, { teams: { web: { lead: "olena.k" } } }, undefined, known)).toThrow(/olena\.k is not in the team web/);
    // No teams at all: the key goes.
    const withTeams = { ...main, [`docs/features/${slug}/hub/feature.yaml`]: next };
    expect(parseFeature(featureDetailsChange(memorySource(withTeams), slug, { teams: {}, ui: false }, undefined, known).next!, "f").value).toEqual({ title: "Tasks", owner: "olena.k", ui: false });
  });
  it("leaves the go to the PM and the rest to Ops", () => {
    const go = releaseChange(memorySource(base()), project.flow, slug, { kind: "go", value: "no-go", reason: "Support is not briefed" }, "maksym.d", at);
    expect(guard({ author: "bohdan.r", pushers: [], changes: [go] }, ctx).ok).toBe(false);
    const smoke = releaseChange(memorySource(base()), project.flow, slug, { kind: "smoke", value: "failed" }, "bohdan.r", at);
    expect(guard({ author: "maksym.d", pushers: [], changes: [smoke] }, ctx).ok).toBe(false);
  });
  it("refuses what makes no sense", () => {
    const m = memorySource(base());
    expect(() => releaseChange(m, project.flow, slug, { kind: "rollout", stage: 120 }, "bohdan.r", at)).toThrow(/0 to 100/);
    expect(() => releaseChange(m, project.flow, slug, { kind: "check", item: "Nope", done: true }, "bohdan.r", at)).toThrow(/no item/);
    expect(() => releaseChange(m, project.flow, slug, { kind: "add-item", item: "Every team's production deploy is done" }, "bohdan.r", at)).toThrow(/already/);
  });
});

describe("the PM's token estimate of a feature", () => {
  const feature = `docs/features/${slug}/hub/feature.yaml`;
  const main = { ...base(), [feature]: "title: Tasks\nowner: olena.k\nestimate:\n  days: 12\n" };
  it("sets estimate.tokens_m, keeping the rest of feature.yaml", () => {
    const c = estimateChange(memorySource(main), slug, [40, 60]);
    expect(c.next).toBe("title: Tasks\nowner: olena.k\nestimate:\n  days: 12\n  tokens_m: [ 40, 60 ]\n");
    expect(guard({ author: "maksym.d", pushers: [], changes: [c] }, ctx).ok).toBe(true);
    expect(guard({ author: "iryna.s", pushers: [], changes: [c] }, ctx).ok).toBe(false);
  });
  it("refuses a range that makes no sense", () => {
    expect(() => estimateChange(memorySource(main), slug, [60, 40])).toThrow(/low.*high/);
    expect(() => estimateChange(memorySource(main), slug, [-1, 4])).toThrow(/low.*high/);
  });
});

describe("a validation report", () => {
  it("is a new file under hub/validation/, named by its time, that the PO and the feature's leads may write", () => {
    const c = validationChange("tasks-issues", "## spec.md\nConsistent.\n", "2026-10-09T12:30:05Z");
    expect(c).toEqual({ path: "docs/features/tasks-issues/hub/validation/20261009-123005.md", next: "# Validation of tasks-issues, 2026-10-09T12:30:05Z\n\n## spec.md\nConsistent.\n" });
    expect(guard({ author: "olena.k", pushers: [], changes: [c] }, ctx).ok).toBe(true);
    expect(guard({ author: "iryna.s", pushers: [], changes: [c] }, ctx).ok).toBe(false);
    expect(() => validationChange("tasks-issues", "  ", "2026-10-09T12:30:05Z")).toThrow(/empty/);
  });
});
