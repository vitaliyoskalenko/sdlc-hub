import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseTeamSnapshot, parseTestRun } from "@sdlc-hub/core";
import { report, reportTests } from "../src/report.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x", GIT_CONFIG_GLOBAL: "/dev/null" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();

/** A bare product-specs with a hub-state branch, and a team repository with one feature. */
function repos() {
  const dir = mkdtempSync(join(tmpdir(), "hub-report-"));
  temp.push(dir);
  const specs = join(dir, "product-specs.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", specs]);
  const seed = join(dir, "seed");
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "hub-state");
  writeFileSync(join(seed, "README.md"), "# hub-state\n");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "start");
  git(seed, "push", "-q", specs, "hub-state");
  const team = join(dir, "web-admin");
  mkdirSync(join(team, "docs/features/bulk-order-export/tasks"), { recursive: true });
  git(team, "init", "-q", "-b", "main");
  writeFileSync(join(team, "docs/features/bulk-order-export/tasks.json"), JSON.stringify({ slug: "bulk-order-export", tasks: [{ id: "T1", title: "ui: export dialog", layer: "ui", deps: [], acs: ["AC-01"] }] }));
  writeFileSync(join(team, "docs/features/bulk-order-export/tasks/tracker.md"), "| # | Task | Layer | Owner | Estimate | Blocked by | Status |\n|---|---|---|---|---|---|---|\n| T1 | ui: export dialog | ui | p | S | backend:T2 | blocked |\n");
  git(team, "add", ".");
  git(team, "commit", "-q", "-m", "tasks");
  return { specs, team };
}

const read = (specs: string, path: string) => execFileSync("git", ["--git-dir", specs, "show", `hub-state:${path}`], { encoding: "utf8" });

