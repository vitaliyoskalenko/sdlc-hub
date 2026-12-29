import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { detectFeature, parseConfig, parseSignoffs, platformsOf, verificationMatrix } from "@sdlc-hub/core";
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
  it("files the new bug of a failed criterion in the same save", async () => {
    const r = await post("/verdicts", "iryna.s", { slug: "tasks-issues", with_bugs: true, verdicts: [{ ac: "AC-02", platform: "web", verdict: "fail", newBug: { title: "The due date is lost", severity: "high", team: "web" } }] });
    const branch = saved(r);
    const changed = git(r.remote, "diff", "--name-only", "main", branch).trim().split("\n");
    const bug = changed.find((f) => f.includes("/hub/bugs/"))!;
    expect(git(r.remote, "show", `${branch}:${bug}`)).toContain("The due date is lost");
    expect(git(r.remote, "show", `${branch}:docs/features/tasks-issues/hub/verification.yaml`)).toContain(`bugs: [${bug.match(/BUG-\d+/)![0]}]`);
  });
  it("refuses QA's sign-off of verify while a criterion has no passing verdict", async () => {
    const r = await post("/signoff", "iryna.s", { slug: "tasks-issues", step: "verify", decision: "pass" });
    expect(r.status).toBe(409);
    expect((r.body as { error: string }).error).toMatch(/Not every criterion passes yet: AC-04 on web: fail/);
  });
  it("lets QA sign verify again after the final check returned the feature", async () => {
    const { root, ctx, handler } = project();
    const dir = "docs/features/tasks-issues";
    const write = (p: string, t: string) => {
      mkdirSync(join(root, dir, p, ".."), { recursive: true });
      writeFileSync(join(root, dir, p), t);
    };
    const matrix = verificationMatrix(ctx.specs, "tasks-issues", platformsOf(ctx.project.config, ctx.state("tasks-issues")!));
    write("hub/verification.yaml", `verdicts:\n${matrix.criteria.flatMap((c) => matrix.platforms.map((p) => `  - { ac: ${c.id}, platform: ${p}, verdict: pass, user: iryna.s, at: "2026-10-08T08:00:00Z" }\n`)).join("")}`);
    const kept = parseSignoffs(ctx.specs.read(`${dir}/hub/signoffs.yaml`)!, "s").value!.filter((e) => !["verify", "qa-final"].includes(e.step));
    const again = [...kept, { step: "verify", decision: "pass", user: "iryna.s", at: "2026-10-08T08:30:00Z" }, { step: "qa-final", decision: "return", user: "iryna.s", at: "2026-10-08T09:00:00Z", reason: "Breaks on a phone", cycle: 1 }];
    write("hub/signoffs.yaml", again.map((e) => `- ${JSON.stringify(e)}\n`).join(""));
    git(root, "add", "-A");
    git(root, "-c", "user.name=t", "-c", "user.email=t@x", "commit", "-q", "-m", "returned");
    git(root, "push", "-q", "origin", "HEAD:main");
    const opened = openProject(root);
    const now: ActionContext = { project: opened.project!, specs: opened.view.specs, state: (slug) => detectFeature(opened.project!, opened.view, slug), emit: () => undefined };
    expect(now.state("tasks-issues")!.steps.find((s) => s.id === "verify")!.status).toBe("returned");
    // Its bugs come first: the retest closes them, or rejects them with a reason.
    const sign = (c: ActionContext) => handler.handle("POST", "/signoff", "iryna.s", { slug: "tasks-issues", step: "verify", decision: "pass" }, c);
    expect(await sign(now)).toMatchObject({ status: 409, body: { error: "BUG-0012, BUG-0014 are not closed yet: retest and close first, or reject with a reason" } });
    for (const id of ["BUG-0012", "BUG-0014"]) write(`hub/bugs/${id}.md`, opened.view.specs.read(`${dir}/hub/bugs/${id}.md`)!.replace(/^status: .*$/m, "status: closed"));
    git(root, "add", "-A");
    git(root, "-c", "user.name=t", "-c", "user.email=t@x", "commit", "-q", "-m", "closed");
    git(root, "push", "-q", "origin", "HEAD:main");
    const closed = openProject(root);
    saved(await sign({ project: closed.project!, specs: closed.view.specs, state: (slug) => detectFeature(closed.project!, closed.view, slug), emit: () => undefined }));
  });
  it("lets the owning team change a bug's status, and refuses another team", async () => {
    saved(await post("/bug-edit", "taras.m", { slug: "tasks-issues", id: "BUG-0012", edit: { status: "fixing" } }));
    expect((await post("/bug-edit", "taras.m", { slug: "tasks-issues", id: "BUG-0012", edit: { status: "retest" } })).status).toBe(409); // already so
    expect((await post("/bug-edit", "petro.v", { slug: "tasks-issues", id: "BUG-0012", edit: { status: "closed" } })).status).toBe(403);
    // A rejection carries its reason to main.
    saved(await post("/bug-edit", "petro.v", { slug: "tasks-issues", id: "BUG-0014", edit: { status: "rejected", reason: "No criterion asks for it" } }));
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

describe("a light edit of a document from the site", () => {
  /** The demo with a stand-in host that merges each save that passes hub-guard. */
  function hosted() {
    const dir = mkdtempSync(join(tmpdir(), "hub-edit-"));
    temp.push(dir);
    const fixture = fixtures["demo"]!;
    const { root } = materialize(fixture, dir);
    const remote = addDemoRemote(root);
    const host = demoHost({ root, remote, delayMs: 0 });
    const handler = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }), pushOptions: () => [], afterPush: host.afterPush, now: () => new Date("2026-10-08T10:00:00Z") });
    const ctx = () => {
      const opened = openProject(root, { now: fixture.now });
      return { project: opened.project!, specs: opened.view.specs, state: (slug: string) => detectFeature(opened.project!, opened.view, slug), emit: () => undefined } satisfies ActionContext;
    };
    const read = (path: string) => ctx().specs.read(path)!;
    return { root, remote, host, handler, ctx, read };
  }
  const SPEC = "docs/features/returns-portal/spec.md";
  const reword = (t: string) => t.replace("within 14 days of delivery", "within 14 days after delivery");

  it("checks the PO's rewording of a criterion, then saves it with clarify signed again, so it stays done", async () => {
    const { host, handler, ctx, read } = hosted();
    expect((await handler.handle("POST", "/signoff", "olena.k", { slug: "returns-portal", step: "clarify", decision: "pass" }, ctx())).status).toBe(202);
    await host.idle();
    const base = read(SPEC);
    const body = { slug: "returns-portal", path: "spec.md", base, text: reword(base) };

    const check = await handler.handle("POST", "/edit-check", "olena.k", body, ctx());
    expect(check.status, JSON.stringify(check.body)).toBe(200);
    expect(check.body).toMatchObject({
      scope: { kind: "file" },
      offered: true,
      analysis: { changed: true, findings: [], wordingRequired: true, ids: [{ id: "AC-01", after: expect.stringContaining("14 days after delivery") }], stale: [{ step: "clarify", signers: ["olena.k"], resign: true }] },
    });

    // A change of meaning goes through the assistant: without the PO's word, nothing is saved.
    expect(await handler.handle("POST", "/edit", "olena.k", body, ctx())).toMatchObject({ status: 400, body: { error: expect.stringMatching(/only the wording .* run clarify in the assistant/) } });
    const r = await handler.handle("POST", "/edit", "olena.k", { ...body, wording: true }, ctx());
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    expect(r.body).toMatchObject({ save: { title: "Edit spec.md of returns-portal (wording)", meta: { kind: "edit", slug: "returns-portal", path: "spec.md" }, paths: ["docs/features/returns-portal/hub/signoffs.yaml", SPEC] } });
    await host.idle();
    expect(read(SPEC)).toBe(reword(base));
    const clarify = ctx().state("returns-portal")!.steps.find((x) => x.id === "clarify")!;
    expect(clarify).toMatchObject({ status: "done" });
    expect(clarify.stale).toBeUndefined();
  });

  it("refuses an edit by someone who does not keep the document, and a new criterion, before anything is pushed", async () => {
    const { remote, handler, ctx, read } = hosted();
    const base = read(SPEC);
    expect(await handler.handle("POST", "/edit", "daria.l", { slug: "returns-portal", path: "spec.md", base, text: reword(base) }, ctx())).toMatchObject({ status: 403, body: { error: expect.stringMatching(/the PO keeps this document/) } });
    const added = base.replace("\n\n## 8. Open questions", "\n- **AC-06** The label is valid for 30 days.\n\n## 8. Open questions");
    const r = await handler.handle("POST", "/edit", "olena.k", { slug: "returns-portal", path: "spec.md", base, text: added, wording: true }, ctx());
    expect(r).toMatchObject({ status: 400, body: { findings: [{ reason: expect.stringMatching(/AC-06 is new/) }] } });
    expect(await handler.handle("POST", "/edit", "olena.k", { slug: "returns-portal", path: ".size", base: "L\n", text: "M\n" }, ctx())).toMatchObject({ status: 403, body: { error: expect.stringMatching(/classify-size/) } });
    expect(await handler.handle("POST", "/edit", "olena.k", { slug: "returns-portal", path: "../../.hub/config.yaml", base: "", text: "x" }, ctx())).toMatchObject({ status: 400 });
    expect(git(remote, "branch", "--list", "hub/*")).toBe("");
  });

  it("merges the edit into a newer main, and says which lines conflict when it cannot", async () => {
    const { root, host, handler, ctx, read } = hosted();
    const base = read(SPEC);
    // Someone else's change merged meanwhile: the context paragraph, far from the criterion.
    const w = mkdtempSync(join(tmpdir(), "hub-edit-other-"));
    temp.push(w);
    git(w, "clone", "-q", git(root, "remote", "get-url", "origin"), ".");
    execFileSync("sh", ["-c", `printf '%s' "$0" > ${SPEC}`, base.replace("about 20 minutes", "about 25 minutes")], { cwd: w });
    git(w, "-c", "user.name=o", "-c", "user.email=o@x", "commit", "-qam", "context");
    git(w, "push", "-q", "origin", "main");

    const r = await handler.handle("POST", "/edit", "olena.k", { slug: "returns-portal", path: "spec.md", base, text: reword(base), wording: true }, ctx());
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    await host.idle();
    git(root, "pull", "-q", "--ff-only", "origin", "main");
    expect(read(SPEC)).toBe(reword(base).replace("about 20 minutes", "about 25 minutes"));

    // Now the same line, from the old text: it conflicts.
    const clash = await handler.handle("POST", "/edit", "olena.k", { slug: "returns-portal", path: "spec.md", base, text: base.replace("within 14 days of delivery", "within 14 calendar days of delivery"), wording: true }, ctx());
    expect(clash).toMatchObject({ status: 409, body: { error: expect.stringMatching(/changed on main since you opened it, in the lines you edited/) } });
  });

  it("lets the designer reword the flows and confirm their own screens in the same save, so nothing waits on them", async () => {
    const { host, handler, ctx, read } = hosted();
    const FLOWS = "docs/features/tasks-issues/ux-flows.md";
    const base = read(FLOWS);
    const text = base.replace("Covers AC-01 and AC-04.", "Covers criteria AC-01 and AC-04.");
    const check = await handler.handle("POST", "/edit-check", "daria.l", { slug: "tasks-issues", path: "ux-flows.md", base, text }, ctx());
    expect(check.body).toMatchObject({ offered: true, analysis: { findings: [], wordingRequired: false, marks: [{ step: "screens", file: "screens.md", covered: true }] } });
    const r = await handler.handle("POST", "/edit", "daria.l", { slug: "tasks-issues", path: "ux-flows.md", base, text, wording: true }, ctx());
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    await host.idle();
    const entries = parseSignoffs(read("docs/features/tasks-issues/hub/signoffs.yaml"), "s").value!;
    expect(entries.at(-1)).toMatchObject({ step: "screens", user: "daria.l", decision: "confirm", file: FLOWS });
    expect(ctx().state("tasks-issues")!.rechecks.filter((x) => x.step === "screens")).toEqual([]);
  });

  it("without the word that only the wording changed, the screens wait for their owner's check", async () => {
    const { host, handler, ctx, read } = hosted();
    const FLOWS = "docs/features/tasks-issues/ux-flows.md";
    const base = read(FLOWS);
    const r = await handler.handle("POST", "/edit", "daria.l", { slug: "tasks-issues", path: "ux-flows.md", base, text: base.replace("error in the form", "an error in the form") }, ctx());
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    await host.idle();
    expect(ctx().state("tasks-issues")!.rechecks.map((x) => x.step)).toContain("screens");
  });
});

