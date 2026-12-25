import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { refusalPath } from "@sdlc-hub/core";
import { addedTo, createSaver, gitlabPushOptions, Pending } from "../src/index.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x", GIT_CONFIG_GLOBAL: "/dev/null" };
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env, encoding: "utf8" }).trim();
const tmp = (p: string) => {
  const d = mkdtempSync(join(tmpdir(), p));
  temp.push(d);
  return d;
};

/** A remote product-specs with main and hub-state, and a person's clone of it. */
function setup() {
  const remote = tmp("hub-remote-");
  git(remote, "init", "-q", "--bare", "-b", "main");
  git(remote, "config", "receive.advertisePushOptions", "true");
  const seed = tmp("hub-seed-");
  git(seed, "init", "-q", "-b", "main");
  mkdirSync(join(seed, "docs"), { recursive: true });
  writeFileSync(join(seed, "docs/spec.md"), "# Spec\n");
  git(seed, "add", ".");
  git(seed, "commit", "-q", "-m", "seed");
  git(seed, "push", "-q", remote, "main", "main:hub-state");
  const clone = tmp("hub-clone-");
  git(clone, "clone", "-q", remote, ".");
  return { remote, clone };
}

/** What GitLab does when the merge request merges: a merge commit on main. */
function mergeOnRemote(remote: string, branch: string) {
  const w = tmp("hub-merge-");
  git(w, "clone", "-q", remote, ".");
  git(w, "fetch", "-q", "origin", branch);
  git(w, "merge", "-q", "--no-ff", "-m", `Merge ${branch}`, "FETCH_HEAD");
  git(w, "push", "-q", "origin", "main", `:${branch}`);
}

