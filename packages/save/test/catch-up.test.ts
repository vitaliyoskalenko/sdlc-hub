import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { pullMain, puller } from "../src/index.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x", GIT_CONFIG_GLOBAL: "/dev/null" };
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env, encoding: "utf8" }).trim();
const tmp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), p));
  temp.push(d);
  return d;
};

/** A remote with main and hub-state, the person's clone, and another person's clone that merges things. */
function setup() {
  const remote = tmp("hub-cu-remote-");
  git(remote, "init", "-q", "--bare", "-b", "main");
  const other = tmp("hub-cu-other-");
  git(other, "init", "-q", "-b", "main");
  writeFileSync(join(other, "roles.yaml"), "people: [po]\n");
  git(other, "add", ".");
  git(other, "commit", "-q", "-m", "seed");
  git(other, "push", "-q", remote, "main", "main:hub-state");
  git(other, "remote", "add", "origin", remote);
  const clone = tmp("hub-cu-clone-");
  git(clone, "clone", "-q", remote, ".");
  const merge = (file: string, text: string) => {
    writeFileSync(join(other, file), text);
    git(other, "add", ".");
    git(other, "commit", "-q", "-m", file);
    git(other, "push", "-q", "origin", "main");
  };
  return { remote, clone, merge };
}

describe("pulling main into the checkout", () => {
  it("brings what someone else merged, and keeps the person's own change of another file", async () => {
    const { remote, clone, merge } = setup();
    writeFileSync(join(clone, "notes.md"), "mine\n");
    merge("roles.yaml", "people: [po, pm]\n");
    expect(await pullMain(clone)).toEqual({ result: "moved", kept: true });
    expect(readFileSync(join(clone, "roles.yaml"), "utf8")).toBe("people: [po, pm]\n");
    expect(readFileSync(join(clone, "notes.md"), "utf8")).toBe("mine\n");
    expect(git(clone, "rev-parse", "HEAD")).toBe(git(remote, "rev-parse", "main"));
    expect(await pullMain(clone)).toEqual({ result: "current" });
  });

  it("moves nothing over a change of the person's own to the same file, nor on another branch", async () => {
    const { clone, merge } = setup();
    writeFileSync(join(clone, "roles.yaml"), "people: [mine]\n");
    merge("roles.yaml", "people: [po, pm]\n");
    expect(await pullMain(clone)).toEqual({ result: "own-changes" });
    expect(readFileSync(join(clone, "roles.yaml"), "utf8")).toBe("people: [mine]\n");
    git(clone, "checkout", "-q", "-b", "feat/x");
    expect(await pullMain(clone)).toEqual({ result: "other-branch", branch: "feat/x" });
  });

  it("says when the host cannot be reached", async () => {
    const { clone } = setup();
    git(clone, "remote", "set-url", "origin", join(tmpdir(), "no-such-remote.git"));
    expect(await pullMain(clone)).toMatchObject({ result: "offline" });
    const p = puller(clone);
    expect(p.stale()).toBeUndefined();
    await p.pull();
    expect(p.stale()).toMatch(/may be old: the git host did not answer/);
  });

  it("fetches once for a page and the timer at the same moment, and not again right after", async () => {
    const { clone, merge } = setup();
    let t = 0;
    const p = puller(clone, 10_000, () => t);
    merge("a.md", "a\n");
    const [a, b] = await Promise.all([p.pull(), p.pull()]);
    expect(a).toEqual({ result: "moved", kept: false });
    expect(b).toBe(a);
    merge("b.md", "b\n");
    t = 5_000;
    expect(await p.pull()).toBe(a);
    t = 20_000;
    expect(await p.pull()).toEqual({ result: "moved", kept: false });
    expect(readFileSync(join(clone, "b.md"), "utf8")).toBe("b\n");
  });

  it("fetches at once when this computer just published something, also while an earlier fetch runs", async () => {
    const { clone, merge } = setup();
    const p = puller(clone, 10_000, () => 0);
    await p.pull();
    merge("run.md", "1\n");
    expect(await p.pull({ fresh: true })).toEqual({ result: "moved", kept: false });
    const before = p.pull({ fresh: true });
    const after = p.pull({ fresh: true });
    expect(after).not.toBe(before);
    merge("run2.md", "2\n");
    await after;
    expect(readFileSync(join(clone, "run2.md"), "utf8")).toBe("2\n");
  });
});
