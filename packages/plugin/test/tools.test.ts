import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { designHashOf, parseBugFile, parseFeature, parseScreensManifest, parseSignoffs, signoffChange } from "@sdlc-hub/core";
import { refSource } from "@sdlc-hub/git";
import { fixtures, materialize } from "@sdlc-hub/fixtures";
import { openProject } from "@sdlc-hub/git";
import { createSaver } from "@sdlc-hub/save";
import { hubBug, hubDecide, hubNew, hubNext, hubPush, hubRecord, hubQa, hubRelease, hubReleaseEdit, hubSignoff, hubStatus, hubVerdicts, sessionContext, type ToolContext } from "../src/index.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

function demo(user: string) {
  const dir = mkdtempSync(join(tmpdir(), "hub-plugin-"));
  temp.push(dir);
  const f = fixtures["demo"]!;
  const { root } = materialize(f, dir);
  const remote = join(dir, "remote.git");
  git(dir, "clone", "-q", "--bare", root, remote);
  git(root, "remote", "add", "origin", remote);
  const ctx: ToolContext = {
    open: () => openProject(root, { now: f.now }),
    user: () => user,
    assistant: "claude",
    saver: (u) => createSaver({ root, identity: { name: u, email: `${u}@example.com` }, pushOptions: () => [] }),
    now: () => new Date("2026-10-08T10:00:00Z"),
  };
  return { ctx, remote };
}

describe("hub_status", () => {
  it("lists every feature and what waits for me", () => {
    const { text } = hubStatus(demo("olena.k").ctx);
    expect(text).toContain("- returns-portal: step 2 of 20, clarify: ready to start, waiting on Olena K.");
    expect(text).toContain("- staff-permissions: released");
    expect(text).toContain("Waiting for you: returns-portal (clarify).");
  });

  it("says that one PM's sign-off is enough at epic, not every PM's", () => {
    const { ctx } = demo("maksym.d");
    const opened = ctx.open();
    const root = opened.root;
    const c = signoffChange(opened.project!, opened.view.specs, "returns-portal", "olena.k", { decision: "pass", step: "clarify" }, "2026-10-08T09:00:00Z");
    writeFileSync(join(root, c.path), c.next!);
    const { text } = hubStatus(ctx);
    expect(text).toMatch(/- returns-portal: step 3 of 20, epic: ready to start, waiting on \S+ \S+ or \S+ \S+ \(one sign-off from any of them is enough\)/);
  });
  it("describes one feature, with the waits between teams and what is mine", () => {
    const { text } = hubStatus(demo("petro.v").ctx, "bulk-order-export");
    expect(text).toMatch(/implement: running/);
    expect(text).toContain("web:T3 waits for backend:T2.");
    expect(text).toMatch(/For you: /);
  });
  it("names the steps built on an older spec, and which are mine to rerun or confirm", () => {
    const { text } = hubStatus(demo("daria.l").ctx, "bulk-order-export");
    expect(text).toContain("To recheck: screens (AC-04 in spec.md changed on 2026-10-06) — yours: run /hub:run screens bulk-order-export again, or hub_confirm if nothing needs to change.");
    expect(text).toContain("To recheck: web's tasks (AC-04 in spec.md changed on 2026-10-06).");
    // What the spec said and says, for telling a new meaning from new words.
    expect(text).toContain('Spec change AC-04: was "AC-04 The download link works for 24 hours.", now "AC-04 The download link works for 7 days, and the staff member can renew it.".');
    expect(hubStatus(demo("daria.l").ctx).text).toContain("To recheck by you, after a change under them: bulk-order-export (screens).");
  });
  it("names the features when the slug is wrong", () => {
    const r = hubStatus(demo("olena.k").ctx, "nope");
    expect(r.isError).toBe(true);
    expect(r.text).toContain("returns-portal");
  });
});