describe("saving from the site", () => {
  it("commits in its own worktree as the person, pushes a branch and is pending until main has it", async () => {
    const { remote, clone } = setup();
    writeFileSync(join(clone, "docs/spec.md"), "# My unsaved edit\n"); // the checkout the assistant works in
    const saver = createSaver({ root: clone, identity: { name: "Olena K.", email: "olena.k@example.com" }, now: () => new Date("2026-10-08T10:00:00Z") });
    const s = await saver.save({ user: "olena.k", label: "sign off clarify", title: "Sign off clarify", build: (main) => [{ path: "docs/signoffs.yaml", next: `- step: clarify # on top of ${main.read("docs/spec.md")!.trim()}\n` }] });
    expect(s).toMatchObject({ state: "pending", branch: "hub/olena.k/sign-off-clarify-20261008100000", paths: ["docs/signoffs.yaml"] });
    expect(readFileSync(join(clone, "docs/spec.md"), "utf8")).toBe("# My unsaved edit\n");
    expect(git(clone, "status", "--porcelain")).toBe("M docs/spec.md");
    expect(git(remote, "show", `${s.branch}:docs/signoffs.yaml`)).toBe("- step: clarify # on top of # Spec");
    expect(git(remote, "log", "-1", "--format=%an <%ae>", s.branch)).toBe("Olena K. <olena.k@example.com>");

    expect(saver.refresh()[0]!.state).toBe("pending");
    mergeOnRemote(remote, s.branch);
    expect(saver.refresh()[0]!.state).toBe("merged");
  });

  it("shows a refusal that hub-guard recorded in hub-state", async () => {
    const { remote, clone } = setup();
    const saver = createSaver({ root: clone, identity: { name: "Olena K.", email: "olena.k@example.com" }, now: () => new Date("2026-10-08T11:00:00Z") });
    const s = await saver.save({ user: "olena.k", label: "config", title: "Change config", build: () => [{ path: ".hub/config.yaml", next: "x: 1\n" }] });
    const w = tmp("hub-guardjob-");
    git(w, "clone", "-q", "-b", "hub-state", remote, ".");
    const path = join(w, refusalPath(s.branch));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ branch: s.branch, mr: 4, author: "olena.k", sha: s.sha, at: "2026-10-08T11:01:00Z", findings: [{ user: "olena.k", path: ".hub/config.yaml", reason: "No role of olena.k (po) may change .hub/config.yaml" }] }));
    git(w, "add", ".");
    git(w, "commit", "-q", "-m", "refused");
    git(w, "push", "-q", "origin", "hub-state", `:${s.branch}`);
    const [r] = saver.refresh();
    expect(r).toMatchObject({ state: "refused", findings: [{ path: ".hub/config.yaml" }] });
  });

  it("shows the warnings of advisory mode on a save that merged anyway", async () => {
    const { remote, clone } = setup();
    const saver = createSaver({ root: clone, identity: { name: "Daria L.", email: "daria.l@example.com" }, now: () => new Date("2026-10-09T11:00:00Z") });
    const s = await saver.save({ user: "daria.l", label: "spec", title: "Spec", build: () => [{ path: "docs/spec.md", next: "# By the designer\n" }] });
    const w = tmp("hub-guardjob-");
    git(w, "clone", "-q", "-b", "hub-state", remote, ".");
    const path = join(w, refusalPath(s.branch));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ branch: s.branch, mr: 5, advisory: true, author: "daria.l", sha: s.sha, at: "2026-10-09T11:01:00Z", findings: [{ user: "daria.l", path: "docs/spec.md", reason: "No role of daria.l (designer) may change docs/spec.md" }] }));
    git(w, "add", ".");
    git(w, "commit", "-q", "-m", "warnings");
    git(w, "push", "-q", "origin", "hub-state");
    expect(saver.refresh()[0]).toMatchObject({ state: "pending", warnings: [{ path: "docs/spec.md" }] });
    mergeOnRemote(remote, s.branch);
    expect(saver.refresh()[0]).toMatchObject({ state: "merged", warnings: [{ path: "docs/spec.md" }] });
  });

  it("pushes to a remote named by a relative path, as git resolves it from the checkout", async () => {
    const { remote, clone } = setup();
    git(clone, "remote", "set-url", "origin", relative(clone, remote));
    const saver = createSaver({ root: clone, identity: { name: "O", email: "o@x" } });
    const s = await saver.save({ user: "olena.k", label: "x", title: "x", build: () => [{ path: "docs/x.md", next: "x\n" }] });
    expect(git(remote, "show", `${s.branch}:docs/x.md`)).toBe("x");
  });

  it("keeps the merge request link GitLab prints", async () => {
    const { remote, clone } = setup();
    writeFileSync(join(remote, "hooks/post-receive"), "#!/bin/sh\necho 'View merge request for hub/x:' >&2\necho '  http://gl.test/shop/product-specs/-/merge_requests/14' >&2\n", { mode: 0o755 });
    const saver = createSaver({ root: clone, identity: { name: "O", email: "o@x" } });
    const s = await saver.save({ user: "olena.k", label: "x", title: "x", build: () => [{ path: "docs/x.md", next: "x\n" }] });
    expect(s.mr).toEqual({ iid: 14, url: "http://gl.test/shop/product-specs/-/merge_requests/14" });
  });

  it("keeps its records out of the repository and across restarts", async () => {
    const { clone } = setup();
    const a = createSaver({ root: clone, identity: { name: "O", email: "o@x" }, now: () => new Date("2026-10-08T12:00:00Z") });
    await a.save({ user: "olena.k", label: "x", title: "x", build: () => [{ path: "docs/x.md", next: "x\n" }] });
    expect(git(clone, "status", "--porcelain")).toBe("");
    expect(createSaver({ root: clone, identity: { name: "O", email: "o@x" } }).list()).toHaveLength(1);
  });

  it("refuses a second change to a file while the person's first one still waits to merge", async () => {
    const { clone } = setup();
    const saver = createSaver({ root: clone, identity: { name: "O", email: "o@x" }, now: () => new Date("2026-10-08T13:00:00Z") });
    await saver.save({ user: "olena.k", label: "a", title: "a", build: () => [{ path: "docs/x.md", next: "a\n" }] });
    await expect(saver.save({ user: "olena.k", label: "b", title: "b", build: () => [{ path: "docs/x.md", next: "b\n" }] })).rejects.toThrow(Pending);
    // Another file, or another person, is fine.
    await saver.save({ user: "olena.k", label: "c", title: "c", build: () => [{ path: "docs/y.md", next: "c\n" }] });
    await saver.save({ user: "taras.m", label: "d", title: "d", build: () => [{ path: "docs/x.md", next: "d\n" }] });
  });

  it("refuses a change that changes nothing", async () => {
    const { clone } = setup();
    const saver = createSaver({ root: clone, identity: { name: "O", email: "o@x" } });
    await expect(saver.save({ user: "olena.k", label: "x", title: "x", build: () => [{ path: "docs/spec.md", next: "# Spec\n" }] })).rejects.toThrow(/nothing to save/i);
  });

  it("opens the pull request itself where push options do not (GitHub), and records it", async () => {
    const { remote, clone } = setup();
    const asked: unknown[] = [];
    const saver = createSaver({
      root: clone,
      identity: { name: "O", email: "o@x" },
      pushOptions: () => [],
      propose: async (p) => (asked.push(p), { iid: 7, url: "https://github.com/shop/product-specs/pull/7" }),
      now: () => new Date("2026-10-09T10:00:00Z"),
    });
    const s = await saver.save({ user: "olena.k", label: "x", title: "Sign off clarify", build: () => [{ path: "docs/x.md", next: "x\n" }] });
    expect(asked).toEqual([{ branch: s.branch, title: "Sign off clarify", target: "main" }]);
    expect(s.mr).toEqual({ iid: 7, url: "https://github.com/shop/product-specs/pull/7" });
    expect(git(remote, "branch", "--list", s.branch)).toContain(s.branch);
  });

  it("takes the pushed branch back when the pull request cannot be opened", async () => {
    const { remote, clone } = setup();
    const saver = createSaver({ root: clone, identity: { name: "O", email: "o@x" }, pushOptions: () => [], propose: () => Promise.reject(new Error("GitHub answered 403")) });
    await expect(saver.save({ user: "olena.k", label: "x", title: "x", build: () => [{ path: "docs/x.md", next: "x\n" }] })).rejects.toThrow(/taken back: GitHub answered 403/);
    expect(git(remote, "branch", "--list", "hub/*")).toBe("");
    expect(saver.list()).toEqual([]);
  });

  describe("when someone else's change to the same file merged first", () => {
    /** A second person's clone and saver on the same remote. */
    const other = (remote: string) => {
      const clone = tmp("hub-clone2-");
      git(clone, "clone", "-q", remote, ".");
      return createSaver({ root: clone, identity: { name: "Taras M.", email: "taras.m@example.com" }, now: () => new Date("2026-10-09T13:00:00Z") });
    };
    const signoffs = "docs/features/x/hub/signoffs.yaml";

    it("moves the save onto main once: both sign-offs are kept", async () => {
      const { remote, clone } = setup();
      const a = createSaver({ root: clone, identity: { name: "Olena K.", email: "olena.k@example.com" }, now: () => new Date("2026-10-09T12:00:00Z") });
      const b = other(remote);
      const sa = await a.save({ user: "olena.k", label: "a", title: "A", build: () => [{ path: signoffs, next: "- step: clarify\n  user: olena.k\n" }] });
      const sb = await b.save({ user: "taras.m", label: "b", title: "B", build: () => [{ path: signoffs, next: "- step: tasks\n  user: taras.m\n" }] });
      mergeOnRemote(remote, sa.branch);
      const [r] = b.refresh();
      expect(r).toMatchObject({ state: "pending", rebased: true });
      expect(r!.sha).not.toBe(sb.sha);
      const merged = git(remote, "show", `${sb.branch}:${signoffs}`);
      expect(merged).toContain("user: olena.k");
      expect(merged).toContain("user: taras.m");
      mergeOnRemote(remote, sb.branch);
      expect(b.refresh()[0]!.state).toBe("merged");
    });

    it("keeps every record whole when three leads sign one step in the same minute", async () => {
      const { remote, clone } = setup();
      const entry = (user: string) => `- step: tech-design\n  user: "${user}"\n  at: 2026-10-09T12:00:00Z\n  decision: pass\n`;
      const first = `- step: clarify\n  user: "olena.k"\n  at: 2026-10-09T11:00:00Z\n  decision: pass\n`;
      const saver = (root: string, name: string) => createSaver({ root, identity: { name, email: `${name}@example.com` }, now: () => new Date("2026-10-09T12:00:00Z") });
      const a = saver(clone, "olena.k");
      const start = await a.save({ user: "olena.k", label: "start", title: "Start", build: () => [{ path: signoffs, next: first }] });
      mergeOnRemote(remote, start.branch);
      const people = ["petro.v", "andrii.k", "sofiia.h"].map((user) => {
        const root = tmp("hub-lead-");
        git(root, "clone", "-q", remote, ".");
        return { user, s: saver(root, user) };
      });
      const sent = [];
      for (const { user, s } of people) sent.push(await s.save({ user, label: "sign", title: "Sign", build: (main) => [{ path: signoffs, next: `${main.read(signoffs)}${entry(user)}` }] }));
      mergeOnRemote(remote, sent[0]!.branch);
      people[1]!.s.refresh();
      people[2]!.s.refresh(); // moved once
      mergeOnRemote(remote, sent[1]!.branch);
      expect(people[2]!.s.refresh()[0]).toMatchObject({ state: "pending" }); // and once more, with no question to the person
      mergeOnRemote(remote, sent[2]!.branch);
      expect(`${git(remote, "show", `main:${signoffs}`)}\n`).toBe(`${first}${people.map((p) => entry(p.user)).join("")}`);
    });

    it("is merged when the host merged it in the second the hub moved it onto a newer main", async () => {
      const { remote, clone } = setup();
      const a = createSaver({ root: clone, identity: { name: "Petro V.", email: "petro.v@example.com" }, now: () => new Date("2026-10-09T12:00:00Z") });
      const b = other(remote);
      const sa = await a.save({ user: "petro.v", label: "a", title: "A", build: () => [{ path: signoffs, next: "- step: review\n  user: petro.v\n" }] });
      const sb = await b.save({ user: "taras.m", label: "b", title: "B", build: () => [{ path: signoffs, next: "- step: review\n  user: taras.m\n" }] });
      git(remote, "update-ref", "refs/heads/kept", sa.branch); // the version the host is merging
      mergeOnRemote(remote, sb.branch);
      expect(a.refresh()[0]).toMatchObject({ state: "pending", rebased: true });
      // Now main gets the entry from the earlier version, after Taras's.
      const w = tmp("hub-late-");
      git(w, "clone", "-q", remote, ".");
      const file = join(w, signoffs);
      writeFileSync(file, `${readFileSync(file, "utf8")}- step: review\n  user: petro.v\n- step: ship\n  user: taras.m\n`);
      git(w, "commit", "-qam", "late");
      git(w, "push", "-q", "origin", "main");
      expect(a.refresh()[0]!.state).toBe("merged");
      expect(git(remote, "show", `main:${signoffs}`).match(/petro\.v/g)).toHaveLength(1);
      expect(git(remote, "branch", "--list", sa.branch)).toBe("");
    });

    it("adds the first verdicts of two testers under one heading", () => {
      expect(addedTo("verdicts:\n  - { ac: AC-01 }\n", "", "verdicts:\n  - { ac: AC-02 }\n")).toBe("verdicts:\n  - { ac: AC-01 }\n  - { ac: AC-02 }\n");
      expect(addedTo("- a\n- b\n", "- a\n", "- c\n")).toBeUndefined();
    });

    it("asks the person when the same lines changed, and keeps their version or drops the save", async () => {
      const { remote, clone } = setup();
      const a = createSaver({ root: clone, identity: { name: "Olena K.", email: "olena.k@example.com" }, now: () => new Date("2026-10-09T12:00:00Z") });
      const b = other(remote);
      const sa = await a.save({ user: "olena.k", label: "a", title: "A", build: () => [{ path: "docs/spec.md", next: "# Spec by Olena\n" }] });
      const sb = await b.save({ user: "taras.m", label: "b", title: "B", build: () => [{ path: "docs/spec.md", next: "# Spec by Taras\n" }] });
      mergeOnRemote(remote, sa.branch);
      expect(b.refresh()[0]).toMatchObject({ state: "conflict", conflict: ["docs/spec.md"] });
      const kept = await b.resolve(sb.branch, "mine");
      expect(kept).toMatchObject({ state: "pending", rebased: true });
      expect(git(remote, "show", `${sb.branch}:docs/spec.md`)).toBe("# Spec by Taras");
      expect(git(remote, "merge-base", "--is-ancestor", "main", sb.branch)).toBe("");

      // Again, and this time the newer one wins.
      const sc = await a.save({ user: "olena.k", label: "c", title: "C", build: () => [{ path: "docs/spec.md", next: "# Spec, third\n" }] });
      mergeOnRemote(remote, sb.branch);
      expect(a.refresh().find((x) => x.branch === sc.branch)).toMatchObject({ state: "conflict" });
      expect(await a.resolve(sc.branch, "newer")).toBeUndefined();
      expect(git(remote, "branch", "--list", sc.branch)).toBe("");
      expect(a.list().find((x) => x.branch === sc.branch)).toBeUndefined();
      await expect(a.resolve(sc.branch, "mine")).rejects.toThrow(/does not wait/);
    });
  });

  it("queues a save made while the host cannot be reached, and sends it once it can", async () => {
    const { remote, clone } = setup();
    const saver = createSaver({ root: clone, identity: { name: "O", email: "o@x" }, now: () => new Date("2026-10-09T14:00:00Z") });
    git(clone, "remote", "set-url", "origin", join(tmpdir(), "hub-no-such-remote"));
    const s = await saver.save({ user: "olena.k", label: "offline", title: "Offline", build: () => [{ path: "docs/x.md", next: "x\n" }] });
    expect(s.state).toBe("queued");
    // A second save of the same file waits for the first, offline too.
    await expect(saver.save({ user: "olena.k", label: "again", title: "Again", build: () => [{ path: "docs/x.md", next: "y\n" }] })).rejects.toThrow(Pending);
    expect((await saver.sendQueued())[0]!.state).toBe("queued");
    git(clone, "remote", "set-url", "origin", remote);
    expect((await saver.sendQueued())[0]!.state).toBe("pending");
    expect(git(remote, "show", `${s.branch}:docs/x.md`)).toBe("x");
  });

  it("says a queued save waits for the person's key when the host answers but does not accept it", async () => {
    const { remote, clone } = setup();
    // In its own process: git runs synchronously here.
    const host = spawn(process.execPath, ["-e", 'require("http").createServer((q,r)=>{r.writeHead(401,{"WWW-Authenticate":"Basic realm=\\"GitLab\\""});r.end()}).listen(0,"127.0.0.1",function(){console.log(this.address().port)})'], { stdio: ["ignore", "pipe", "inherit"] });
    try {
      const port = await new Promise<string>((ok) => host.stdout.once("data", (b: Buffer) => ok(String(b).trim())));
      const saver = createSaver({ root: clone, identity: { name: "O", email: "o@x" }, env: { ...env, GIT_CONFIG_NOSYSTEM: "1" } });
      git(clone, "remote", "set-url", "origin", `http://127.0.0.1:${port}/a.git`);
      const s = await saver.save({ user: "olena.k", label: "key", title: "Key", build: () => [{ path: "docs/x.md", next: "x\n" }] });
      expect(s).toMatchObject({ state: "queued", waits: "key" });
      git(clone, "remote", "set-url", "origin", join(tmpdir(), "hub-no-such-remote"));
      expect((await saver.sendQueued())[0]!.waits).toBeUndefined();
      git(clone, "remote", "set-url", "origin", remote);
      expect((await saver.sendQueued())[0]).toMatchObject({ state: "pending" });
    } finally {
      host.kill();
    }
  });

  it("nudges only pending saves older than a minute and a half", async () => {
    const { clone } = setup();
    let clock = new Date("2026-10-09T15:00:00Z");
    const nudged: string[] = [];
    const saver = createSaver({ root: clone, identity: { name: "O", email: "o@x" }, now: () => clock, propose: async () => ({ iid: 4, url: "u" }), nudge: async (s) => void nudged.push(s.branch) });
    const s = await saver.save({ user: "olena.k", label: "x", title: "x", build: () => [{ path: "docs/x.md", next: "x\n" }] });
    await saver.nudge();
    expect(nudged).toEqual([]);
    clock = new Date("2026-10-09T15:02:00Z");
    await saver.nudge();
    expect(nudged).toEqual([s.branch]);
  });

  it("asks GitLab for a merge request that merges itself", () => {
    expect(gitlabPushOptions("Sign off clarify", "main")).toEqual([
      "-o", "merge_request.create",
      "-o", "merge_request.target=main",
      "-o", "merge_request.merge_when_pipeline_succeeds",
      "-o", "merge_request.remove_source_branch",
      "-o", "merge_request.title=Sign off clarify",
    ]);
  });
});
