// The site's actions: a sign-off or a return of a gate, through the same save the plugin uses.

import { catchUpMain, checkEdit, contractDrift, createSaver, editTeamFile, saveContract, saveDocumentEdit, pushFeatureBranch, teamCloneDir, saveAnswer, saveAssignment, saveDesignSystem, saveTaskCheck, saveBug, saveBugEdit, saveEstimate, saveFeatureDetails, savePeople, saveBuild, saveCases, saveHold, saveTeamRelease, saveLimits, saveSettings, saveValidation, saveRelease, saveSignoff, saveVerdicts, type Save, type SaveOutcome, type SaverOptions } from "@sdlc-hub/save";
import type { ActionHandler } from "@sdlc-hub/server";
import { settleChecklistItem, settleSadItem, type BugInput } from "@sdlc-hub/core";
import type { HeadlessRun } from "./headless.ts";

export interface ActionOptions {
  /** The product-specs checkout. */
  root: string;
  /** The git identity a person's commits carry. */
  identity: (user: string) => { name: string; email: string };
  pushOptions?: SaverOptions["pushOptions"];
  /** Opens the request after the push where the host takes no push options (GitHub). */
  propose?: SaverOptions["propose"];
  close?: SaverOptions["close"];
  nudge?: SaverOptions["nudge"];
  now?: () => Date;
  /** Called after a push; the demo's stand-in for the git host uses it. */
  afterPush?: (save: Save) => void;
  /** Who is in the group or organization on the host, for the Team page. */
  members?: () => Promise<{ users: string[] } | { error: string }>;
  /** What install set up, as the host has it now, for Settings. */
  checklist?: () => Promise<{ items: { ok: boolean; text: string }[] } | { error: string }>;
  /** Why this site may not save, when its hub is older than the one on main; saves then wait for a restart. */
  hubBehind?: () => string | undefined;
  /** Why the checkout may be older than main, after the last pull. */
  stale?: () => string | undefined;
  /** A read-only run of the person's assistant, for validation; only when the admin enabled headless runs. */
  headless?: HeadlessRun;
  /** The tests of a team or a QA group, from their clone on this computer, recorded as a local run. */
  runTests?: (run: { slug: string; team: string; server?: string }) => Promise<{ ok: boolean; text: string }>;
  /** Fetches main and hub-state and catches the checkout up; a page asks for it when it opens. */
  pull?: (o?: { fresh?: boolean }) => Promise<{ result: string }>;
}

const STATUS: Record<Exclude<SaveOutcome, { ok: true }>["code"], number> = { "bad-input": 400, "no-feature": 404, "not-waiting": 409, pending: 409, unchanged: 409, refused: 403, failed: 502 };
const iso = (d: Date) => d.toISOString().replace(/\.\d+Z$/, "Z");

