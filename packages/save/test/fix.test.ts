import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { fixMerged, fixState, gitlabFixOptions, sendFix } from "../src/index.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x", GIT_CONFIG_GLOBAL: "/dev/null" };
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env, encoding: "utf8" }).trim();
const identity = { name: "Petro V.", email: "petro@example.com" };

/** A clone of web-admin on feat/delivery-cost, pushed and merged once, as when QA finds a bug. */
function machine() {
  const dir = mkdtempSync(join(tmpdir(), "hub-fix-"));
  temp.push(dir);
  const remote = join(dir, "web-admin.git");
  git(dir, "init", "-q", "--bare", "-b", "main", remote);
  git(dir, "clone", "-q", remote, "web-admin");
  const clone = join(dir, "web-admin");
  git(clone, "checkout", "-q", "-b", "main");
  writeFileSync(join(clone, "rule.js"), "a > 50\n");
  git(clone, "add", ".");
  git(clone, "commit", "-q", "-m", "the rule");
  git(clone, "push", "-q", "-u", "origin", "main");
  git(clone, "checkout", "-q", "-b", "feat/delivery-cost");
  git(clone, "push", "-q", "-u", "origin", "feat/delivery-cost");
  return { dir, remote, clone };
}
const send = (clone: string, o: Partial<Parameters<typeof sendFix>[0]> = {}) =>
  sendFix({ clone, slug: "delivery-cost", message: "fix: free from $50 (BUG-0011)", files: ["rule.js"], merge: true, identity, pushOptions: () => [], ...o });

/** Another clone merges the branch into main, as the host does. */
function merge(dir: string, remote: string, how: "merge" | "squash") {
  const w = join(dir, `host-${how}`);
  git(dir, "clone", "-q", remote, w);
  git(w, "merge", "-q", ...(how === "squash" ? ["--squash"] : ["--no-ff", "-m", "merge"]), "origin/feat/delivery-cost");
  if (how === "squash") git(w, "commit", "-q", "-m", "squashed");
  git(w, "push", "-q", "origin", "main");
}

describe("what there is to send of a fix", () => {
  it("has nothing before the code changes, then lists the files and leaves out what the system made", async () => {
    const { clone } = machine();
    expect(await fixState(clone, "delivery-cost")).toEqual({ repo: "web-admin", files: [], commits: [] });
    writeFileSync(join(clone, "rule.js"), "a >= 50\n");
    writeFileSync(join(clone, "new test.js"), "x\n");
    mkdirSync(join(clone, "src"));
    writeFileSync(join(clone, "src/.DS_Store"), "x");
    expect(await fixState(clone, "delivery-cost")).toEqual({
      repo: "web-admin",
      files: [
        { path: "rule.js", isNew: false },
        { path: "new test.js", isNew: true },
      ],
      commits: [],
    });
  });

  it("lists the commits main does not have, pushed or not", async () => {
    const { clone } = machine();
    writeFileSync(join(clone, "rule.js"), "a >= 50\n");
    git(clone, "commit", "-qam", "free from 50");
    expect((await fixState(clone, "delivery-cost")).commits).toEqual(["free from 50"]);
    git(clone, "push", "-q");
    expect((await fixState(clone, "delivery-cost")).commits).toEqual(["free from 50"]);
  });

  it("says why nothing can be sent: another branch, no clone", async () => {
    const { dir, clone } = machine();
    git(clone, "checkout", "-q", "main");
    expect((await fixState(clone, "delivery-cost")).why).toBe("Your copy of web-admin is on main. Switch it to feat/delivery-cost first.");
    expect((await fixState(join(dir, "ios-app"), "delivery-cost")).why).toBe("There is no copy of ios-app on this computer beside product-specs. Your setup script clones it.");
  });
});