describe("settling an open item of a team's design from the site", () => {
  const SAD = "# Design\n\n## 11. Risks and technical debt\n\n| Risk / debt | Severity | Mitigation | Owner |\n|---|---|---|---|\n| Events are not versioned | High | Agree the format before `api` | taras.m (Backend lead) |\n| The file grows | Low | Add retention later | oleh.b |\n";
  /** product-specs as the demo has it, and beside it Taras's clone of the backend repository with feat/notes on its remote. */
  function setup() {
    const dir = mkdtempSync(join(tmpdir(), "hub-settle-"));
    temp.push(dir);
    const { root } = materialize(fixtures["demo"]!, dir);
    const remote = join(dir, "backend.git");
    git(dir, "init", "-q", "--bare", "-b", "main", remote);
    const clone = join(dir, "backend");
    rmSync(clone, { recursive: true, force: true });
    git(dir, "clone", "-q", remote, clone);
    mkdirSync(join(clone, "docs/features/notes"), { recursive: true });
    writeFileSync(join(clone, "docs/features/notes/sad.md"), SAD);
    git(clone, "-c", "user.name=o", "-c", "user.email=o@x", "checkout", "-q", "-b", "feat/notes");
    git(clone, "add", ".");
    git(clone, "-c", "user.name=o", "-c", "user.email=o@x", "commit", "-q", "-m", "design");
    git(clone, "push", "-q", "origin", "feat/notes");
    const opened = openProject(root, { now: fixtures["demo"]!.now });
    const open = { from: "backend", text: "Events are not versioned", open: true, owner: "taras.m (Backend lead)", user: "taras.m", before: "api", overdue: false };
    const ctx: ActionContext = { project: opened.project!, specs: opened.view.specs, state: (slug) => (slug === "notes" ? ({ slug, questions: [open] } as unknown as ReturnType<ActionContext["state"]>) : undefined), emit: () => undefined };
    const handler = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }), pushOptions: () => [], now: () => new Date("2026-10-20T10:00:00Z") });
    return { remote, ctx, handler };
  }
  const body = { slug: "notes", team: "backend", text: "Events are not versioned", outcome: "Agreed with the stock records owner: versioned events" };

  it("lets the team's developer settle it: one row on feat/<slug> of the team's repository, in their name", async () => {
    const { remote, ctx, handler } = setup();
    const r = await handler.handle("POST", "/settle", "taras.m", body, ctx);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const sad = git(remote, "show", "feat/notes:docs/features/notes/sad.md");
    expect(sad).toContain("| Events are not versioned | Settled | Settled on 2026-10-20 by taras.m: Agreed with the stock records owner: versioned events | taras.m (Backend lead) |");
    expect(sad).toContain("| The file grows | Low | Add retention later | oleh.b |");
    expect(git(remote, "log", "-1", "--format=%an %s", "feat/notes")).toBe("taras.m Settle an open item of notes: Events are not versioned");
  });

  it("marks an answer that needs a task, which keeps its row", async () => {
    const { remote, ctx, handler } = setup();
    expect(await handler.handle("POST", "/settle", "taras.m", { ...body, work: true, remove: true }, ctx)).toMatchObject({ status: 400 });
    expect((await handler.handle("POST", "/settle", "taras.m", { ...body, work: true }, ctx)).status).toBe(200);
    expect(git(remote, "show", "feat/notes:docs/features/notes/sad.md")).toContain("Settled on 2026-10-20 at 10:00 UTC by taras.m, needs a task: Agreed with");
  });

  it("refuses anyone outside the team, an item that is not open, and an empty outcome, and pushes nothing", async () => {
    const { remote, ctx, handler } = setup();
    const before = git(remote, "rev-parse", "feat/notes");
    expect(await handler.handle("POST", "/settle", "petro.v", body, ctx)).toMatchObject({ status: 403, body: { error: expect.stringMatching(/A developer of the Backend team/) } });
    expect(await handler.handle("POST", "/settle", "olena.k", body, ctx)).toMatchObject({ status: 403 });
    expect(await handler.handle("POST", "/settle", "taras.m", { ...body, text: "The file grows" }, ctx)).toMatchObject({ status: 409, body: { error: expect.stringMatching(/no longer open/) } });
    expect(await handler.handle("POST", "/settle", "taras.m", { ...body, outcome: " " }, ctx)).toMatchObject({ status: 400 });
    expect(git(remote, "rev-parse", "feat/notes")).toBe(before);
  });

  it("ticks an open question the api stage saved in its report, in that file", async () => {
    const { remote, ctx, handler } = setup();
    const report = "## Open questions saved by this stage\n\n- [ ] **OQ-API-1**: Draw the flows. Owner: `design` (oleh.b). Due: before the contract is signed off.\n";
    const w = mkdtempSync(join(tmpdir(), "hub-settle-report-"));
    temp.push(w);
    git(w, "clone", "-q", "-b", "feat/notes", remote, ".");
    mkdirSync(join(w, "docs/features/notes/contracts"), { recursive: true });
    writeFileSync(join(w, "docs/features/notes/contracts/api-sync-report.md"), report);
    git(w, "add", ".");
    git(w, "-c", "user.name=o", "-c", "user.email=o@x", "commit", "-q", "-m", "api");
    git(w, "push", "-q", "origin", "feat/notes");
    const q = { from: "backend", text: "OQ-API-1: Draw the flows.", open: true, owner: "oleh.b (design)", user: "oleh.b", before: "screens", overdue: false, file: "contracts/api-sync-report.md" };
    const withReport: ActionContext = { ...ctx, state: (slug) => (slug === "notes" ? ({ slug, questions: [q] } as unknown as ReturnType<ActionContext["state"]>) : undefined) };
    const r = await handler.handle("POST", "/settle", "oleh.b", { slug: "notes", team: "backend", text: q.text, outcome: "Flows drawn" }, withReport);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(git(remote, "show", "feat/notes:docs/features/notes/contracts/api-sync-report.md")).toContain("- [x] **OQ-API-1**: Draw the flows. Owner: `design` (oleh.b). Due: before the contract is signed off. — settled on 2026-10-20 by oleh.b: Flows drawn");
    expect(git(remote, "show", "feat/notes:docs/features/notes/sad.md")).toBe(SAD.trimEnd());
  });

  it("removes the row when the developer says it no longer applies", async () => {
    const { remote, ctx, handler } = setup();
    expect((await handler.handle("POST", "/settle", "oleh.b", { ...body, outcome: "Answered in the spec", remove: true }, ctx)).status).toBe(200);
    expect(git(remote, "show", "feat/notes:docs/features/notes/sad.md")).not.toContain("Events are not versioned");
  });
});