describe("hub report", () => {
  it("publishes a valid snapshot of each feature to hub-state", () => {
    const { specs, team } = repos();
    const r = report({ team: "web", cwd: team, specsUrl: specs, push: true, env: { CI_COMMIT_REF_NAME: "feat/bulk-order-export", CI_COMMIT_SHA: "abc123", CI_OPEN_MERGE_REQUESTS: "shop/web-admin!12" }, now: "2026-10-08T10:00:00Z" });
    expect(r.slugs).toEqual(["bulk-order-export"]);
    const snap = parseTeamSnapshot(read(specs, "features/bulk-order-export/teams/web.json"), "web.json");
    expect(snap.issues).toEqual([]);
    expect(snap.value).toMatchObject({ team: "web", source_commit: "abc123", mr: { iid: 12, state: "opened" } });
    expect(snap.value?.tracker?.[0]?.blocked_by).toEqual(["backend:T2"]);
  });

  it("reports only the feature of a feat/<slug> branch", () => {
    const { specs, team } = repos();
    mkdirSync(join(team, "docs/features/other"), { recursive: true });
    writeFileSync(join(team, "docs/features/other/spec.md"), "# other\n");
    const r = report({ team: "web", cwd: team, specsUrl: specs, push: false, env: { CI_COMMIT_REF_NAME: "feat/bulk-order-export" }, now: "2026-10-08T10:00:00Z" });
    expect(r.slugs).toEqual(["bulk-order-export"]);
  });

  it("speaks on main only for the features that have no branch of their own, and never with a merge request", () => {
    const { specs, team } = repos();
    mkdirSync(join(team, "docs/features/other"), { recursive: true });
    writeFileSync(join(team, "docs/features/other/spec.md"), "# other\n");
    const r = report({ team: "web", cwd: team, specsUrl: specs, push: true, env: { CI_COMMIT_REF_NAME: "main", CI_DEFAULT_BRANCH: "main", CI_COMMIT_SHA: "abc123" }, now: "2026-10-08T10:00:00Z", branches: () => ["main", "feat/bulk-order-export"] });
    expect(r.slugs).toEqual(["other"]);
    expect(parseTeamSnapshot(read(specs, "features/other/teams/web.json"), "web.json").value?.mr).toBeNull();
  });

  it("says nothing from main when it cannot learn the branches: a wrong snapshot would replace the branch's", () => {
    const { specs, team } = repos();
    const r = report({ team: "web", cwd: team, specsUrl: specs, push: true, env: { CI_COMMIT_REF_NAME: "main", CI_DEFAULT_BRANCH: "main" }, now: "2026-10-08T10:00:00Z", branches: () => null });
    expect(r).toMatchObject({ slugs: [], pushed: false, why: "could not learn this repository's branches, so main reports no feature" });
  });

  it("keeps the feature's merge request as merged once main has it and the branch is gone", () => {
    const { specs, team } = repos();
    const opts = { team: "web", cwd: team, specsUrl: specs, push: true, now: "2026-10-08T10:00:00Z" };
    report({ ...opts, env: { CI_COMMIT_REF_NAME: "feat/bulk-order-export", CI_OPEN_MERGE_REQUESTS: "shop/web-admin!6" } });
    report({ ...opts, env: { CI_COMMIT_REF_NAME: "main", CI_DEFAULT_BRANCH: "main" }, branches: () => ["main"], now: "2026-10-09T10:00:00Z" });
    expect(parseTeamSnapshot(read(specs, "features/bulk-order-export/teams/web.json"), "web.json").value?.mr).toEqual({ iid: 6, state: "merged" });
  });

  it("keeps it on every later run of main, and while a fix is pushed but has no merge request yet", () => {
    const { specs, team } = repos();
    const opts = { team: "web", cwd: team, specsUrl: specs, push: true };
    const mr = () => parseTeamSnapshot(read(specs, "features/bulk-order-export/teams/web.json"), "web.json").value?.mr;
    const main = { env: { CI_COMMIT_REF_NAME: "main", CI_DEFAULT_BRANCH: "main" }, branches: () => ["main"] };
    report({ ...opts, now: "2026-10-08T10:00:00Z", env: { CI_COMMIT_REF_NAME: "feat/bulk-order-export", CI_OPEN_MERGE_REQUESTS: "shop/web-admin!6" } });
    report({ ...opts, ...main, now: "2026-10-09T10:00:00Z" });
    // The shared files merge next: another run of main.
    report({ ...opts, ...main, now: "2026-10-10T10:00:00Z" });
    expect(mr()).toEqual({ iid: 6, state: "merged" });
    report({ ...opts, now: "2026-10-11T10:00:00Z", env: { CI_COMMIT_REF_NAME: "feat/bulk-order-export" } });
    expect(mr()).toEqual({ iid: 6, state: "merged" });
    report({ ...opts, now: "2026-10-11T11:00:00Z", env: { CI_COMMIT_REF_NAME: "feat/bulk-order-export", CI_OPEN_MERGE_REQUESTS: "shop/web-admin!9" } });
    expect(mr()).toEqual({ iid: 9, state: "opened" });
  });

  it("reads the merge request from main's own merge commit when no earlier record has it", () => {
    for (const message of ["Merge branch 'feat/bulk-order-export' into 'main'\n\nExport\n\nSee merge request shop/web-admin!12", "Merge pull request #12 from shop/feat/bulk-order-export"]) {
      const { specs, team } = repos();
      git(team, "checkout", "-q", "-b", "feat/bulk-order-export");
      git(team, "commit", "-q", "--allow-empty", "-m", "work");
      git(team, "checkout", "-q", "main");
      git(team, "merge", "-q", "--no-ff", "-m", message, "feat/bulk-order-export");
      report({ team: "web", cwd: team, specsUrl: specs, push: true, now: "2026-10-09T10:00:00Z", env: { CI_COMMIT_REF_NAME: "main", CI_DEFAULT_BRANCH: "main" }, branches: () => ["main"] });
      expect(parseTeamSnapshot(read(specs, "features/bulk-order-export/teams/web.json"), "web.json").value?.mr).toEqual({ iid: 12, state: "merged" });
    }
  });

  it("says nothing from any other branch, such as the merge request of shared files", () => {
    const { specs, team } = repos();
    const r = report({ team: "web", cwd: team, specsUrl: specs, push: true, env: { CI_COMMIT_REF_NAME: "hub/fanout", CI_DEFAULT_BRANCH: "main", CI_OPEN_MERGE_REQUESTS: "shop/web-admin!2" }, now: "2026-10-08T10:00:00Z" });
    expect(r).toMatchObject({ slugs: [], pushed: false });
  });

  it("does not commit when nothing changed", () => {
    const { specs, team } = repos();
    const opts = { team: "web", cwd: team, specsUrl: specs, push: true, env: { CI_COMMIT_REF_NAME: "main", CI_COMMIT_SHA: "abc123" }, now: "2026-10-08T10:00:00Z", branches: () => ["main"] };
    expect(report(opts).pushed).toBe(true);
    const before = execFileSync("git", ["--git-dir", specs, "rev-parse", "hub-state"], { encoding: "utf8" });
    expect(report({ ...opts, now: "2026-10-08T11:00:00Z" }).pushed).toBe(false);
    expect(execFileSync("git", ["--git-dir", specs, "rev-parse", "hub-state"], { encoding: "utf8" })).toBe(before);
  });
});

describe("hub report and waits on other teams", () => {
  it("keeps a wait's start from report to report, and records it when it ends", () => {
    const { specs, team } = repos();
    const opts = { team: "web", cwd: team, specsUrl: specs, push: true, env: { CI_COMMIT_REF_NAME: "main", CI_COMMIT_SHA: "abc123" }, branches: () => ["main"] };
    report({ ...opts, now: "2026-10-08T10:00:00Z" });
    report({ ...opts, now: "2026-10-09T10:00:00Z" });
    const path = "features/bulk-order-export/teams/web.json";
    expect(parseTeamSnapshot(read(specs, path), "web.json").value?.waits).toEqual([{ task: "T1", on: ["backend:T2"], since: "2026-10-08T10:00:00Z" }]);
    writeFileSync(join(team, "docs/features/bulk-order-export/tasks/tracker.md"), "| # | Task | Layer | Owner | Estimate | Blocked by | Status |\n|---|---|---|---|---|---|---|\n| T1 | ui: export dialog | ui | p | S | backend:T2 | in_progress |\n");
    git(team, "commit", "-qam", "unblocked");
    report({ ...opts, now: "2026-10-10T16:00:00Z" });
    const snap = parseTeamSnapshot(read(specs, path), "web.json").value!;
    expect(snap.waits).toEqual([]);
    expect(snap.waited).toEqual([{ task: "T1", on: ["backend:T2"], from: "2026-10-08T10:00:00Z", to: "2026-10-10T16:00:00Z" }]);
  });
});