describe("hub_next", () => {
  it("at implement, gives a developer the tasks the lead gave them only, and tells the lead which wait for a check", () => {
    const oleh = hubNext(demo("oleh.b").ctx, "bulk-order-export", "implement").text;
    expect(oleh).toContain("An answer given after the split has no task of its own");
    expect(oleh).toContain("Your lead gave you these tasks of backend. Do these only, not the other tasks of the tracker:");
    expect(oleh).toMatch(/ {2}T1 .*\(done; waits for the lead's check\)/);
    expect(oleh).toMatch(/ {2}T2 /);
    const taras = hubNext(demo("taras.m").ctx, "bulk-order-export", "implement").text;
    expect(taras).toContain("You gave these tasks to other developers: T1 (Oleh B.), T2 (Oleh B.). Leave them to them; do the other tasks of the tracker.");
    expect(taras).toContain("T1 waits for your check: accept or return it on the site's Tasks screen.");
  });

  it("hands the PO the engine command for clarify, unchanged", () => {
    const r = hubNext(demo("olena.k").ctx, "returns-portal");
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain("  /sdd:clarify returns-portal");
    expect(r.text).toContain("/hub:signoff clarify returns-portal");
  });
  it("adds the hub's prompt template for the step, with its placeholders filled in", () => {
    const { ctx } = demo("olena.k");
    const withTemplate = { ...ctx, open: () => { const o = ctx.open(); const read = o.view.specs.read.bind(o.view.specs); return { ...o, view: { ...o.view, specs: { ...o.view.specs, read: (p: string) => (p === ".hub/prompts/clarify.md" ? "Clarify {title} ({slug}), step {step}, route {route}, size {size}. Keep {other}.\n" : read(p)) } } }; } };
    expect(hubNext(withTemplate, "returns-portal").text).toMatch(/Clarify .+ \(returns-portal\), step clarify, route \w+, size \w+\. Keep \{other\}\./);
  });
  it("finds the step that waits for me when no feature is named", () => {
    expect(hubNext(demo("olena.k").ctx).text).toContain("/sdd:clarify returns-portal");
  });
  it("stops the PM at the PO's step, and says whose it is", () => {
    const r = hubNext(demo("maksym.d").ctx, "returns-portal");
    expect(r.isError).toBe(true);
    expect(r.text).toContain("belongs to po (Olena K.)");
  });
  it("hands the web lead the fix of his team's bug, in his repository", () => {
    const r = hubNext(demo("petro.v").ctx, "tasks-issues", "fix");
    expect(r.text).toContain("/sdd:fix tasks-issues");
    expect(r.text).toContain("Run it in your team's repository, for BUG-0014; then set its status to retest");
    // The shared files first: they reach the branch from main, and main's copy wins where two copies of one file meet.
    expect(r.text).toMatch(/First bring feat\/tasks-issues of that repository up to date: call hub_update_branch\..*hub-fanout.*tracker\.md.*does not push/s);
    expect(r.text.indexOf("First bring feat/tasks-issues")).toBeLessThan(r.text.indexOf("/sdd:fix"));
  });
  it("does not speak of shared files in product-specs itself", () => {
    expect(hubNext(demo("olena.k").ctx, "returns-portal").text).not.toContain("shared files");
  });
  it("tells the assistant about open questions due before the step, before the engine command", () => {
    const { ctx } = demo("taras.m");
    const opened = ctx.open();
    const c = signoffChange(opened.project!, opened.view.specs, "order-webhooks", "taras.m", { decision: "pass", step: "tech-design" }, "2026-10-08T09:00:00Z");
    writeFileSync(join(opened.root, c.path), c.next!);
    const text = hubNext(ctx, "order-webhooks", "api").text;
    expect(text).toContain("Before it starts: 1 open question was to be settled before api, and the stage would build on it as it stands:");
    expect(text).toMatch(/ {2}- Webhook signing key: .* \(owner: Security Lead\)/);
    expect(text).toContain("run the command below only if they choose to go on");
    expect(text.indexOf("Before it starts")).toBeLessThan(text.indexOf("Run this engine command unchanged"));
    // clarify of returns-portal has none due before it.
    expect(hubNext(demo("olena.k").ctx, "returns-portal").text).not.toContain("Before it starts");
  });
  it("tells the backend lead that the gate waits for him", () => {
    const r = hubNext(demo("taras.m").ctx, "order-webhooks");
    expect(r.text).toContain("gate waits for you");
  });
});

describe("stage events", () => {
  it("records that a stage started when hub_next hands it out, and finished from hub_record", async () => {
    const { ctx } = demo("olena.k");
    const events: unknown[] = [];
    const rec = { ...ctx, record: (slug: string, e: unknown) => void events.push({ slug, ...(e as object) }) };
    hubNext(rec, "returns-portal");
    expect(events).toEqual([{ slug: "returns-portal", step: "clarify", event: "started", role: "po", assistant: "claude", at: "2026-10-08T10:00:00Z" }]);
    // Not for a step that is not the person's.
    hubNext({ ...rec, user: () => "maksym.d" }, "returns-portal");
    expect(events).toHaveLength(1);
    expect((await hubRecord(rec, "returns-portal", "clarify")).text).toBe("Recorded: clarify of returns-portal finished. No file of yours changed here, so there is nothing to save.");
    expect(events.at(-1)).toMatchObject({ step: "clarify", event: "finished" });
    expect((await hubRecord(rec, "returns-portal", "nope")).isError).toBe(true);
    // A return path of the adapter, such as fix, is recorded too.
    expect((await hubRecord(rec, "returns-portal", "fix")).text).toMatch(/^Recorded: fix of returns-portal finished\./);
    expect(events.at(-1)).toMatchObject({ step: "fix", event: "finished", role: "dev" });
  });
});

describe("hub_new", () => {
  it("starts a feature for the PO: its folder and feature.yaml, then the engine's specify, recorded as started", () => {
    const { ctx } = demo("olena.k");
    const events: unknown[] = [];
    const rec = { ...ctx, record: (slug: string, e: unknown) => void events.push({ slug, ...(e as object) }) };
    const r = hubNew(rec, "order-notes", "Internal notes on an order");
    expect(r.isError).toBeUndefined();
    expect(r.text).toContain("/sdd:specify order-notes");
    expect(r.text).toContain("Run it here, in product-specs.");
    const yaml = readFileSync(join(ctx.open().root, "docs/features/order-notes/hub/feature.yaml"), "utf8");
    expect(parseFeature(yaml, "f").value).toEqual({ title: "Internal notes on an order", owner: "olena.k" });
    expect(events).toEqual([expect.objectContaining({ slug: "order-notes", step: "specify", event: "started" })]);
  });
  it("is the PO's: anyone else is told whose it is, and nothing is written", () => {
    const { ctx } = demo("maksym.d");
    const r = hubNew(ctx, "order-notes", "Notes");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/A new feature starts with specify, which is the PO's step/);
    expect(existsSync(join(ctx.open().root, "docs/features/order-notes"))).toBe(false);
  });
  it("needs a free slug in kebab-case", () => {
    const { ctx } = demo("olena.k");
    expect(hubNew(ctx, "returns-portal", "x").text).toMatch(/returns-portal exists already: \/hub:next returns-portal/);
    expect(hubNew(ctx, "Order Notes", "x").text).toMatch(/kebab-case/);
  });
});

describe("the result of a stage", () => {
  it("is saved from the checkout as one merge request in the person's name, with only the files their role may change", async () => {
    const { ctx, remote } = demo("olena.k");
    const root = ctx.open().root;
    const dir = "docs/features/returns-portal";
    // What the engine's stage left in the checkout: a changed spec, a new file, and a file the PO may not change.
    writeFileSync(join(root, dir, "spec.md"), `${readFileSync(join(root, dir, "spec.md"), "utf8")}\n## Clarified\n\nAC-03 has a time limit.\n`);
    writeFileSync(join(root, "CONTEXT.md"), "# Context\n\nReturns: a customer sends goods back.\n");
    mkdirSync(join(root, ".hub/prompts"), { recursive: true });
    writeFileSync(join(root, ".hub/prompts/clarify.md"), "A prompt\n");
    const r = await hubRecord(ctx, "returns-portal", "clarify");
    expect(r.isError).toBeUndefined();
    expect(r.text).toMatch(/^Recorded: clarify of returns-portal finished\. Saved 2 files as branch hub\/olena\.k\/stage-clarify-returns-portal-/);
    expect(r.text).toContain("Not saved, because your role may not change them: .hub/prompts/clarify.md");
    const branch = git(remote, "branch", "--list", "hub/*").replace("*", "").trim();
    expect(git(remote, "diff", "--name-only", `main...${branch}`).split("\n").sort()).toEqual(["CONTEXT.md", `${dir}/spec.md`]);
    expect(git(remote, "show", `${branch}:${dir}/spec.md`)).toContain("AC-03 has a time limit.");
    expect(git(remote, "log", "-1", "--format=%an", branch)).toBe("olena.k");
  });
  it("after the designer's ux-flows, says the PO signs it, not her, and that no other stage runs", async () => {
    const { ctx } = demo("daria.l");
    const opened = ctx.open();
    const root = opened.root;
    const dir = "docs/features/returns-portal";
    // clarify and epic are signed and the teams named; the stage left ux-flows.md.
    for (const [step, user] of [["clarify", "olena.k"], ["epic", "maksym.d"]] as const) {
      const o = ctx.open();
      const c = signoffChange(o.project!, o.view.specs, "returns-portal", user, { decision: "pass", step }, "2026-10-08T09:00:00Z");
      writeFileSync(join(root, c.path), c.next!);
    }
    writeFileSync(join(root, dir, "hub/feature.yaml"), `${readFileSync(join(root, dir, "hub/feature.yaml"), "utf8")}teams:\n  backend: { lead: taras.m }\n`);
    // They merged on main before the designer's stage.
    git(root, "add", "-A");
    git(root, "-c", "user.name=h", "-c", "user.email=h@x", "commit", "-q", "-m", "clarify and epic");
    git(root, "push", "-q", "origin", "HEAD:main");
    git(root, "fetch", "-q", "origin");
    writeFileSync(join(root, dir, "ux-flows.md"), "# User flows\n\n## Flow 1\n\nThe customer starts a return.\n");
    const r = await hubRecord(ctx, "returns-portal", "ux-flows");
    expect(r.text).toMatch(/Saved 1 file as branch/);
    expect(r.text).toContain("Next: once it merges, ux-flows waits for the sign-off of PO / Analyst (Olena K.), not yours.");
    expect(r.text).toContain("Do not run the next stage the engine suggested");
  });

  it("after a stage in a team repository, says when its commits are only in the person's clone", async () => {
    const { ctx } = demo("taras.m");
    const root = ctx.open().root;
    const backend = join(root, "..", "backend");
    mkdirSync(backend, { recursive: true });
    git(backend, "init", "-q", "-b", "main");
    git(backend, "-c", "user.name=t", "-c", "user.email=t@x", "commit", "-q", "--allow-empty", "-m", "seed");
    git(backend, "checkout", "-q", "-b", "feat/order-webhooks");
    writeFileSync(join(backend, "sad.md"), "# SAD\n");
    git(backend, "add", "-A");
    git(backend, "-c", "user.name=t", "-c", "user.email=t@x", "commit", "-q", "-m", "design");
    const r = await hubRecord(ctx, "order-webhooks", "tech-design");
    expect(r.text).toContain("Your 2 commits are only in your clone of backend, on feat/order-webhooks.");
    expect(r.text).toContain("Ask the person whether to push feat/order-webhooks now; if they say yes, call hub_push.");
    expect(r.text).not.toContain("merge request");
    // Pushed with hub_push: there is a remote now, and the answer says what comes.
    git(backend, "init", "-q", "--bare", "-b", "main", join(root, "..", "backend.git"));
    git(backend, "remote", "add", "origin", join(root, "..", "backend.git"));
    expect((await hubPush(ctx, "order-webhooks")).text).toMatch(/^Pushed 2 commits of feat\/order-webhooks to backend\./);
    expect((await hubPush(demo("olena.k").ctx, "order-webhooks")).isError).toBe(true);
  });

  it("after a returned step, says whose the gate is and how to answer the return when nothing had to change", async () => {
    const { ctx } = demo("oleh.b");
    const root = ctx.open().root;
    const dir = "docs/features/order-webhooks";
    // Taras gave tech-design to Oleh, and returned it.
    writeFileSync(join(root, dir, "hub/assignments.yaml"), "- { team: backend, step: tech-design, owner: oleh.b, user: taras.m, at: 2026-10-07T09:00:00Z }\n");
    writeFileSync(join(root, dir, "hub/signoffs.yaml"), `${readFileSync(join(root, dir, "hub/signoffs.yaml"), "utf8")}- step: tech-design\n  user: taras.m\n  at: 2026-10-07T13:00:00Z\n  decision: return\n  reason: "Add the retry limit"\n  cycle: 1\n`);
    git(root, "add", "-A");
    git(root, "-c", "user.name=h", "-c", "user.email=h@x", "commit", "-q", "-m", "returned");
    git(root, "push", "-q", "origin", "HEAD:main");
    git(root, "fetch", "-q", "origin");
    const r = await hubRecord(ctx, "order-webhooks", "tech-design");
    expect(r.text).toContain('tech-design came back from Taras M.: "Add the retry limit". Its sign-off is Taras M.\'s, not yours: do not call hub_signoff for it.');
    expect(r.text).toContain("If nothing had to change, ask them why, then call hub_reply with that reason");
    expect((await hubSignoff(ctx, "tech-design", "order-webhooks", "reply", "The limit is in §4.2")).text).toMatch(/^Your answer to the return of tech-design is saved as branch hub\/oleh\.b\/reply-tech-design-order-webhooks-/);
  });

  it("after the PO's clarify, says the sign-off is her own, with the command", async () => {
    const { ctx } = demo("olena.k");
    const root = ctx.open().root;
    const spec = "docs/features/returns-portal/spec.md";
    writeFileSync(join(root, spec), `${readFileSync(join(root, spec), "utf8")}\n## Clarified\n`);
    const r = await hubRecord(ctx, "returns-portal", "clarify");
    expect(r.text).toContain("Next: clarify waits for your own sign-off. Read the merge request, then run /hub:signoff clarify returns-portal.");
  });

  it("includes what the stage committed itself, and leaves main where the remote has it", async () => {
    const { ctx, remote } = demo("olena.k");
    const root = ctx.open().root;
    git(root, "fetch", "-q", "origin");
    const before = git(root, "rev-parse", "HEAD");
    writeFileSync(join(root, "CONTEXT.md"), "# Context\n");
    git(root, "add", "CONTEXT.md");
    git(root, "-c", "user.name=o", "-c", "user.email=o@x", "commit", "-q", "-m", "spec: returns-portal");
    writeFileSync(join(root, "docs/features/returns-portal/CONTEXT.md"), "# Returns\n");
    const r = await hubRecord(ctx, "returns-portal", "clarify");
    expect(r.text).toMatch(/Saved 2 files as branch/);
    const branch = git(remote, "branch", "--list", "hub/*").replace("*", "").trim();
    expect(git(remote, "diff", "--name-only", `main...${branch}`).split("\n").sort()).toEqual(["CONTEXT.md", "docs/features/returns-portal/CONTEXT.md"]);
    // The stage's commit is in the merge request now; the files stay in the checkout until main has them.
    expect(git(root, "rev-parse", "HEAD")).toBe(before);
    expect(readFileSync(join(root, "CONTEXT.md"), "utf8")).toBe("# Context\n");
  });
  it("is not saved twice: once main has it, the checkout has nothing new", async () => {
    const { ctx } = demo("olena.k");
    const root = ctx.open().root;
    // Her stage's file merged: main has it, and she pulled it.
    writeFileSync(join(root, "CONTEXT.md"), "# Context\n");
    git(root, "add", "CONTEXT.md");
    git(root, "-c", "user.name=x", "-c", "user.email=x@x", "commit", "-q", "-m", "merged");
    git(root, "push", "-q", "origin", "HEAD:main");
    git(root, "fetch", "-q", "origin");
    expect((await hubRecord(ctx, "returns-portal", "clarify")).text).toMatch(/nothing to save/);
  });
});

describe("hub_signoff, hub_return and hub_bug", () => {
  it("saves the PO's sign-off as a branch", async () => {
    const { ctx, remote } = demo("olena.k");
    const r = await hubSignoff(ctx, "clarify", "returns-portal", "pass");
    expect(r.text).toMatch(/saved as branch hub\/olena\.k\/signoff-clarify-returns-portal-/);
    const branch = git(remote, "branch", "--list", "hub/*").replace("*", "").trim();
    expect(parseSignoffs(git(remote, "show", `${branch}:docs/features/returns-portal/hub/signoffs.yaml`), "s").value!.at(-1)).toMatchObject({ step: "clarify", user: "olena.k" });
  });
  it("signs off a step whose stage result is still waiting to merge: that save is not a sign-off", async () => {
    const { ctx } = demo("olena.k");
    writeFileSync(join(ctx.open().root, "CONTEXT.md"), "# Context\n");
    expect((await hubRecord(ctx, "returns-portal", "clarify")).text).toMatch(/Saved 1 file/);
    const r = await hubSignoff(ctx, "clarify", "returns-portal", "pass");
    expect(r.text).toMatch(/saved as branch hub\/olena\.k\/signoff-clarify-returns-portal-/);
    // A second sign-off while the first waits is still refused.
    expect((await hubSignoff(ctx, "clarify", "returns-portal", "pass")).text).toMatch(/still waiting to merge/);
  });
  it("refuses QA's sign-off of verify while a criterion fails, before anything is saved", async () => {
    const { ctx, remote } = demo("iryna.s");
    const r = await hubSignoff(ctx, "verify", "tasks-issues", "pass");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Not every criterion passes yet: AC-04/);
    expect(git(remote, "branch", "--list", "hub/*")).toBe("");
  });
  it("explains a refusal without pushing", async () => {
    const { ctx, remote } = demo("maksym.d");
    const r = await hubSignoff(ctx, "clarify", "returns-portal", "pass");
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/clarify is signed by PO/);
    expect(git(remote, "branch", "--list", "hub/*")).toBe("");
  });
  it("records the owner's no change needed, and the PO's only-the-wording-changed, and nothing without a recheck", async () => {
    const { ctx, remote } = demo("daria.l");
    expect((await hubSignoff(ctx, "screens", "bulk-order-export", "confirm")).text).toMatch(/Your no change needed for screens .*saved as branch hub\/daria\.l\/confirm-screens-bulk-order-export-/);
    const branch = git(remote, "branch", "--list", "hub/*").replace("*", "").trim();
    expect(parseSignoffs(git(remote, "show", `${branch}:docs/features/bulk-order-export/hub/signoffs.yaml`), "s").value!.at(-1)).toMatchObject({ step: "screens", user: "daria.l", decision: "confirm", file: "docs/features/bulk-order-export/spec.md" });
    expect((await hubSignoff(demo("olena.k").ctx, "clarify", "bulk-order-export", "confirm")).text).toMatch(/Your only-the-wording-changed/);
    expect((await hubSignoff(demo("daria.l").ctx, "screens", "tasks-issues", "confirm")).text).toMatch(/Nothing screens of tasks-issues is built on changed/);
  });
  it("needs a reason to return", async () => {
    expect((await hubSignoff(demo("olena.k").ctx, "clarify", "returns-portal", "return", " ")).text).toBe("A return needs a reason");
  });
  it("files QA's bug with the next number, found in verify", async () => {
    const { ctx, remote } = demo("iryna.s");
    const r = await hubBug(ctx, { slug: "tasks-issues", title: "Counter stays after closing a task", team: "web", severity: "medium", ac: "AC-05", platforms: ["web"] });
    expect(r.isError).toBeUndefined();
    const branch = git(remote, "branch", "--list", "hub/*").replace("*", "").trim();
    const files = git(remote, "diff", "--name-only", `main...${branch}`);
    expect(files).toMatch(/^docs\/features\/tasks-issues\/hub\/bugs\/BUG-\d{4}\.md$/);
    expect(parseBugFile(git(remote, "show", `${branch}:${files}`), files).value!.front).toMatchObject({ status: "open", found_by: "iryna.s", found_in: "verify" });
  });
  it("refuses a bug from someone who may not file one", async () => {
    const r = await hubBug(demo("olena.k").ctx, { slug: "tasks-issues", title: "x", team: "web", severity: "low" });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/No role of olena\.k/);
  });
});

