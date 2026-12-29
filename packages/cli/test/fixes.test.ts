import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { detectFeature } from "@sdlc-hub/core";
import { fixtures, materialize } from "@sdlc-hub/fixtures";
import { openProject } from "@sdlc-hub/git";
import type { ActionContext } from "@sdlc-hub/server";
import { actionHandler } from "../src/actions.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x" };
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/** The demo project with its remote, and petro.v's clone of web-admin on tasks-issues, where BUG-0014 is his to fix. */
function project() {
  const dir = mkdtempSync(join(tmpdir(), "hub-fixes-"));
  temp.push(dir);
  const { root } = materialize(fixtures["demo"]!, dir);
  const specs = join(dir, "specs.git");
  git(dir, "clone", "-q", "--bare", root, specs);
  git(root, "remote", "add", "origin", specs);
  git(root, "fetch", "-q", "origin");
  const opened = openProject(root);
  const repo = opened.project!.config.teams.find((t) => t.id === "web")!.repo.split("/").pop()!;
  const clone = join(dirname(root), repo);
  rmSync(clone, { recursive: true, force: true });
  const remote = join(dir, "web.git");
  git(dir, "init", "-q", "--bare", "-b", "main", remote);
  git(dir, "clone", "-q", remote, clone);
  git(clone, "checkout", "-q", "-b", "main");
  writeFileSync(join(clone, "form.js"), "blank\n");
  git(clone, "add", ".");
  git(clone, "commit", "-q", "-m", "form");
  git(clone, "push", "-q", "-u", "origin", "main");
  git(clone, "checkout", "-q", "-b", "feat/tasks-issues");
  const seen: string[] = [];
  const ctx: ActionContext = { project: opened.project!, specs: opened.view.specs, state: (slug) => detectFeature(opened.project!, opened.view, slug), emit: (e) => seen.push(e) };
  const handler = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }), pushOptions: () => [], fix: () => ({ pushOptions: () => [] }) });
  return { dir, specs, remote, clone, ctx, handler, seen };
}
const body = { slug: "tasks-issues", message: "fix: an inline error on 403 (BUG-0014)", files: ["form.js"], bugs: ["BUG-0014"], merge: true };

describe("sending a fix from the site", () => {
  it("sends it, and moves the bug to retest only when the team's main has it", async () => {
    const { clone, remote, specs, ctx, handler } = project();
    writeFileSync(join(clone, "form.js"), "inline error\n");
    expect((await handler.handle("GET", "/fix", "petro.v", { slug: "tasks-issues" }, ctx)).body).toMatchObject({ files: [{ path: "form.js", isNew: false }], commits: [] });
    const r = await handler.handle("POST", "/fix", "petro.v", body, ctx);
    expect(r, JSON.stringify(r)).toMatchObject({ status: 200 });
    // On its way: the bug stays as it is.
    expect((await handler.handle("GET", "/fix", "petro.v", { slug: "tasks-issues" }, ctx)).body).toMatchObject({ files: [], head: git(clone, "rev-parse", "HEAD").slice(0, 7), sent: { state: "pending", bugs: ["BUG-0014"], title: body.message } });
    expect(git(specs, "branch", "--list", "hub/*")).toBe("");
    // The host merges it.
    git(clone, "push", "-q", "origin", "HEAD:main");
    expect((await handler.handle("GET", "/fix", "petro.v", { slug: "tasks-issues" }, ctx)).body).toMatchObject({ commits: [], sent: { state: "merged" } });
    const branch = git(specs, "for-each-ref", "--format=%(refname:short)", "refs/heads/hub/");
    expect(branch).toMatch(/^hub\/petro\.v\/bug-/);
    expect(git(specs, "show", `${branch}:docs/features/tasks-issues/hub/bugs/BUG-0014.md`)).toContain("status: retest");
    // Looked at again: nothing is saved twice.
    await handler.settle();
    expect(git(specs, "for-each-ref", "--format=%(refname:short)", "refs/heads/hub/")).toBe(branch);
    expect(git(remote, "log", "-1", "--format=%an", "main")).toBe("petro.v");
  });

  it("moves it on without a page open", async () => {
    const { clone, specs, ctx, handler } = project();
    writeFileSync(join(clone, "form.js"), "inline error\n");
    await handler.handle("POST", "/fix", "petro.v", body, ctx);
    git(clone, "push", "-q", "origin", "HEAD:main");
    await handler.settle();
    expect(git(specs, "for-each-ref", "--format=%(refname:short)", "refs/heads/hub/")).toMatch(/bug-/);
  });

  it("is for a developer of the team, for the team's open bugs", async () => {
    const { clone, ctx, handler } = project();
    writeFileSync(join(clone, "form.js"), "inline error\n");
    expect((await handler.handle("POST", "/fix", "iryna.s", body, ctx)).status).toBe(403);
    expect((await handler.handle("POST", "/fix", "petro.v", { ...body, bugs: ["BUG-0012"] }, ctx)).status).toBe(400);
    expect((await handler.handle("POST", "/fix", "petro.v", { ...body, bugs: [] }, ctx)).status).toBe(400);
    expect((await handler.handle("POST", "/fix", "petro.v", { ...body, files: "form.js" }, ctx)).status).toBe(400);
    expect((await handler.handle("POST", "/fix", "petro.v", { ...body, slug: "../x" }, ctx)).status).toBe(404);
    expect(git(clone, "status", "--porcelain")).toBe("M form.js");
  });
});