describe("hub report --tests", () => {
  it("records the result of the feature branch's pipeline, labelled ci, with its address and commit", () => {
    const { specs, team } = repos();
    const r = reportTests({ team: "web", cwd: team, specsUrl: specs, result: "failed", env: { CI_COMMIT_REF_NAME: "feat/bulk-order-export", CI_COMMIT_SHA: "abc1234def", CI_PIPELINE_ID: "77", CI_PIPELINE_URL: "https://gl/shop/web-admin/-/pipelines/77" }, now: "2026-10-08T10:00:00Z" });
    expect(r).toEqual({ slugs: ["bulk-order-export"], pushed: true });
    const run = parseTestRun(git(specs, "show", "hub-state:features/bulk-order-export/tests/ci-web-77.json"), "t");
    expect(run.value).toEqual({ source: "ci", team: "web", result: "failed", at: "2026-10-08T10:00:00Z", url: "https://gl/shop/web-admin/-/pipelines/77", ref: "feat/bulk-order-export@abc1234" });
  });
  it("carries each test of the report file the tests left, and nothing from outside the repository", () => {
    const { specs, team } = repos();
    const env = { CI_COMMIT_REF_NAME: "feat/bulk-order-export", CI_COMMIT_SHA: "abc1234def" };
    mkdirSync(join(team, "test-results"), { recursive: true });
    writeFileSync(join(team, "test-results/junit.xml"), '<testsuites><testcase name="b" time="0.5"/><testcase name="a"><failure message="no"/></testcase></testsuites>');
    const of = (id: string, more: Record<string, string> = {}) => {
      reportTests({ team: "web", cwd: team, specsUrl: specs, result: "failed", env: { ...env, ...more, CI_PIPELINE_ID: id }, now: "2026-10-08T10:00:00Z" });
      return parseTestRun(git(specs, "show", `hub-state:features/bulk-order-export/tests/ci-web-${id}.json`), "t").value!;
    };
    expect(of("80")).toMatchObject({ passed: 1, failed: 1, tests: [{ name: "a", result: "failed", message: "no" }, { name: "b", result: "passed", ms: 500 }] });
    expect(of("81", { HUB_TEST_REPORT: "../other" }).tests).toBeUndefined();
  });
  it("a QA group's repository has no documents: its branch, or HUB_FEATURE after a deploy, names the feature", () => {
    const { specs, team } = repos();
    let id = 5;
    const run = (env: Record<string, string>, qa = true) => reportTests({ team: "qa-api", qa, cwd: team, specsUrl: specs, result: "passed", env: { CI_PIPELINE_ID: String(id++), ...env }, now: "2026-10-08T10:00:00Z" }).slugs;
    expect(run({ CI_COMMIT_REF_NAME: "feat/order-notes" })).toEqual(["order-notes"]);
    expect(run({ CI_COMMIT_REF_NAME: "main", HUB_FEATURE: "order-notes" })).toEqual(["order-notes"]);
    expect(run({ CI_COMMIT_REF_NAME: "main", HUB_FEATURE: "../x" })).toEqual([]);
    expect(run({ CI_COMMIT_REF_NAME: "main" })).toEqual([]);
    // A name with a mistake in it says so in the job, instead of a result nobody finds.
    const known = (env: Record<string, string>) => reportTests({ team: "qa-api", qa: true, known: ["order-notes"], cwd: team, specsUrl: specs, result: "failed", env: { CI_PIPELINE_ID: String(id++), ...env }, now: "2026-10-08T10:00:00Z" }).slugs;
    expect(known({ CI_COMMIT_REF_NAME: "feat/order-notes" })).toEqual(["order-notes"]);
    expect(() => known({ CI_COMMIT_REF_NAME: "main", HUB_FEATURE: "order-note" })).toThrow("There is no feature order-note in product-specs. Check HUB_FEATURE");
    expect(() => known({ CI_COMMIT_REF_NAME: "feat/order-note" })).toThrow("Name the branch feat/<slug>");
    // A team's repository still answers for its own branch only.
    expect(run({ CI_COMMIT_REF_NAME: "main", HUB_FEATURE: "bulk-order-export" }, false)).toEqual([]);
  });
  it("records nothing from main or another branch: their tests are not the feature's", () => {
    const { specs, team } = repos();
    for (const branch of ["main", "hub/fanout"]) expect(reportTests({ team: "web", cwd: team, specsUrl: specs, result: "passed", env: { CI_COMMIT_REF_NAME: branch, CI_DEFAULT_BRANCH: "main", CI_PIPELINE_ID: "78" }, now: "2026-10-08T10:00:00Z" })).toEqual({ slugs: [], pushed: false });
  });
});