describe("a new assistant session", () => {
  it("is told who the person is and what waits for them", () => {
    const text = sessionContext(demo("olena.k").ctx);
    expect(text).toContain("The person is Olena K. (olena.k), role po.");
    expect(text).toContain("Waiting for them: returns-portal (clarify).");
  });
  it("still starts when the person is unknown", () => {
    const { ctx } = demo("olena.k");
    expect(sessionContext({ ...ctx, user: () => undefined })).toMatch(/^SDLC Hub: Your git identity matches nobody/);
  });
});

describe("QA and release from the assistant", () => {
  it("shows QA the open cells, the bugs and the latest CI runs", () => {
    const { text } = hubQa(demo("iryna.s").ctx, "tasks-issues");
    expect(text).toContain("open: AC-04 on web: fail; AC-04 on android: fail; AC-04 on ios: fail");
    expect(text).toContain("BUG-0012 high retest (backend, AC-04)");
    expect(text).toContain("Final decisions: return by iryna.s 2026-10-05 (BUG-0012 reproduces on all three clients)");
  });
  it("records QA's verdicts and refuses the final decision before autotests and verify", async () => {
    const { ctx, remote } = demo("iryna.s");
    expect((await hubVerdicts(ctx, "tasks-issues", [{ ac: "AC-04", platform: "web", verdict: "pass" }])).text).toMatch(/saved as branch hub\/iryna\.s\/verdicts-tasks-issues/);
    expect(git(remote, "branch", "--list", "hub/*")).toContain("verdicts-tasks-issues");
    expect((await hubDecide(ctx, "tasks-issues", "pass")).text).toMatch(/does not wait for a sign-off now/);
  });
  it("shows Ops the release and records the smoke check", async () => {
    const { ctx } = demo("bohdan.r");
    expect(hubRelease(ctx, "tasks-issues").text).toContain("1. [ ] Every team's production deploy is done");
    expect((await hubReleaseEdit(ctx, "returns-portal", { kind: "smoke", value: "passed" })).isError).toBeUndefined();
    expect((await hubReleaseEdit(demo("iryna.s").ctx, "returns-portal", { kind: "go", value: "go" })).text).toMatch(/hub-guard would refuse this/);
  });
});