describe("publishing the contract to product-specs from the site", () => {
  /** The demo, and beside it Taras's clone of the backend repository with order-webhooks' contract on its remote. */
  function setup(unpushed = false) {
    const dir = mkdtempSync(join(tmpdir(), "hub-contract-"));
    temp.push(dir);
    const { root } = materialize(fixtures["demo"]!, dir);
    const remote = addDemoRemote(root);
    const host = demoHost({ root, remote, delayMs: 0 });
    const backend = join(dir, "backend.git");
    git(dir, "init", "-q", "--bare", "-b", "main", backend);
    const clone = join(dir, "backend");
    rmSync(clone, { recursive: true, force: true });
    git(dir, "clone", "-q", backend, clone);
    const f = "docs/features/order-webhooks";
    mkdirSync(join(clone, f, "contracts"), { recursive: true });
    mkdirSync(join(clone, f, "adr"), { recursive: true });
    writeFileSync(join(clone, f, "sad.md"), "# SAD — order-webhooks\n");
    writeFileSync(join(clone, f, "data-model.md"), "# Data model\n");
    writeFileSync(join(clone, f, "contracts/openapi.yaml"), "openapi: 3.1.0\n");
    writeFileSync(join(clone, f, "adr/0001-outbox.md"), "# ADR\n");
    const id = ["-c", "user.name=t", "-c", "user.email=t@x"];
    git(clone, ...id, "checkout", "-q", "-b", "feat/order-webhooks");
    git(clone, "add", ".");
    git(clone, ...id, "commit", "-q", "-m", "api");
    git(clone, "push", "-q", "origin", "feat/order-webhooks");
    if (unpushed) {
      writeFileSync(join(clone, f, "contracts/openapi.yaml"), "openapi: 3.1.0\n# more\n");
      git(clone, ...id, "commit", "-qam", "more");
    }
    const ctx = () => {
      const opened = openProject(root, { now: fixtures["demo"]!.now });
      return { project: opened.project!, specs: opened.view.specs, state: (slug: string) => detectFeature(opened.project!, opened.view, slug), emit: () => undefined } satisfies ActionContext;
    };
    const handler = actionHandler({ root, identity: (u) => ({ name: u, email: `${u}@example.com` }), pushOptions: () => [], afterPush: host.afterPush, now: () => new Date("2026-10-21T10:00:00Z") });
    return { root, remote, host, ctx, handler };
  }

  it("carries sad.md, data-model.md and contracts/ from the pushed branch into product-specs, in the lead's name", async () => {
    const { remote, host, ctx, handler } = setup();
    const r = await handler.handle("POST", "/contract", "taras.m", { slug: "order-webhooks" }, ctx());
    expect(r.status, JSON.stringify(r.body)).toBe(202);
    const save = (r.body as { save: { branch: string; title: string; paths: string[] } }).save;
    expect(save.title).toMatch(/^Contract of order-webhooks from backend \([0-9a-f]{7}\)$/);
    expect(save.paths.sort()).toEqual(["docs/features/order-webhooks/contracts/openapi.yaml", "docs/features/order-webhooks/data-model.md", "docs/features/order-webhooks/sad.md"]);
    await host.idle();
    expect(git(remote, "show", "main:docs/features/order-webhooks/contracts/openapi.yaml")).toBe("openapi: 3.1.0");
    // Once again, nothing changed: nothing to send.
    expect(await handler.handle("POST", "/contract", "taras.m", { slug: "order-webhooks" }, ctx())).toMatchObject({ status: 409, body: { error: expect.stringMatching(/has this contract of order-webhooks already/) } });
  });

  it("after the merge, says what changed on the team's branch, and publishes only that again", async () => {
    const { root, host, ctx, handler } = setup();
    expect((await handler.handle("POST", "/contract", "taras.m", { slug: "order-webhooks" }, ctx())).status).toBe(202);
    await host.idle();
    git(root, "pull", "-q", "--ff-only", "origin", "main");
    expect((await handler.handle("GET", "/contract-drift", "taras.m", { slug: "order-webhooks" }, ctx())).body).toEqual({ files: [], ahead: 0 });
    // Oleh settles OQ-API-1 in sad.md and pushes; the clone beside product-specs is Taras's.
    const clone = join(dirname(root), "backend");
    writeFileSync(join(clone, "docs/features/order-webhooks/sad.md"), "# SAD — order-webhooks\n\nFlows drawn.\n");
    git(clone, "-c", "user.name=o", "-c", "user.email=o@x", "commit", "-qam", "flows");
    expect((await handler.handle("GET", "/contract-drift", "taras.m", { slug: "order-webhooks" }, ctx())).body).toEqual({ files: [], ahead: 1 });
    git(clone, "push", "-q", "origin", "feat/order-webhooks");
    expect((await handler.handle("GET", "/contract-drift", "taras.m", { slug: "order-webhooks" }, ctx())).body).toEqual({ files: ["sad.md"], ahead: 0 });
    // Nobody outside the contract team is told.
    expect((await handler.handle("GET", "/contract-drift", "petro.v", { slug: "order-webhooks" }, ctx())).body).toEqual({ files: [], ahead: 0 });
    const again = await handler.handle("POST", "/contract", "taras.m", { slug: "order-webhooks" }, ctx());
    expect(again.status, JSON.stringify(again.body)).toBe(202);
    expect((again.body as { save: { paths: string[] } }).save.paths).toEqual(["docs/features/order-webhooks/sad.md"]);
  });

  it("refuses while the clone has unpushed work, and anyone hub-guard would refuse", async () => {
    const pending = setup(true);
    expect(await pending.handler.handle("POST", "/contract", "taras.m", { slug: "order-webhooks" }, pending.ctx())).toMatchObject({ status: 409, body: { error: expect.stringMatching(/not pushed: push them first/) } });
    const { ctx, handler } = setup();
    expect(await handler.handle("POST", "/contract", "petro.v", { slug: "order-webhooks" }, ctx())).toMatchObject({ status: 403, body: { findings: expect.arrayContaining([expect.objectContaining({ reason: expect.stringMatching(/petro.v/) })]) } });
  });
});

