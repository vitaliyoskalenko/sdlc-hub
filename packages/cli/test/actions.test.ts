import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { detectFeature, parseConfig, parseSignoffs } from "@sdlc-hub/core";
import { fixtures, materialize } from "@sdlc-hub/fixtures";
import { openProject } from "@sdlc-hub/git";
import type { ActionContext } from "@sdlc-hub/server";
import { createSaver } from "@sdlc-hub/save";
import { actionHandler } from "../src/actions.ts";
import { addDemoRemote, demoHost } from "../src/demo-host.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

/** The demo project with a bare remote as origin, as a person's clone would have. */
function project() {
  const dir = mkdtempSync(join(tmpdir(), "hub-act-"));
  temp.push(dir);
  const fixture = fixtures["demo"]!;
  const { root } = materialize(fixture, dir);
  const remote = join(dir, "remote.git");
  git(dir, "clone", "-q", "--bare", root, remote);
  git(root, "remote", "add", "origin", remote);
  git(root, "fetch", "-q", "origin");
  const opened = openProject(root, { now: fixture.now });
  const ctx: ActionContext = { project: opened.project!, specs: opened.view.specs, state: (slug) => detectFeature(opened.project!, opened.view, slug), emit: () => undefined };
  const handler = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }), pushOptions: () => [], now: () => new Date("2026-10-08T10:00:00Z") });
  return { root, remote, ctx, handler };
}