export function actionHandler(o: ActionOptions): ActionHandler {
  const now = o.now ?? (() => new Date());
  /** The saves this site saw waiting to merge, to catch the checkout up once they merge. */
  const waiting = new Set<string>();
  let testing = false;
  const saver = (user: string) => createSaver({ root: o.root, identity: o.identity(user), now, ...(o.pushOptions ? { pushOptions: o.pushOptions } : {}), ...(o.propose ? { propose: o.propose } : {}), ...(o.close ? { close: o.close } : {}), ...(o.nudge ? { nudge: o.nudge } : {}) });

  /** A read-only validation run, for the PO and the feature's leads, when the admin turned headless runs on. Saves nothing. */
  async function validate(user: string, slug: unknown, ctx: Parameters<ActionHandler["handle"]>[4]) {
    if (!ctx.project.config.headless.enabled) return { status: 409, body: { error: "Headless runs are off. Copy /hub:validate into your assistant, or ask the admin to turn them on." } };
    if (!o.headless) return { status: 409, body: { error: "This site cannot start an assistant" } };
    if (typeof slug !== "string" || !ctx.state(slug)) return { status: 404, body: { error: "There is no such feature" } };
    const person = ctx.project.roles.people.find((p) => p.user === user);
    if (!person || !(person.roles.includes("po") || person.roles.includes("admin") || (person.roles.includes("dev") && person.lead))) return { status: 403, body: { error: "The PO and the team leads run a validation" } };
    const r = await o.headless(o.root, `/hub:validate ${slug}`);
    return r.ok ? { status: 200, body: { report: r.text, ...(r.costUsd !== undefined ? { costUsd: r.costUsd } : {}) } } : { status: 502, body: { error: r.error ?? "The run failed" } };
  }

  /** Settles an open item of a team's sad.md: who may, which item, and the push to the team's feat/<slug>. */
  function settle(user: string, b: Record<string, unknown>, ctx: Parameters<ActionHandler["handle"]>[4]) {
    const { slug, team, text, outcome, remove, work } = b;
    if (typeof slug !== "string" || typeof team !== "string" || typeof text !== "string" || typeof outcome !== "string" || (remove !== undefined && typeof remove !== "boolean") || (work !== undefined && typeof work !== "boolean"))
      return { status: 400, body: { error: "Give the feature, the team, the item and the outcome" } };
    const state = ctx.state(slug);
    if (!state) return { status: 404, body: { error: "There is no such feature" } };
    const person = ctx.project.roles.people.find((p) => p.user === user);
    const repo = ctx.project.config.teams.find((t) => t.id === team);
    if (!repo) return { status: 404, body: { error: `There is no team ${team}` } };
    if (!person?.roles.includes("dev") || person.team !== team) return { status: 403, body: { error: `A developer of the ${repo.name} team settles its design's open items, in its repository` } };
    const item = state.questions.find((q) => q.from === team && q.open && q.text === text);
    if (!item) return { status: 409, body: { error: "This item is no longer open in the team's published design" } };
    // sad.md's risks table, or the checklist a stage saved in its report (contracts/api-sync-report.md).
    const file = item.file ?? "sad.md";
    const settleIn = file === "sad.md" ? settleSadItem : settleChecklistItem;
    if (!outcome.trim()) return { status: 400, body: { error: "Write the outcome: what was decided, and by whom" } };
    if (work && remove) return { status: 400, body: { error: "An answer that needs a task keeps its row: the task is written from it" } };
    const short = text.length > 60 ? `${text.slice(0, 59)}…` : text;
    const r = editTeamFile({
      clone: teamCloneDir(o.root, repo.repo),
      slug,
      path: `docs/features/${slug}/${file}`,
      identity: o.identity(user),
      now,
      message: `${remove ? "Remove" : "Settle"} an open item of ${slug}: ${short}`,
      edit: (t) => settleIn(t, text, { outcome, by: user, date: iso(now()).slice(0, 10), ...(work ? { work: iso(now()).slice(11, 16) } : {}), ...(remove ? { remove: true } : {}) }),
    });
    return r.ok ? { status: 200, body: { text: r.text, at: iso(now()) } } : { status: 409, body: { error: r.error } };
  }

  return {
    async handle(method, path, user, body, ctx) {
      const b0 = (body ?? {}) as Record<string, unknown>;
      if (method === "GET" && path === "/checklist") {
        if (!ctx.project.roles.people.find((p) => p.user === user)?.roles.includes("admin")) return { status: 403, body: { error: "The host checklist is the admin's" } };
        return { status: 200, body: o.checklist ? await o.checklist() : { error: "This site does not read the host" } };
      }
      // For the contract team's developers: how feat/<slug> on the team's remote differs from the contract product-specs has.
      if (method === "GET" && path === "/contract-drift") {
        const slug = b0["slug"];
        const person = ctx.project.roles.people.find((p) => p.user === user);
        const contract = ctx.project.config.teams.find((t) => t.api_contract);
        if (typeof slug !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) return { status: 400, body: { error: "Name the feature" } };
        if (!contract || !person?.roles.includes("dev") || person.team !== contract.id) return { status: 200, body: { files: [], ahead: 0 } };
        const r = contractDrift(teamCloneDir(o.root, contract.repo), slug, ctx.specs);
        return "error" in r ? { status: 200, body: { files: [], ahead: 0, error: r.error } } : { status: 200, body: r };
      }
      if (method === "GET" && path === "/members") return { status: 200, body: o.members ? await o.members() : { error: "This site does not check membership" } };
      // The person's own push of a feature's branch of their team repository, from their clone, when they click it.
      if (method === "POST" && path === "/push") {
        const slug = b0["slug"];
        const person = ctx.project.roles.people.find((p) => p.user === user);
        const repo = ctx.project.config.teams.find((t) => t.id === person?.team)?.repo;
        if (typeof slug !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(slug)) return { status: 400, body: { error: "Name the feature" } };
        if (!person?.roles.includes("dev") || !repo) return { status: 403, body: { error: "Only a developer of a team pushes its repository" } };
        const r = await pushFeatureBranch(teamCloneDir(o.root, repo), slug);
        return r.ok ? { status: 200, body: { text: r.text } } : { status: 409, body: { error: r.error } };
      }
      // The person's own tests, with the command the admin set in Settings: nothing from the page reaches a shell.
      if (method === "POST" && path === "/run-tests") {
        const { slug, team, server } = b0;
        const person = ctx.project.roles.people.find((p) => p.user === user);
        const place = typeof team === "string" ? (ctx.project.config.teams.find((t) => t.id === team) ?? ctx.project.config.qa?.find((g) => g.id === team && g.repo)) : undefined;
        if (typeof slug !== "string" || !ctx.state(slug) || !place || (server !== undefined && !ctx.project.config.servers?.some((x) => x.id === server))) return { status: 400, body: { error: "Name the feature, whose tests to run and a server of the project" } };
        if (!person?.roles.some((r) => r === "qa" || r === "dev" || r === "admin")) return { status: 403, body: { error: "QA and developers run the tests" } };
        if (!o.runTests) return { status: 409, body: { error: "This site cannot run tests" } };
        if (testing) return { status: 409, body: { error: "Tests are running already on this computer" } };
        testing = true;
        try {
          const r = await o.runTests({ slug, team: place.id, ...(typeof server === "string" ? { server } : {}) });
          await o.pull?.({ fresh: true });
          ctx.emit("changed");
          return { status: 200, body: r };
        } finally {
          testing = false;
        }
      }
      // What an edit of a document would do, judged on this checkout. It saves nothing, so it runs in any state.
      if (method === "POST" && path === "/edit-check") {
        const r = checkEdit({ project: ctx.project, state: ctx.state, local: ctx.specs, user, slug: b0["slug"], path: b0["path"], base: b0["base"], text: b0["text"], at: iso(now()) });
        return r.ok ? { status: 200, body: { scope: r.scope, analysis: r.analysis, offered: r.offered } } : { status: STATUS[r.code], body: { error: r.error } };
      }
      // Pulling changes nothing on the host, so it runs even while this site's hub is older than main's.
      if (method === "POST" && path === "/pull") return { status: 200, body: o.pull ? await o.pull() : { result: "off" } };
      const behind = o.hubBehind?.();
      if (method === "GET" && path === "/saves" && behind) return { status: 200, body: { saves: saver(user).list().filter((x) => x.user === user), enabled: false, why: behind } };
      if (method === "POST" && behind) return { status: 409, body: { error: behind } };
      // A developer of a team settles an open item of the team's sad.md: one row, on feat/<slug> of the team's repository.
      if (method === "POST" && path === "/settle") return settle(user, b0, ctx);
      if (method === "GET" && path === "/saves") {
        const s = saver(user);
        await s.sendQueued();
        await s.nudge();
        for (const x of s.list()) if (x.state === "pending") waiting.add(x.branch);
        const list = s.refresh();
        // A save merged (seen here, or by the plugin's own look): the checkout takes the newer main, as hub sync
        // would, so the step moves on in the site too.
        const merged = list.filter((x) => x.state === "merged" && waiting.has(x.branch));
        if (merged.length) {
          merged.forEach((x) => waiting.delete(x.branch));
          catchUpMain(o.root);
        }
        const stale = o.stale?.();
        return { status: 200, body: { saves: list.filter((x) => x.user === user), enabled: true, ...(stale ? { stale } : {}) } };
      }
      if (method !== "POST") return { status: 404, body: { error: "No such action" } };
      const b = (body ?? {}) as Record<string, unknown>;
      if (path === "/validate") return validate(user, b["slug"], ctx);
      if (path === "/resolve") {
        const choice = b["choice"];
        if (typeof b["branch"] !== "string" || (choice !== "mine" && choice !== "newer")) return { status: 400, body: { error: "Name the save and choose mine or newer" } };
        if (!saver(user).list().some((x) => x.branch === b["branch"] && x.user === user)) return { status: 404, body: { error: "There is no such save of yours" } };
        try {
          const save = await saver(user).resolve(b["branch"], choice);
          ctx.emit("saves");
          if (save) o.afterPush?.(save);
          return { status: 200, body: { save: save ?? null } };
        } catch (e) {
          return { status: 409, body: { error: (e as Error).message } };
        }
      }
      const s = saver(user);
      const at = iso(now());
      const feature = { saver: s, project: ctx.project, state: ctx.state, local: ctx.specs, user, slug: b["slug"], at };
      const actions: Record<string, () => Promise<SaveOutcome>> = {
        "/signoff": () => saveSignoff({ ...feature, step: b["step"], decision: b["decision"], reason: b["reason"], bugs: b["bugs"] }),
        "/person": () => savePeople({ saver: s, project: ctx.project, local: ctx.specs, user, edit: b }),
        "/settings": () => saveSettings({ saver: s, project: ctx.project, user, edit: b["edit"] }),
        "/limits": () => saveLimits({ saver: s, project: ctx.project, user, team: b["team"], rules: b["rules"], noSkip: b["no_skip"] }),
        "/server": () => saveHold({ saver: s, project: ctx.project, user, server: b["server"], feature: b["feature"], tester: b["tester"], line: b["line"], at }),
        "/team-release": () => saveTeamRelease({ saver: s, project: ctx.project, user, id: b["id"], edit: b["edit"], at }),
        "/cases": () => saveCases({ saver: s, project: ctx.project, user, slug: b["slug"], add: b["add"], ...(b["id"] !== undefined ? { id: b["id"], edit: b["edit"] } : {}), at }),
        "/build": () => saveBuild({ ...feature, build: b["build"] }),
        "/verdicts": () => saveVerdicts({ ...feature, verdicts: b["verdicts"] }),
        "/bug": () => {
          const state = typeof b["slug"] === "string" ? ctx.state(b["slug"]) : undefined;
          const foundIn = state && ["verify", "autotests", "qa-final"].includes(state.current) ? state.current : undefined;
          return saveBug({ saver: s, project: ctx.project, user, slug: b["slug"], bug: (b["bug"] ?? {}) as Partial<BugInput>, at, ...(foundIn ? { foundIn } : {}) });
        },
        "/bug-edit": () => saveBugEdit({ ...feature, id: b["id"], edit: b["edit"] }),
        "/release": () => saveRelease({ ...feature, edit: b["edit"] }),
        "/details": () => saveFeatureDetails({ ...feature, edit: b["edit"] }),
        "/answer": () => saveAnswer({ ...feature, n: b["n"], answer: b["answer"] }),
        "/edit": () => saveDocumentEdit({ ...feature, path: b["path"], base: b["base"], text: b["text"], wording: b["wording"] }),
        // The contract merge request: the contract team's sad.md, data-model.md and contracts/ into product-specs.
        "/contract": () => {
          const contract = ctx.project.config.teams.find((t) => t.api_contract);
          return saveContract({ ...feature, clone: teamCloneDir(o.root, contract?.repo ?? "") });
        },
        "/assign": () => saveAssignment({ ...feature, team: b["team"], ...(b["step"] !== undefined ? { step: b["step"] } : { task: b["task"] }), owner: b["owner"] ?? null }),
        "/task-check": () => saveTaskCheck({ ...feature, team: b["team"], task: b["task"], decision: b["decision"], reason: b["reason"] }),
        "/estimate": () => saveEstimate({ ...feature, tokensM: b["tokens_m"] }),
        "/validation": () => saveValidation({ ...feature, report: b["report"] }),
        // The design system as /hub:adopt read it from Figma: the designer's first docs/design-system.md.
        "/design-system": () => saveDesignSystem({ saver: s, project: ctx.project, local: ctx.specs, user, source: b["source"] }),
      };
      const act = actions[path];
      if (!act) return { status: 404, body: { error: "No such action" } };
      const r = await act();
      if (!r.ok) return { status: STATUS[r.code], body: { error: r.error, ...(r.findings ? { findings: r.findings } : {}) } };
      ctx.emit("saves");
      o.afterPush?.(r.save);
      return { status: 202, body: { save: r.save } };
    },
  };
}