describe("sending a fix", () => {
  it("commits the chosen files only, in the person's name, and pushes the feature's branch", async () => {
    const { clone, remote } = machine();
    writeFileSync(join(clone, "rule.js"), "a >= 50\n");
    writeFileSync(join(clone, ".env"), "SECRET=1\n");
    const r = await send(clone);
    expect(r).toMatchObject({ ok: true });
    const sha = git(clone, "rev-parse", "HEAD");
    expect(r).toMatchObject({ sha });
    expect(git(remote, "rev-parse", "feat/delivery-cost")).toBe(sha);
    expect(git(clone, "show", "--format=%an %s", "--name-only", "HEAD").split("\n").filter(Boolean)).toEqual(["Petro V. fix: free from $50 (BUG-0011)", "rule.js"]);
    expect(existsSync(join(clone, ".env"))).toBe(true);
  });

  it("leaves out what the person staged themselves and did not choose", async () => {
    const { clone } = machine();
    writeFileSync(join(clone, "rule.js"), "a >= 50\n");
    writeFileSync(join(clone, "other.js"), "x\n");
    git(clone, "add", "other.js");
    expect(await send(clone)).toMatchObject({ ok: true });
    expect(git(clone, "show", "--format=", "--name-only", "HEAD")).toBe("rule.js");
    expect(git(clone, "status", "--porcelain")).toBe("A  other.js");
  });

  it("sends a fix that is pushed already: one empty commit makes the host open the merge request", async () => {
    const { clone, remote } = machine();
    writeFileSync(join(clone, "rule.js"), "a >= 50\n");
    git(clone, "commit", "-qam", "free from 50");
    git(clone, "push", "-q");
    const before = git(clone, "rev-parse", "HEAD");
    expect(await send(clone, { files: [] })).toMatchObject({ ok: true });
    expect(git(clone, "rev-parse", "HEAD^")).toBe(before);
    expect(git(clone, "diff", "--name-only", "HEAD^", "HEAD")).toBe("");
    expect(git(remote, "rev-parse", "feat/delivery-cost")).toBe(git(clone, "rev-parse", "HEAD"));
  });

  it("needs no empty commit where the host opens the request by its API", async () => {
    const { clone } = machine();
    writeFileSync(join(clone, "rule.js"), "a >= 50\n");
    git(clone, "commit", "-qam", "free from 50");
    git(clone, "push", "-q");
    const before = git(clone, "rev-parse", "HEAD");
    const asked: unknown[] = [];
    const r = await send(clone, { files: [], propose: async (p) => (asked.push(p), { iid: 7, url: "https://h/7" }) });
    expect(r).toMatchObject({ ok: true, sha: before, mr: { iid: 7, url: "https://h/7" } });
    expect(asked).toEqual([{ branch: "feat/delivery-cost", title: "fix: free from $50 (BUG-0011)", target: "main", merge: true }]);
  });

  it("refuses a file that is not a change of the clone, an empty message, and nothing to send", async () => {
    const { clone } = machine();
    expect(await send(clone, { files: [] })).toEqual({ ok: false, error: "Nothing to send yet: change the code in web-admin first" });
    writeFileSync(join(clone, "rule.js"), "a >= 50\n");
    expect(await send(clone, { files: ["../x"] })).toEqual({ ok: false, error: "../x is not a changed file of web-admin. Open the dialog again to see the newest list." });
    expect(await send(clone, { message: " " })).toEqual({ ok: false, error: "Say in one line what you fixed" });
    expect(await send(clone, { message: "a\nb" })).toEqual({ ok: false, error: "Say in one line what you fixed" });
    expect(await send(clone, { files: [] })).toEqual({ ok: false, error: "Choose at least one file" });
  });

  it("stops before it commits when the fix conflicts with main or the branch has newer commits", async () => {
    const { dir, clone, remote } = machine();
    const w = join(dir, "other");
    git(dir, "clone", "-q", remote, w);
    git(w, "checkout", "-q", "feat/delivery-cost");
    writeFileSync(join(w, "x.js"), "x\n");
    git(w, "add", ".");
    git(w, "commit", "-q", "-m", "someone else's");
    git(w, "push", "-q", "origin", "HEAD:feat/delivery-cost");
    writeFileSync(join(clone, "rule.js"), "a >= 50\n");
    const head = git(clone, "rev-parse", "HEAD");
    expect(await send(clone)).toMatchObject({ ok: false, error: expect.stringMatching(/newer commits from someone else/) });
    expect(git(clone, "rev-parse", "HEAD")).toBe(head);
    expect(git(clone, "status", "--porcelain")).toBe("M rule.js");
  });

  it("knows when main has the fix, merged or squashed", async () => {
    for (const how of ["merge", "squash"] as const) {
      const { dir, clone, remote } = machine();
      writeFileSync(join(clone, "rule.js"), "a >= 50\n");
      const r = await send(clone);
      if (!r.ok) throw new Error(r.error);
      expect(await fixMerged(clone, r.sha)).toBe(false);
      merge(dir, remote, how);
      expect(await fixMerged(clone, r.sha), how).toBe(true);
      expect((await fixState(clone, "delivery-cost")).commits, how).toEqual([]);
    }
  });

  it("asks GitLab to open the merge request, to merge it only when asked, and to keep the feature's branch", () => {
    expect(gitlabFixOptions("t", "main", true)).toEqual(["-o", "merge_request.create", "-o", "merge_request.target=main", "-o", "merge_request.merge_when_pipeline_succeeds", "-o", "merge_request.title=t"]);
    expect(gitlabFixOptions("t", "main", false)).not.toContain("merge_request.merge_when_pipeline_succeeds");
  });
});
