import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { pushFeatureBranch, teamCloneDir, unpushedCommits } from "../src/index.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x", GIT_CONFIG_GLOBAL: "/dev/null" };
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env, encoding: "utf8" }).trim();

/** product-specs and, beside it, a clone of backend with its remote and one commit of the feature's branch. */
function machine() {
  const dir = mkdtempSync(join(tmpdir(), "hub-push-"));
  temp.push(dir);
  const remote = join(dir, "backend.git");
  git(dir, "init", "-q", "--bare", "-b", "main", remote);
  const seed = join(dir, "seed");
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  writeFileSync(join(seed, "README.md"), "x\n");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "seed");
  git(seed, "push", "-q", remote, "main");
  mkdirSync(join(dir, "product-specs"));
  git(dir, "clone", "-q", remote, "backend");
  const clone = teamCloneDir(join(dir, "product-specs"), "shop/backend");
  return { remote, clone };
}

describe("pushing a feature's branch from the person's clone", () => {
  it("pushes feat/<slug> with its upstream, then has nothing more to push", async () => {
    const { remote, clone } = machine();
    git(clone, "checkout", "-q", "-b", "feat/low-stock-alerts");
    writeFileSync(join(clone, "sad.md"), "# SAD\n");
    git(clone, "add", ".");
    git(clone, "commit", "-q", "-m", "design");
    expect(unpushedCommits(clone, "low-stock-alerts")).toBe(1);
    const r = await pushFeatureBranch(clone, "low-stock-alerts");
    expect(r).toMatchObject({ ok: true, commits: 1, text: expect.stringMatching(/^Pushed 1 commit of feat\/low-stock-alerts to backend\./) });
    expect(git(remote, "rev-parse", "feat/low-stock-alerts")).toBe(git(clone, "rev-parse", "HEAD"));
    expect(git(clone, "rev-parse", "--abbrev-ref", "@{u}")).toBe("origin/feat/low-stock-alerts");
    expect(await pushFeatureBranch(clone, "low-stock-alerts")).toEqual({ ok: false, error: "Nothing to push: the remote of backend has every commit of feat/low-stock-alerts already" });
  });

  it("says so when there is no such branch, or no clone", async () => {
    const { clone } = machine();
    expect(await pushFeatureBranch(clone, "low-stock-alerts")).toEqual({ ok: false, error: "Your clone of backend has no branch feat/low-stock-alerts: the stage commits on it" });
    expect(await pushFeatureBranch(join(clone, "..", "web-admin"), "x")).toEqual({ ok: false, error: "There is no clone of web-admin beside product-specs" });
  });
});
