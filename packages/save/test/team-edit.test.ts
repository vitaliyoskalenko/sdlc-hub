import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { editTeamFile } from "../src/index.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x", GIT_CONFIG_GLOBAL: "/dev/null" };
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env, encoding: "utf8" }).trim();
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "hub-team-"));
  temp.push(d);
  return d;
};
const PATH = "docs/features/notes/sad.md";

/** A team repository with feat/notes on its remote, and a person's clone with an edit of their own in progress. */
function team() {
  const remote = tmp();
  git(remote, "init", "-q", "--bare", "-b", "main");
  const seed = tmp();
  git(seed, "init", "-q", "-b", "feat/notes");
  execFileSync("mkdir", ["-p", "docs/features/notes"], { cwd: seed });
  writeFileSync(join(seed, PATH), "# Design\n\nline a\nline b\n");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "design");
  git(seed, "push", "-q", remote, "feat/notes");
  const clone = tmp();
  git(clone, "clone", "-q", "-b", "feat/notes", remote, ".");
  writeFileSync(join(clone, PATH), "# My unsaved work\n");
  return { remote, clone };
}
const identity = { name: "Taras M.", email: "taras.m@example.com" };

describe("an edit of a team repository's file from the site", () => {
  it("commits on the remote's feat/<slug> in the person's name, pushes without force, and leaves their working copy alone", () => {
    const { remote, clone } = team();
    const r = editTeamFile({ clone, slug: "notes", path: PATH, identity, message: "Settle: line a", edit: (t) => t.replace("line a", "line a, settled") });
    expect(r).toMatchObject({ ok: true });
    expect(git(remote, "show", `feat/notes:${PATH}`)).toBe("# Design\n\nline a, settled\nline b");
    expect(git(remote, "log", "-1", "--format=%an <%ae> %s", "feat/notes")).toBe("Taras M. <taras.m@example.com> Settle: line a");
    expect(readFileSync(join(clone, PATH), "utf8")).toBe("# My unsaved work\n");
    expect(git(clone, "status", "--porcelain")).toBe("M docs/features/notes/sad.md");
  });

  it("makes the edit on a newer branch when someone pushed meanwhile, keeping their change", () => {
    const { remote, clone } = team();
    const other = tmp();
    git(other, "clone", "-q", "-b", "feat/notes", remote, ".");
    writeFileSync(join(other, PATH), "# Design\n\nline a\nline b\nline c\n");
    git(other, "commit", "-qam", "more");
    git(other, "push", "-q", "origin", "feat/notes");
    expect(editTeamFile({ clone, slug: "notes", path: PATH, identity, message: "x", edit: (t) => t.replace("line a", "line a, settled") })).toMatchObject({ ok: true });
    expect(git(remote, "show", `feat/notes:${PATH}`)).toBe("# Design\n\nline a, settled\nline b\nline c");
  });

  it("says why when the edit cannot be made, and pushes nothing", () => {
    const { remote, clone } = team();
    const before = git(remote, "rev-parse", "feat/notes");
    expect(editTeamFile({ clone, slug: "notes", path: PATH, identity, message: "x", edit: () => { throw new Error("sad.md has no open item \"y\""); } })).toEqual({ ok: false, error: 'sad.md has no open item "y"' });
    expect(editTeamFile({ clone, slug: "other", path: PATH, identity, message: "x", edit: (t) => t })).toMatchObject({ ok: false, error: expect.stringMatching(/Could not fetch feat\/other/) });
    expect(editTeamFile({ clone: join(clone, "nope"), slug: "notes", path: PATH, identity, message: "x", edit: (t) => t })).toMatchObject({ ok: false, error: expect.stringMatching(/no clone of nope/) });
    expect(git(remote, "rev-parse", "feat/notes")).toBe(before);
  });
});