describe("hub_record at screens, with the design drawn in Figma", () => {
  const SCREENS = [
    "---",
    'tool: "figma"',
    'design_version: "https://www.figma.com/design/KEY/Shop?node-id=40-0&version-id=7"',
    "---",
    "",
    "# Screens — returns-portal",
    "",
    "## Source",
    "",
    "- **Tool:** figma",
    "- **File:** https://www.figma.com/design/KEY/Shop",
    "",
    "## Screens",
    "",
    "### SCR-01 — Return form",
    "",
    "| State | Trigger | Components | Source-ref |",
    "|---|---|---|---|",
    "| default | the order is returnable | `Card` | 40:12 |",
    "| error | past 14 days | `InlineMessage` | 40:13 |",
    "",
  ].join("\n");
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00, 0xc3, 0x28]);

  it("at implement, points the developer to the approved snapshots and the pinned version, over the live file", () => {
    const { ctx } = demo("oleh.b");
    const F = join(ctx.open().root, "docs/features/bulk-order-export");
    mkdirSync(join(F, "design"), { recursive: true });
    writeFileSync(join(F, "screens.md"), SCREENS);
    writeFileSync(join(F, "design/SCR-01-default.png"), PNG);
    writeFileSync(join(F, "design/SCR-01-error.png"), PNG);
    const text = hubNext(ctx, "bulk-order-export", "implement").text;
    expect(text).toContain("The approved design: 2 snapshots of 1 screen in docs/features/bulk-order-export/design/");
    expect(text).toContain("the pinned version: https://www.figma.com/design/KEY/Shop?node-id=40-0&version-id=7");
    expect(text).toContain("where it differs, ask the designer");
  });

  it("at plan-tests, points QA to the screens and to each team's own design, and never asks them for a Figma version", async () => {
    const { ctx } = demo("iryna.s");
    const root = ctx.open().root;
    const F = join(root, "docs/features/bulk-order-export");
    // Before the plan.
    git(root, "rm", "-q", "docs/features/bulk-order-export/test-plan.md");
    writeFileSync(join(F, ".route"), "full\n");
    mkdirSync(join(F, "design"), { recursive: true });
    writeFileSync(join(F, "screens.md"), SCREENS.replace(/^design_version.*\n/m, ""));
    writeFileSync(join(F, "design/SCR-01-default.png"), PNG);
    writeFileSync(join(F, "design/SCR-01-error.png"), PNG);
    const text = hubNext(ctx, "bulk-order-export", "plan-tests").text;
    expect(text).toContain("/sdd:plan-tests bulk-order-export");
    expect(text).toContain("The approved design: 2 snapshots of 1 screen in docs/features/bulk-order-export/design/");
    expect(text).toMatch(/teams that build the screens.*web.*shop\/web-admin/s);
    writeFileSync(join(F, "test-plan.md"), "# Test plan\n\nNew.\n");
    expect((await hubRecord(ctx, "bulk-order-export", "plan-tests")).text).not.toContain("named version");
  });

  it("refuses until every state has its snapshot, then saves the images with screens.md stamped with their hash", async () => {
    const demoed = demo("daria.l");
    const events: { event: string }[] = [];
    const ctx = { ...demoed.ctx, record: (_slug: string, e: { event: string }) => void events.push(e) };
    const { remote } = demoed;
    const root = ctx.open().root;
    const F = join(root, "docs/features/returns-portal");
    mkdirSync(join(F, "design"), { recursive: true });
    writeFileSync(join(F, "screens.md"), SCREENS);
    writeFileSync(join(F, "design/SCR-01-default.png"), PNG);
    const first = await hubRecord(ctx, "returns-portal", "screens");
    expect(first.isError).toBe(true);
    expect(first.text).toContain("1 state has no snapshot in design/: SCR-01 error");
    expect(git(remote, "branch", "--list", "hub/*")).toBe("");
    // The stage has not finished while its result cannot be saved: a returned step would otherwise count as reworked.
    expect(events).toEqual([]);
    expect(first.text).not.toMatch(/^Recorded:/);

    writeFileSync(join(F, "design/SCR-01-error.png"), Buffer.concat([PNG, PNG]));
    const r = await hubRecord(ctx, "returns-portal", "screens");
    expect(r.isError, r.text).toBeUndefined();
    expect(r.text).toContain("The design's version is stamped in screens.md (design_hash) with its 2 snapshots.");
    expect(events).toMatchObject([{ event: "finished" }]);
    const branch = git(remote, "branch", "--list", "hub/*").replace("*", "").trim();
    const saved = refSource(remote, branch);
    expect(Buffer.from(saved.bytes!("docs/features/returns-portal/design/SCR-01-default.png")!)).toEqual(PNG);
    expect(parseScreensManifest(saved.read("docs/features/returns-portal/screens.md")!).designHash).toBe(designHashOf(saved, "returns-portal"));
  });
});

