import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pushFeatureBranch, updateFeatureBranch } from "../src/index.ts";

const temp: string[] = [];
const who = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x", GIT_CONFIG_GLOBAL: "/dev/null" };
const before = { ...process.env };
beforeAll(() => void Object.assign(process.env, who));
afterAll(() => {
  for (const k of Object.keys(who)) if (before[k] === undefined) delete process.env[k];
  else process.env[k] = before[k];
  temp.forEach((d) => rmSync(d, { recursive: true, force: true }));
});
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "hub-update-"));
  temp.push(d);
  return d;
};
const F = "docs/features/notes";
const tracker = (t1: string, t2: string, t3?: string) => `# Tracker\n\n| # | Task | Owner | Blocked by | Status |\n|---|---|---|---|---|\n| [T1](./t1.md) | One | a.a | — | ${t1} |\n| T2 | Two | b.b | T1 | ${t2} |\n${t3 ? `| T3 | Three | b.b | — | ${t3} |\n` : ""}\n**Total:** 2 tasks\n`;
const handoff = "# Notes: shared files\n\nCopied:\n\n- `spec.md`\n";
function commit(dir: string, files: Record<string, string>, message = "change") {
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", message);
}
const read = (dir: string, p: string) => readFileSync(join(dir, p), "utf8");

/** main and feat/notes on the remote, and the clones of two developers on the branch. */
function team() {
  const remote = tmp();
  git(remote, "init", "-q", "--bare", "-b", "main");
  const a = tmp();
  git(a, "clone", "-q", remote, ".");
  commit(a, { [`${F}/spec.md`]: "v1\n", [`${F}/_handoff.md`]: handoff, "src/app.js": "let x = 1;\n" });
  git(a, "push", "-q", "origin", "HEAD:main");
  git(a, "switch", "-q", "-c", "feat/notes");
  commit(a, { [`${F}/tasks/tracker.md`]: tracker("todo", "todo") });
  git(a, "push", "-q", "-u", "origin", "feat/notes");
  const b = tmp();
  git(b, "clone", "-q", "-b", "feat/notes", remote, ".");
  const onMain = (files: Record<string, string>) => {
    const m = tmp();
    git(m, "clone", "-q", "-b", "main", remote, ".");
    commit(m, files);
    git(m, "push", "-q", "origin", "main");
  };
  return { remote, a, b, onMain };
}

describe("bringing a feature's branch up to date before a stage", () => {
  it("takes main's copy of a shared file both sides changed, and does not push", () => {
    const { remote, a, onMain } = team();
    commit(a, { [`${F}/spec.md`]: "v2, copied by hand\n" });
    onMain({ [`${F}/spec.md`]: "v3\n" });
    const r = updateFeatureBranch(a, "notes");
    expect(r).toMatchObject({ ok: true, merged: ["origin/main"], settled: [`${F}/spec.md`] });
    expect(read(a, `${F}/spec.md`)).toBe("v3\n");
    expect(git(a, "status", "--porcelain")).toBe("");
    expect(git(remote, "rev-parse", "feat/notes")).not.toBe(git(a, "rev-parse", "HEAD"));
    expect(updateFeatureBranch(a, "notes")).toMatchObject({ ok: true, merged: [], text: expect.stringContaining("already") });
  });

  it("does the same for another feature's shared files, which come in the same fan-out", () => {
    const { a, onMain } = team();
    const other = "docs/features/orders";
    commit(a, { [`${other}/spec.md`]: "old\n", [`${other}/_handoff.md`]: "at 1\n\n- `spec.md`\n" });
    onMain({ [`${other}/spec.md`]: "new\n", [`${other}/_handoff.md`]: "at 2\n\n- `spec.md`\n" });
    expect(updateFeatureBranch(a, "notes")).toMatchObject({ ok: true, settled: [`${other}/_handoff.md`, `${other}/spec.md`] });
    expect(read(a, `${other}/spec.md`)).toBe("new\n");
  });

  it("keeps both developers' rows of the tracker, after a push that was refused", async () => {
    const { a, b } = team();
    commit(a, { [`${F}/tasks/tracker.md`]: tracker("done", "todo") });
    git(a, "push", "-q");
    commit(b, { [`${F}/tasks/tracker.md`]: tracker("todo", "in_progress", "todo") });
    expect(await pushFeatureBranch(b, "notes")).toMatchObject({ ok: false, error: expect.stringMatching(/newer commits from someone else.*hub_update_branch/) });
    expect(updateFeatureBranch(b, "notes")).toMatchObject({ ok: true, merged: ["origin/feat/notes"], settled: [`${F}/tasks/tracker.md`] });
    expect(read(b, `${F}/tasks/tracker.md`)).toBe(tracker("done", "in_progress", "todo"));
    expect(await pushFeatureBranch(b, "notes")).toMatchObject({ ok: true });
  });

  it("undoes the merge and names the files when the conflict is the person's", () => {
    const { a, onMain } = team();
    commit(a, { "src/app.js": "let x = 2;\n", [`${F}/spec.md`]: "v2\n" });
    onMain({ "src/app.js": "let x = 3;\n", [`${F}/spec.md`]: "v3\n" });
    const head = git(a, "rev-parse", "HEAD");
    expect(updateFeatureBranch(a, "notes")).toMatchObject({ ok: false, conflicts: ["src/app.js"] });
    expect(git(a, "rev-parse", "HEAD")).toBe(head);
    expect(git(a, "status", "--porcelain")).toBe("");
    expect(read(a, "src/app.js")).toBe("let x = 2;\n");
  });

  it("leaves the same task changed in two ways to the person", () => {
    const { a, b } = team();
    commit(a, { [`${F}/tasks/tracker.md`]: tracker("done", "todo") });
    git(a, "push", "-q");
    commit(b, { [`${F}/tasks/tracker.md`]: tracker("blocked", "todo") });
    expect(updateFeatureBranch(b, "notes")).toMatchObject({ ok: false, conflicts: [`${F}/tasks/tracker.md`] });
  });

  it("does not touch a clone with unsaved work; one on another branch moves to the feature's, or starts it from main", () => {
    const { a } = team();
    writeFileSync(join(a, "src/app.js"), "unsaved\n");
    expect(updateFeatureBranch(a, "notes")).toMatchObject({ ok: false, error: expect.stringContaining("uncommitted changes") });
    expect(read(a, "src/app.js")).toBe("unsaved\n");
    git(a, "checkout", "-q", "--", ".");
    git(a, "switch", "-q", "main");
    writeFileSync(join(a, "src/app.js"), "unsaved\n");
    expect(updateFeatureBranch(a, "notes")).toMatchObject({ ok: false, error: expect.stringContaining("uncommitted changes on main") });
    git(a, "checkout", "-q", "--", ".");
    expect(updateFeatureBranch(a, "notes")).toMatchObject({ ok: true, text: expect.stringMatching(/^Moved your clone of .* from main to feat\/notes/) });
    expect(updateFeatureBranch(a, "fresh")).toMatchObject({ ok: true, text: expect.stringMatching(/^Started feat\/fresh in your clone of .* from main/) });
    expect(git(a, "symbolic-ref", "--short", "HEAD")).toBe("feat/fresh");
    expect(git(a, "rev-parse", "HEAD")).toBe(git(a, "rev-parse", "origin/main"));
    expect(updateFeatureBranch(join(a, "nope"), "notes")).toMatchObject({ ok: false, error: expect.stringContaining("no clone") });
  });
});