describe("sign-off and return from the site", () => {
  it("pushes the PO's sign-off of clarify as a save branch, pending", async () => {
    const { remote, ctx, handler } = project();
    const r = await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctx);
    expect(r.status).toBe(202);
    const save = (r.body as { save: { branch: string; state: string; meta: Record<string, string> } }).save;
    expect(save).toMatchObject({ state: "pending", meta: { kind: "signoff", slug: "returns-portal", step: "clarify", decision: "pass" } });
    const entries = parseSignoffs(git(remote, "show", `${save.branch}:docs/features/returns-portal/hub/signoffs.yaml`), "s").value!;
    expect(entries.at(-1)).toMatchObject({ step: "clarify", user: "olena.k", decision: "pass", file: "docs/features/returns-portal/spec.md" });
    const list = await handler.handle("GET", "/saves", "olena.k", null, ctx);
    expect((list.body as { saves: unknown[] }).saves).toHaveLength(1);
    expect(((await handler.handle("GET", "/saves", "maksym.d", null, ctx)).body as { saves: unknown[] }).saves).toHaveLength(0);
  });

  it("refuses, before pushing, a sign-off the guard would refuse, with its reason", async () => {
    const { remote, ctx, handler } = project();
    const r = await handler.handle("POST", "/signoff", "maksym.d", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctx);
    expect(r.status).toBe(403);
    expect(r.body).toMatchObject({ findings: [{ reason: expect.stringMatching(/clarify is signed by PO/) }] });
    expect(git(remote, "branch", "--list", "hub/*")).toBe("");
  });

  it("in advisory mode lets a save outside the person's role go ahead, with the guard's warnings", async () => {
    const { root, ctx, handler } = project();
    // The admin set advisory mode on main of the remote.
    const config = git(root, "show", "origin/main:.hub/config.yaml");
    const w = mkdtempSync(join(tmpdir(), "hub-act-admin-"));
    temp.push(w);
    git(w, "clone", "-q", git(root, "remote", "get-url", "origin"), ".");
    execFileSync("sh", ["-c", `printf '%s' "$0" > .hub/config.yaml`, `${config}\nguard:\n  mode: advisory\n`], { cwd: w });
    git(w, "-c", "user.name=a", "-c", "user.email=a@x", "commit", "-qam", "advisory");
    git(w, "push", "-q", "origin", "main");
    const r = await handler.handle("POST", "/bug", "daria.l", { slug: "tasks-issues", bug: { title: "Counter stays", team: "web", severity: "low" } }, ctx);
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(r.body).toMatchObject({ save: { state: "pending", warnings: [{ user: "daria.l", reason: expect.stringMatching(/No role of daria.l/) }] } });
  });

  it("saves the admin's Settings to config.yaml, and refuses them from anyone else", async () => {
    const { remote, ctx, handler } = project();
    const r = await handler.handle("POST", "/settings", "nazar.t", { edit: { guard: { mode: "advisory", checks: { members: false } }, headless: true } }, ctx);
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    const branch = (r.body as { save: { branch: string } }).save.branch;
    const config = git(remote, "show", `${branch}:.hub/config.yaml`);
    expect(config.split("\n").slice(0, 2)).toEqual(git(remote, "show", "main:.hub/config.yaml").split("\n").slice(0, 2));
    expect(parseConfig(config, "c").value).toMatchObject({ guard: { mode: "advisory", checks: { members: false } }, headless: { enabled: true } });
    expect((await handler.handle("POST", "/settings", "olena.k", { edit: { headless: true } }, ctx)).status).toBe(403);
    expect((await handler.handle("POST", "/settings", "nazar.t", { edit: { teams: [] } }, ctx)).status).toBe(400);
  });

  it("adds a team to config.yaml from Settings, for the admin only", async () => {
    const { remote, ctx, handler } = project();
    const r = await handler.handle("POST", "/settings", "nazar.t", { edit: { addTeam: { name: "Desktop", repo: "desktop-app", kind: "desktop" } } }, ctx);
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    const branch = (r.body as { save: { branch: string } }).save.branch;
    expect(parseConfig(git(remote, "show", `${branch}:.hub/config.yaml`), "c").value?.teams.at(-1)).toMatchObject({ id: "desktop", repo: "shop/desktop-app", kind: "desktop" });
    expect((await handler.handle("POST", "/settings", "taras.m", { edit: { addTeam: { name: "X", repo: "x", kind: "web" } } }, ctx)).status).toBe(403);
  });

  it("resolves only a save of the person's own that waits for a decision", async () => {
    const { ctx, handler } = project();
    expect((await handler.handle("POST", "/resolve", "olena.k", { branch: "hub/olena.k/x", choice: "maybe" }, ctx)).status).toBe(400);
    expect((await handler.handle("POST", "/resolve", "olena.k", { branch: "hub/olena.k/x", choice: "mine" }, ctx)).status).toBe(404);
  });

  it("saves nothing while the site runs a hub older than the repository's, and says why", async () => {
    const { ctx, root } = project();
    const handler = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }), pushOptions: () => [], hubBehind: () => "This site runs hub 0.6.0, and product-specs has hub 0.7.0." });
    const list = await handler.handle("GET", "/saves", "olena.k", null, ctx);
    expect(list.body).toMatchObject({ enabled: false, why: expect.stringContaining("0.7.0") });
    const r = await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctx);
    expect(r).toMatchObject({ status: 409, body: { error: expect.stringContaining("0.7.0") } });
  });

  it("pulls main when a page asks, even while it saves nothing; without a pull it says so", async () => {
    const { ctx, root } = project();
    let pulls = 0;
    const pull = async () => (pulls++, { result: "current" });
    const handler = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }), pull, hubBehind: () => "This site runs hub 0.6.0, and product-specs has hub 0.7.0." });
    expect(await handler.handle("POST", "/pull", "olena.k", {}, ctx)).toEqual({ status: 200, body: { result: "current" } });
    expect(pulls).toBe(1);
    const none = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }) });
    expect(await none.handle("POST", "/pull", "olena.k", {}, ctx)).toEqual({ status: 200, body: { result: "off" } });
  });

  it("records a return with its reason", async () => {
    const { remote, ctx, handler } = project();
    const r = await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "return", reason: "AC-03 needs a time limit" }, ctx);
    expect(r.status).toBe(202);
    const branch = (r.body as { save: { branch: string } }).save.branch;
    expect(parseSignoffs(git(remote, "show", `${branch}:docs/features/returns-portal/hub/signoffs.yaml`), "s").value!.at(-1)).toMatchObject({ decision: "return", reason: "AC-03 needs a time limit", cycle: 1 });
  });

  it("refuses a step that does not wait for a sign-off, a second save of the same, and bad input", async () => {
    const { ctx, handler } = project();
    expect((await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "epic", decision: "pass" }, ctx)).status).toBe(409);
    expect((await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctx)).status).toBe(202);
    expect((await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctx)).status).toBe(409);
    expect((await handler.handle("POST", "/signoff", "olena.k", { slug: "../x", step: "clarify", decision: "pass" }, ctx)).status).toBe(400);
    expect((await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "return", reason: "" }, ctx)).status).toBe(400);
    expect((await handler.handle("POST", "/nope", "olena.k", {}, ctx)).status).toBe(404);
  });

  it("does not sign off again what main has already, while the checkout is behind", async () => {
    const { root, remote, ctx, handler } = project();
    const r = await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctx);
    const branch = (r.body as { save: { branch: string } }).save.branch;
    // The host merges it, and the stage's spec the person still has in the checkout is on main too.
    const host = mkdtempSync(join(tmpdir(), "hub-act-host-"));
    temp.push(host);
    git(host, "clone", "-q", remote, ".");
    git(host, "fetch", "-q", "origin", branch);
    git(host, "-c", "user.name=h", "-c", "user.email=h@x", "merge", "-q", "--no-ff", "-m", "merge", "FETCH_HEAD");
    git(host, "push", "-q", "origin", "HEAD:main");
    const opened = () => openProject(root);
    const step = () => detectFeature(opened().project!, opened().view, "returns-portal").steps.find((s) => s.id === "clarify")!.status;
    expect(step()).not.toBe("done");
    // Signed again before the checkout has the newer main: main has it already.
    const again = await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctx);
    expect(again).toMatchObject({ status: 409, body: { error: expect.stringMatching(/main has your sign-off of clarify already/) } });
    expect(git(remote, "branch", "--list", "hub/*")).toBe(branch);
  });

  it("brings the checkout to main when the site sees its save merge", async () => {
    const { root, remote, ctx, handler } = project();
    const r = await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctx);
    const branch = (r.body as { save: { branch: string } }).save.branch;
    expect(((await handler.handle("GET", "/saves", "olena.k", null, ctx)).body as { saves: { state: string }[] }).saves[0]!.state).toBe("pending");
    const host = mkdtempSync(join(tmpdir(), "hub-act-host-"));
    temp.push(host);
    git(host, "clone", "-q", remote, ".");
    git(host, "fetch", "-q", "origin", branch);
    git(host, "-c", "user.name=h", "-c", "user.email=h@x", "merge", "-q", "--no-ff", "-m", "merge", "FETCH_HEAD");
    git(host, "push", "-q", "origin", "HEAD:main");
    expect(((await handler.handle("GET", "/saves", "olena.k", null, ctx)).body as { saves: { state: string }[] }).saves[0]!.state).toBe("merged");
    expect(git(root, "rev-parse", "HEAD")).toBe(git(remote, "rev-parse", "main"));
    const opened = openProject(root);
    expect(detectFeature(opened.project!, opened.view, "returns-portal").steps.find((s) => s.id === "clarify")!.status).toBe("done");
  });
});