describe("hub_record at screens, with the design in Claude design", () => {
  it("records where the design is, asks for an image of each state, and saves them with the HTML to build from", async () => {
    const { ctx, remote } = demo("daria.l");
    const root = ctx.open().root;
    writeFileSync(join(root, "docs/design-system.md"), '---\ntool: "claude"\n---\n\n# Design system\n');
    const F = join(root, "docs/features/returns-portal");
    mkdirSync(join(F, "design"), { recursive: true });
    // SDD knows no Claude design: it wrote the wireframes inline, in code mode.
    writeFileSync(join(F, "screens.md"), '---\ntool: "code"\ndesign_version: "https://claude.ai/design/p/abc"\n---\n\n# Screens\n\n## Screens\n\n### SCR-01 — Return form\n\n| State | Trigger | Components | Source-ref |\n|---|---|---|---|\n| default | open | Card | wireframe below |\n');
    writeFileSync(join(F, "design/prototype.html"), "<!doctype html><title>Return form</title>");
    const first = await hubRecord(ctx, "returns-portal", "screens");
    expect(first.isError).toBe(true);
    expect(first.text).toContain("screens.md is drawn in claude, and 1 state has no snapshot in design/: SCR-01 default");
    writeFileSync(join(F, "design/SCR-01-default.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff]));
    const r = await hubRecord(ctx, "returns-portal", "screens");
    expect(r.isError, r.text).toBeUndefined();
    const branch = git(remote, "branch", "--list", "hub/*").replace("*", "").trim();
    const saved = refSource(remote, branch);
    const m = parseScreensManifest(saved.read("docs/features/returns-portal/screens.md")!);
    expect(m).toMatchObject({ tool: "claude", designVersion: "https://claude.ai/design/p/abc", designHash: designHashOf(saved, "returns-portal") });
    expect(saved.read("docs/features/returns-portal/design/prototype.html")).toContain("Return form");
  });
});

