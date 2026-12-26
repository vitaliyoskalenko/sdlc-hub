import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parseTestRun } from "@sdlc-hub/core";
import { fixtures, materialize } from "@sdlc-hub/fixtures";
import { localTests } from "../src/index.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

/** The demo with a bare remote, Petro's clone of web-admin beside it, and test commands in config.yaml. */
function setup(webTest: string) {
  const dir = mkdtempSync(join(tmpdir(), "hub-localtests-"));
  temp.push(dir);
  const { root } = materialize(fixtures["demo"]!, dir);
  git(dir, "clone", "-q", "--bare", root, join(dir, "remote.git"));
  git(root, "remote", "add", "origin", "../remote.git");
  git(root, "config", "hub.user", "petro.v");
  if (!existsSync(join(dir, "web-admin/.git"))) {
    mkdirSync(join(dir, "web-admin"));
    git(join(dir, "web-admin"), "init", "-q", "-b", "main");
    git(join(dir, "web-admin"), "-c", "user.name=t", "-c", "user.email=t@x", "commit", "-q", "--allow-empty", "-m", "start");
  }
  const config = join(root, ".hub/config.yaml");
  writeFileSync(config, readFileSync(config, "utf8").replace("kind: web }", `kind: web, test: "${webTest}" }`));
  return { root, remote: join(dir, "remote.git") };
}

describe("hub test", () => {
  it("runs the team's test command in its clone and records the run as local, with who ran it", () => {
    const { root, remote } = setup("echo ok > ran.txt");
    const r = localTests({ root, slug: "bulk-order-export", now: () => new Date("2026-10-08T10:00:00Z"), quiet: true });
    expect(r.lines.map((l) => l.text), JSON.stringify(r.lines)).toContain("web: passed");
    expect(readFileSync(join(root, "../web-admin/ran.txt"), "utf8")).toBe("ok\n");
    const files = git(remote, "ls-tree", "-r", "--name-only", "hub-state", "features/bulk-order-export/tests").split("\n").filter((f) => f.includes("local-web"));
    expect(files).toHaveLength(1);
    expect(parseTestRun(git(remote, "show", `hub-state:${files[0]}`), "t").value).toMatchObject({ source: "local", team: "web", result: "passed", user: "petro.v", at: "2026-10-08T10:00:00Z" });
  });
  it("records a failure", () => {
    const { root } = setup("exit 3");
    expect(localTests({ root, slug: "bulk-order-export", quiet: true }).lines.map((l) => l.text)).toContain("web: failed (exit code 3)");
  });
  it("says what is missing: a team with no test command, a team with no clone here", () => {
    const { root } = setup("true");
    const r = localTests({ root, slug: "bulk-order-export", team: "backend", quiet: true });
    expect(r.lines[0]!.text).toMatch(/backend has no test command: the admin adds it in Settings/);
    expect(localTests({ root, slug: "nope", quiet: true }).lines[0]!.text).toMatch(/There is no feature nope/);
  });
  it("runs a QA group's own tests against a chosen server, and records each test", () => {
    const { root, remote } = setup("true");
    const dir = join(root, "..");
    mkdirSync(join(dir, "qa-api/reports"), { recursive: true });
    git(join(dir, "qa-api"), "init", "-q", "-b", "main");
    git(join(dir, "qa-api"), "-c", "user.name=t", "-c", "user.email=t@x", "commit", "-q", "--allow-empty", "-m", "start");
    writeFileSync(join(dir, "qa-api/run.sh"), `printf '<testsuite><testcase name="TC-0001 on %s"/><testcase name="bad"><failure message="200 !== 404"/></testcase></testsuite>' "$HUB_TEST_URL" > reports/junit.xml; exit 1\n`);
    const config = join(root, ".hub/config.yaml");
    writeFileSync(config, readFileSync(config, "utf8").replace("qa:\n", 'qa:\n  - { id: qa-api, name: API, checks: [backend], repo: shop/qa-api, test: "sh run.sh" }\n'));
    git(root, "config", "hub.user", "iryna.s");
    // QA's own group is what `hub test` runs for QA.
    const r = localTests({ root, slug: "tasks-issues", server: "staging", now: () => new Date("2026-10-08T10:00:00Z"), quiet: true });
    expect(r.lines.map((l) => l.text)).toContain("qa-api: failed, 1 passed, 1 failed");
    const file = git(remote, "ls-tree", "-r", "--name-only", "hub-state", "features/tasks-issues/tests").split("\n").find((f) => f.includes("local-qa-api"))!;
    expect(parseTestRun(git(remote, "show", `hub-state:${file}`), "t").value).toMatchObject({
      source: "local", team: "qa-api", result: "failed", user: "iryna.s", server: "staging", passed: 1, failed: 1, skipped: 0,
      tests: [{ name: "bad", result: "failed", message: "200 !== 404" }, { name: "TC-0001 on https://staging.shop.example", result: "passed" }],
    });
    // A report of an earlier run is not this run's.
    writeFileSync(join(dir, "qa-api/run.sh"), "exit 0\n");
    execFileSync("touch", ["-t", "202001010000", join(dir, "qa-api/reports/junit.xml")]);
    expect(localTests({ root, slug: "tasks-issues", team: "qa-api", quiet: true }).lines.map((l) => l.text)).toContain("qa-api: passed");
    expect(localTests({ root, slug: "tasks-issues", server: "production", quiet: true }).lines[0]!.text).toMatch(/production server: tests do not run against it/);
    expect(localTests({ root, slug: "tasks-issues", server: "nope", quiet: true }).ok).toBe(false);
  });
});