describe("the lead's check of a developer's task", () => {
  it("lets the lead accept a done task; refuses the developer, a task not done yet, and a check again before a return", async () => {
    const { remote, ctx, handler } = project();
    const post = (user: string, body: object) => handler.handle("POST", "/task-check", user, { slug: "bulk-order-export", team: "backend", ...body }, ctx);
    const ok = await post("taras.m", { task: "T1", decision: "accept" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(202);
    const branch = (ok.body as { save: { branch: string } }).save.branch;
    expect(git(remote, "show", `${branch}:docs/features/bulk-order-export/hub/task-checks.yaml`)).toMatch(/^- \{ team: backend, task: "T1", user: "taras.m", at: .*, decision: accept \}$/);
    expect(await post("oleh.b", { task: "T1", decision: "accept" })).toMatchObject({ status: 403, body: { findings: [{ reason: "The lead of backend checks backend T1; oleh.b is not that lead" }] } });
    expect(await post("taras.m", { task: "T2", decision: "accept" })).toMatchObject({ status: 409, body: { error: "backend T2 is not done yet" } });
    expect(await post("oleh.b", { task: "T1", decision: "ready" })).toMatchObject({ status: 409, body: { error: "backend T1 was not returned to you" } });
    expect((await post("taras.m", { task: "T1", decision: "return" })).status).toBe(400);
  });
});

describe("the lead gives a task to a developer from the site", () => {
  it("saves the lead's choice; refuses the developer, someone of another team, and no change", async () => {
    const { remote, ctx, handler } = project();
    const post = (user: string, body: object) => handler.handle("POST", "/assign", user, { slug: "bulk-order-export", team: "backend", ...body }, ctx);
    const ok = await post("taras.m", { task: "T3", owner: "oleh.b" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(202);
    const branch = (ok.body as { save: { branch: string } }).save.branch;
    expect(git(remote, "show", `${branch}:docs/features/bulk-order-export/hub/assignments.yaml`)).toMatch(/^- \{ team: backend, task: "T3", owner: "oleh.b", user: "taras.m", at: .* \}$/);
    expect(await post("oleh.b", { task: "T4", owner: "oleh.b" })).toMatchObject({ status: 403, body: { findings: [{ reason: "The lead of backend gives out backend T4; oleh.b is not that lead" }] } });
    expect(await post("taras.m", { task: "T4", owner: "petro.v" })).toMatchObject({ status: 403 });
    expect(await post("taras.m", { task: "T4", owner: "taras.m" })).toMatchObject({ status: 409, body: { error: "backend T4 is the lead's already" } });
    expect((await post("taras.m", { task: "T9", owner: "oleh.b" })).status).toBe(404);
  });

  it("gives a whole step of Engineering to a developer of the team, not implement, and only from the lead", async () => {
    const { remote, ctx, handler } = project();
    const post = (user: string, body: object) => handler.handle("POST", "/assign", user, { slug: "order-webhooks", team: "backend", ...body }, ctx);
    const ok = await post("taras.m", { step: "tech-design", owner: "oleh.b" });
    expect(ok.status, JSON.stringify(ok.body)).toBe(202);
    const branch = (ok.body as { save: { branch: string } }).save.branch;
    expect(git(remote, "show", `${branch}:docs/features/order-webhooks/hub/assignments.yaml`)).toMatch(/^- \{ team: backend, step: tech-design, owner: "oleh.b", user: "taras.m", at: .* \}$/);
    expect(await post("taras.m", { step: "implement", owner: "oleh.b" })).toMatchObject({ status: 400, body: { error: "implement is given out task by task, on the Tasks screen" } });
    expect(await post("oleh.b", { step: "data-model", owner: "oleh.b" })).toMatchObject({ status: 403 });
    expect(await post("taras.m", { step: "data-model", owner: null })).toMatchObject({ status: 409 });
  });
});

describe("signing a step whose result is only in a clone", () => {
  it("is refused until the feature's branch is pushed", async () => {
    const { root, handler } = project();
    // Taras ran tech-design of order-webhooks in his clone of backend and did not push it.
    const backend = join(root, "..", "backend");
    git(join(root, ".."), "init", "-q", "-b", "main", backend);
    git(backend, "-c", "user.name=t", "-c", "user.email=t@x", "commit", "-q", "--allow-empty", "-m", "seed");
    git(backend, "checkout", "-q", "-b", "feat/order-webhooks");
    for (const [p, t] of [["sad.md", "# SAD\n"], ["adr/0001-outbox-for-webhooks.md", "# ADR\n"], ["_sequences-log.md", "x\n"]] as const) {
      mkdirSync(join(backend, "docs/features/order-webhooks", p, ".."), { recursive: true });
      writeFileSync(join(backend, "docs/features/order-webhooks", p), t);
    }
    git(backend, "add", "-A");
    git(backend, "-c", "user.name=t", "-c", "user.email=t@x", "commit", "-q", "-m", "design");
    const opened = openProject(root);
    const ctx: ActionContext = { project: opened.project!, specs: opened.view.specs, state: (slug) => detectFeature(opened.project!, opened.view, slug), emit: () => undefined };
    expect(ctx.state("order-webhooks")!.steps.find((s) => s.id === "tech-design")).toMatchObject({ status: "signoff", source: "local-clone" });
    expect(await handler.handle("POST", "/signoff", "taras.m", { slug: "order-webhooks", step: "tech-design", decision: "pass" }, ctx)).toMatchObject({
      status: 409,
      body: { error: "tech-design of order-webhooks is only in a clone of the team's repository: push feat/order-webhooks first, so the others see what you sign off" },
    });
  });
});

describe("pushing the feature's branch from the site", () => {
  it("is for a developer of a team, from their clone, and says why when there is nothing to push", async () => {
    const { ctx, handler } = project();
    expect(await handler.handle("POST", "/push", "olena.k", { slug: "order-webhooks" }, ctx)).toMatchObject({ status: 403 });
    expect(await handler.handle("POST", "/push", "oleh.b", { slug: "order-webhooks" }, ctx)).toMatchObject({ status: 409, body: { error: "There is no clone of backend beside product-specs" } });
    expect((await handler.handle("POST", "/push", "oleh.b", { slug: "../x" }, ctx)).status).toBe(400);
  });
});

describe("QA and release from the site", () => {
  const post = (path: string, user: string, body: object) => {
    const { remote, ctx, handler } = project();
    return handler.handle("POST", path, user, body, ctx).then((r) => ({ ...r, remote }));
  };
  const saved = (r: { status: number; body: unknown }) => {
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    return (r.body as { save: { branch: string } }).save.branch;
  };
  it("records QA's verdicts in hub/verification.yaml", async () => {
    const r = await post("/verdicts", "iryna.s", { slug: "tasks-issues", verdicts: [{ ac: "AC-04", platform: "ios", verdict: "fail", bugs: ["BUG-0012"] }] });
    expect(git(r.remote, "show", `${saved(r)}:docs/features/tasks-issues/hub/verification.yaml`)).toContain("{ ac: AC-04, platform: ios, verdict: fail, bugs: [BUG-0012]");
  });
  it("refuses QA's sign-off of verify while a criterion has no passing verdict", async () => {
    const r = await post("/signoff", "iryna.s", { slug: "tasks-issues", step: "verify", decision: "pass" });
    expect(r.status).toBe(409);
    expect((r.body as { error: string }).error).toMatch(/Not every criterion passes yet: AC-04 on web: fail/);
  });
  it("lets the owning team change a bug's status, and refuses another team", async () => {
    saved(await post("/bug-edit", "taras.m", { slug: "tasks-issues", id: "BUG-0012", edit: { status: "fixing" } }));
    expect((await post("/bug-edit", "taras.m", { slug: "tasks-issues", id: "BUG-0012", edit: { status: "retest" } })).status).toBe(409); // already so
    expect((await post("/bug-edit", "petro.v", { slug: "tasks-issues", id: "BUG-0012", edit: { status: "closed" } })).status).toBe(403);
  });
  it("files QA's bug from the site", async () => {
    saved(await post("/bug", "iryna.s", { slug: "tasks-issues", bug: { title: "Counter stays", team: "web", severity: "medium", ac: "AC-05", platforms: ["web"] } }));
    expect((await post("/bug", "iryna.s", { slug: "tasks-issues", bug: { title: "x", team: "web", severity: "low", platforms: ["web]\nx: [y"] } })).status).toBe(400);
  });
  it("records Ops' staging check and the PM's go, and refuses them the other way round", async () => {
    const smoke = await post("/release", "bohdan.r", { slug: "tasks-issues", edit: { kind: "smoke", value: "passed" } });
    expect(git(smoke.remote, "show", `${saved(smoke)}:docs/features/tasks-issues/hub/release.yaml`)).toMatch(/smoke: passed/);
    saved(await post("/release", "maksym.d", { slug: "tasks-issues", edit: { kind: "go", value: "go" } }));
    expect((await post("/release", "bohdan.r", { slug: "tasks-issues", edit: { kind: "go", value: "go" } })).status).toBe(403);
    expect((await post("/release", "bohdan.r", { slug: "tasks-issues", edit: { kind: "launch" } })).status).toBe(400);
  }, 30_000);
});

describe("validation from the site", () => {
  const withHeadless = (enabled: boolean) => {
    const { root, remote, ctx } = project();
    const runs: string[] = [];
    const handler = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }), pushOptions: () => [], headless: async (_cwd, prompt) => (runs.push(prompt), { ok: true, text: "## spec.md\nConsistent." }) });
    const config = { ...ctx.project.config, headless: { enabled } };
    return { remote, runs, handler, ctx: { ...ctx, project: { ...ctx.project, config } } };
  };
  it("runs the PO's read-only validation when the admin turned headless runs on, and saves nothing", async () => {
    const { remote, runs, handler, ctx } = withHeadless(true);
    const r = await handler.handle("POST", "/validate", "olena.k", { slug: "tasks-issues" }, ctx);
    expect(r).toEqual({ status: 200, body: { report: "## spec.md\nConsistent." } });
    expect(runs).toEqual(["/hub:validate tasks-issues"]);
    expect(git(remote, "branch", "--list", "hub/*")).toBe("");
    // The person saves the report: a new file in hub/validation/.
    const saved = await handler.handle("POST", "/validation", "olena.k", { slug: "tasks-issues", report: "## spec.md\nConsistent." }, ctx);
    expect(saved.status).toBe(202);
  });
  it("is refused while headless runs are off, and to people who do not validate", async () => {
    const off = withHeadless(false);
    expect((await off.handler.handle("POST", "/validate", "olena.k", { slug: "tasks-issues" }, off.ctx)).status).toBe(409);
    const on = withHeadless(true);
    expect((await on.handler.handle("POST", "/validate", "iryna.s", { slug: "tasks-issues" }, on.ctx)).status).toBe(403);
    expect(on.runs).toEqual([]);
  });
});

describe("People and roles from the site", () => {
  it("saves the admin's new person in roles.yaml as a branch", async () => {
    const { remote, ctx, handler } = project();
    const r = await handler.handle("POST", "/person", "nazar.t", { kind: "set", person: { user: "anna.b", name: "Anna B.", roles: ["qa"], os: "windows", assistant: "claude" } }, ctx);
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    const branch = (r.body as { save: { branch: string; meta: Record<string, string> } }).save;
    expect(branch.meta).toEqual({ kind: "person", person: "anna.b", action: "add" });
    expect(git(remote, "show", `${branch.branch}:.hub/roles.yaml`)).toContain("user: anna.b");
  });
  it("refuses anyone but the admin, and a bad person, before pushing", async () => {
    const { remote, ctx, handler } = project();
    const pm = await handler.handle("POST", "/person", "maksym.d", { kind: "remove", user: "bohdan.r" }, ctx);
    expect(pm.status).toBe(403);
    expect(pm.body).toMatchObject({ findings: [{ reason: expect.stringMatching(/No role of maksym\.d/) }] });
    expect((await handler.handle("POST", "/person", "nazar.t", { kind: "set", person: { user: "x", name: "X", roles: ["boss"] } }, ctx)).status).toBe(400);
    expect((await handler.handle("POST", "/person", "nazar.t", { kind: "set", person: { user: "x" } }, ctx)).status).toBe(400);
    expect((await handler.handle("POST", "/person", "nazar.t", { kind: "drop" }, ctx)).status).toBe(400);
    expect(git(remote, "branch", "--list", "hub/*")).toBe("");
  });
});

describe("the demo's stand-in for the git host", () => {
  it("merges a save that hub-guard passes, and the feature moves on", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-demohost-"));
    temp.push(dir);
    const fixture = fixtures["demo"]!;
    const { root } = materialize(fixture, dir);
    const remote = addDemoRemote(root);
    const host = demoHost({ root, remote, delayMs: 0 });
    const handler = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }), pushOptions: () => [], afterPush: host.afterPush, now: () => new Date("2026-10-08T10:00:00Z") });
    const ctxNow = () => {
      const opened = openProject(root, { now: fixture.now });
      return { project: opened.project!, specs: opened.view.specs, state: (slug: string) => detectFeature(opened.project!, opened.view, slug), emit: () => undefined } satisfies ActionContext;
    };
    expect(ctxNow().state("returns-portal")!.current).toBe("clarify");
    expect((await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctxNow())).status).toBe(202);
    await host.idle();
    expect(ctxNow().state("returns-portal")!.steps.find((s) => s.id === "clarify")!.status).toBe("done");
    const saves = (await handler.handle("GET", "/saves", "olena.k", null, ctxNow())).body as { saves: { state: string }[] };
    expect(saves.saves[0]!.state).toBe("merged");
    expect(git(remote, "branch", "--list", "hub/*")).toBe("");
  });

  it("refuses the epic sign-off until feature.yaml names the teams and their leads", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-demohost-"));
    temp.push(dir);
    const fixture = fixtures["demo"]!;
    const { root } = materialize(fixture, dir);
    const remote = addDemoRemote(root);
    const host = demoHost({ root, remote, delayMs: 0 });
    const handler = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }), pushOptions: () => [], afterPush: host.afterPush, now: () => new Date("2026-10-08T10:00:00Z") });
    const ctxNow = () => {
      const opened = openProject(root, { now: fixture.now });
      return { project: opened.project!, specs: opened.view.specs, state: (slug: string) => detectFeature(opened.project!, opened.view, slug), emit: () => undefined } satisfies ActionContext;
    };
    expect((await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctxNow())).status).toBe(202);
    await host.idle();
    const feature = git(root, "show", "HEAD:docs/features/returns-portal/hub/feature.yaml");
    expect(feature).not.toMatch(/^teams:/m);
    const early = await handler.handle("POST", "/signoff", "maksym.d", { slug: "returns-portal", step: "epic", decision: "pass" }, ctxNow());
    expect(early).toMatchObject({ status: 409, body: { error: expect.stringMatching(/Name the teams and their leads first/) } });
    expect((await handler.handle("POST", "/details", "maksym.d", { slug: "returns-portal", edit: { teams: { backend: { lead: "taras.m" } } } }, ctxNow())).status).toBe(202);
    await host.idle();
    expect((await handler.handle("POST", "/signoff", "maksym.d", { slug: "returns-portal", step: "epic", decision: "pass" }, ctxNow())).status).toBe(202);
  });

  it("the PO answers an open question of the spec; clarify stays signed, with the spec as it is now", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-demohost-"));
    temp.push(dir);
    const fixture = fixtures["demo"]!;
    const { root } = materialize(fixture, dir);
    const remote = addDemoRemote(root);
    const host = demoHost({ root, remote, delayMs: 0 });
    const handler = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }), pushOptions: () => [], afterPush: host.afterPush, now: () => new Date("2026-10-08T10:00:00Z") });
    const ctxNow = () => {
      const opened = openProject(root, { now: fixture.now });
      return { project: opened.project!, specs: opened.view.specs, state: (slug: string) => detectFeature(opened.project!, opened.view, slug), emit: () => undefined } satisfies ActionContext;
    };
    expect((await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctxNow())).status).toBe(202);
    await host.idle();
    expect((await handler.handle("POST", "/answer", "taras.m", { slug: "returns-portal", n: 1, answer: "The shop pays" }, ctxNow())).status).toBe(403);
    const r = await handler.handle("POST", "/answer", "olena.k", { slug: "returns-portal", n: 1, answer: "The shop pays, as for a fault" }, ctxNow());
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    await host.idle();
    const s = ctxNow().state("returns-portal")!;
    expect(s.questions.find((q) => q.n === 1)).toMatchObject({ open: false, answer: "The shop pays, as for a fault" });
    expect(s.steps.find((x) => x.id === "clarify")).toMatchObject({ status: "done" });
    expect(s.steps.find((x) => x.id === "clarify")!.stale).toBeUndefined();
  });

  it("records a refusal in hub-state and deletes the branch, and the site sees why", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hub-demohost-"));
    temp.push(dir);
    const { root } = materialize(fixtures["demo"]!, dir);
    const remote = addDemoRemote(root);
    const host = demoHost({ root, remote, delayMs: 0, now: () => "2026-10-08T10:01:00Z" });
    // A save that skipped the site's own check, as an older hub might push.
    const saver = createSaver({ root, identity: { name: "olena.k", email: "olena.k@example.com" }, pushOptions: () => [] });
    host.afterPush(await saver.save({ user: "olena.k", label: "config", title: "Change config", build: (main) => [{ path: ".hub/config.yaml", next: `${main.read(".hub/config.yaml")}# edit\n` }] }));
    await host.idle();
    expect(saver.refresh()[0]).toMatchObject({ state: "refused", findings: [{ path: ".hub/config.yaml", reason: expect.stringMatching(/No role of olena.k/) }] });
    expect(git(remote, "branch", "--list", "hub/*")).toBe("");
  });
});
