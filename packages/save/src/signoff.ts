// A sign-off or a return of a gate, saved: checked with the same guard that runs at merge, on main as it is on the
// remote, and only then pushed. The site's action and the plugin's hub_signoff and hub_return both use this.

import { fileBytes, isBinaryPath, adoptChanges, answerQuestionChange, approvedFile, assignmentChange, passBlocker, taskCheckChange, type TaskCheckAction, contentHash, parseSignoffs, adoptSchema, designSystemChange, readAdoptions, ADOPT_SOURCES, type AdoptSource, awaitsSignoff, blocks, bugChange, featureDetailsChange, LINK_KINDS, caseAddChanges, caseEditChange, type CaseInput, teamReleaseChange, teamReleaseId, type TeamReleaseEdit, buildChange, holdChange, limitFiles, limitsChange, LIMIT_DO, type LimitRule, settingsChange, settingsEdit, bugEditChange, estimateChange, guard, guardSettings, validationChange, loadProject, peopleChange, platformsOf, releaseChange, signoffChange, verdictChange, verificationMatrix, type BugEdit, type BugInput, type FeatureDetailsEdit, type PeopleEdit, type ReleaseEdit, checkChanges, type CheckInput, type Change, type FeatureState, type FileSource, type Finding, type Project, type SignoffAction } from "@sdlc-hub/core";
import { Pending, Unchanged, type Save, type Saver } from "./index.ts";

export type SaveOutcome =
  | { ok: true; save: Save }
  | { ok: false; code: "bad-input" | "no-feature" | "not-waiting" | "pending" | "unchanged" | "refused" | "failed"; error: string; findings?: Finding[] };

export interface SignoffInput {
  saver: Saver;
  project: Project;
  state: (slug: string) => FeatureState | undefined;
  user: string;
  slug: unknown;
  step: unknown;
  decision: unknown;
  reason?: unknown;
  /** For a return at the final check: the bugs it sends back. */
  bugs?: unknown;
  /** product-specs as this machine has it, for the checks before anything is fetched. */
  local?: FileSource;
  /** The time the entry records, ISO 8601 without fractions. */
  at: string;
}

/** The step is not ready to be signed off on main: the reason says what is missing. */
export class NotReady extends Error {}

class Refused extends Error {
  constructor(readonly findings: Finding[]) {
    super(findings.map((f) => f.reason).join("; "));
  }
}

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

export async function saveSignoff(i: SignoffInput): Promise<SaveOutcome> {
  if (typeof i.slug !== "string" || !SLUG.test(i.slug) || typeof i.step !== "string" || (i.decision !== "pass" && i.decision !== "return" && i.decision !== "confirm" && i.decision !== "reply"))
    return { ok: false, code: "bad-input", error: "Give slug, step and decision (pass, return, confirm or reply)" };
  if (i.decision === "confirm") return saveConfirm(i, i.slug, i.step);
  if (i.decision === "reply") return saveReply(i, i.slug, i.step);
  const reason = typeof i.reason === "string" ? i.reason.trim() : "";
  if (i.decision === "return" && !reason) return { ok: false, code: "bad-input", error: "A return needs a reason" };
  const { slug, step } = { slug: i.slug, step: i.step };
  const bugs = Array.isArray(i.bugs) && i.bugs.every((b) => typeof b === "string" && /^BUG-\d{4,}$/.test(b)) ? (i.bugs as string[]) : undefined;
  if (i.bugs !== undefined && !bugs) return { ok: false, code: "bad-input", error: "Name bugs as BUG-NNNN" };
  const action: SignoffAction = i.decision === "pass" ? { decision: "pass", step } : { decision: "return", step, reason, ...(bugs?.length ? { bugs } : {}) };

  const state = i.state(slug);
  if (!state) return { ok: false, code: "no-feature", error: `There is no feature ${slug}` };
  if (!awaitsSignoff(i.project, state, step)) return { ok: false, code: "not-waiting", error: `${step} of ${slug} does not wait for a sign-off now` };
  // A sign-off approves what everyone can read: not a result that is only in someone's clone of a team repository.
  if (action.decision === "pass" && state.steps.find((s) => s.id === step)?.source === "local-clone")
    return { ok: false, code: "not-waiting", error: `${step} of ${slug} is only in a clone of the team's repository: push feat/${slug} first, so the others see what you sign off` };
  // The verify gate: every criterion passes or does not apply on every platform.
  if (step === "verify" && action.decision === "pass" && i.local) {
    const m = verificationMatrix(i.local, slug, platformsOf(i.project.config, state));
    if (!m.complete) return { ok: false, code: "not-waiting", error: m.criteria.length ? `Not every criterion passes yet: ${m.open.slice(0, 6).join("; ")}${m.open.length > 6 ? "; …" : ""}` : `The spec of ${slug} has no criteria to verify` };
  }
  // Only an earlier sign-off or return of the same step blocks this one, and only while it truly waits.
  if (i.saver.refresh().some((x) => x.state === "pending" && x.user === i.user && x.meta?.["kind"] === "signoff" && x.meta?.["slug"] === slug && x.meta?.["step"] === step))
    return { ok: false, code: "pending", error: `Your save for ${step} of ${slug} is still waiting to merge` };

  return checkedSave(i.saver, i.user, {
    label: `${action.decision === "pass" ? "signoff" : "return"}-${step}-${slug}`,
    title: `${action.decision === "pass" ? "Sign off" : "Return"} ${step} of ${slug}`,
    meta: { kind: "signoff", slug, step, decision: action.decision },
    build: (main, p) => {
      // This checkout may not have the newer main yet: a sign-off main already has is not made twice.
      if (action.decision === "pass" && signedOnMain(p, main, slug, step, i.user)) throw new Unchanged(`main has your sign-off of ${step} already; this checkout shows it once it has the newer main (node hub/cli.js sync)`);
      const blocked = action.decision === "pass" ? passBlocker(main, slug, step, p.flow) : undefined;
      if (blocked) throw new NotReady(blocked);
      return signoffChange(p, main, slug, i.user, action, i.at);
    },
    fallback: i.project,
  });
}

/** The step's last entry on main is this person's pass of the file as main has it now. */
function signedOnMain(p: Project, main: FileSource, slug: string, step: string, user: string): boolean {
  const path = `docs/features/${slug}/hub/signoffs.yaml`;
  const text = main.read(path);
  const entries = text ? (parseSignoffs(text, path).value ?? []) : [];
  const at = entries.findLastIndex((e) => e.step === step);
  const last = entries[at];
  if (last?.decision !== "pass" || last.user !== user) return false;
  // A later gate that returned the feature to this step or before it (qa-final to verify) asks for a new sign-off.
  const index = (id: string) => p.flow.steps.findIndex((s) => s.id === id);
  if (entries.slice(at + 1).some((e) => e.decision === "return" && index(e.returns_to ?? p.flow.steps[index(e.step)]?.gate?.returns_to ?? e.step) <= index(step) && index(step) <= index(e.step))) return false;
  const file = approvedFile(p, main, slug, step);
  const content = file ? main.read(file) : undefined;
  return content === undefined ? !last.hash : last.hash === contentHash(content);
}

/** Whoever reworks a returned step answers that nothing had to change, and why; the gate then asks its signers again. */
async function saveReply(i: SignoffInput, slug: string, step: string): Promise<SaveOutcome> {
  const reason = typeof i.reason === "string" ? i.reason.trim() : "";
  if (!reason) return { ok: false, code: "bad-input", error: "Say why nothing had to change: the one who returned it reads it" };
  const st = i.state(slug)?.steps.find((s) => s.id === step);
  if (!st) return { ok: false, code: "no-feature", error: `There is no step ${step} in ${slug}` };
  if (st.status !== "returned") return { ok: false, code: "not-waiting", error: `${step} of ${slug} was not returned` };
  if (!(st.waitingOn ?? []).includes(i.user)) return { ok: false, code: "not-waiting", error: `${step} of ${slug} came back to ${(st.waitingOn ?? []).join(", ") || "someone else"}, not to you` };
  return checkedSave(i.saver, i.user, {
    label: `reply-${step}-${slug}`,
    title: `Answer the return of ${step} of ${slug}`,
    meta: { kind: "signoff", slug, step, decision: "reply" },
    build: (main, p) => signoffChange(p, main, slug, i.user, { decision: "reply", step, reason }, i.at),
    fallback: i.project,
  });
}

/** "No change needed": the owner checked their step against what changed under it. The guard checks the owner. */
async function saveConfirm(i: SignoffInput, slug: string, step: string): Promise<SaveOutcome> {
  const state = i.state(slug);
  if (!state) return { ok: false, code: "no-feature", error: `There is no feature ${slug}` };
  const team = i.project.roles.people.find((p) => p.user === i.user)?.team;
  const spec = `docs/features/${slug}/spec.md`;
  // The PO's "only the wording changed" answers every recheck the spec caused; an owner's answers their own step.
  const wording = step === "specify" || step === "clarify";
  const r = wording ? state.rechecks.find((x) => x.because.some((c) => c.file === spec)) : state.rechecks.find((x) => x.step === step && (x.team === undefined || x.team === team));
  if (!r) return { ok: false, code: "not-waiting", error: wording ? `No document of ${slug} waits on a change of its spec` : `Nothing ${step} of ${slug} is built on changed since it landed` };
  if (i.saver.refresh().some((x) => x.state === "pending" && x.user === i.user && x.meta?.["kind"] === "signoff" && x.meta?.["slug"] === slug && x.meta?.["step"] === step))
    return { ok: false, code: "pending", error: `Your save for ${step} of ${slug} is still waiting to merge` };
  // An answer settled in the team's design is not in product-specs: the confirmation then names the spec.
  const action: SignoffAction = { decision: "confirm", step, file: wording ? spec : (r.because.find((c) => !c.answer)?.file ?? spec) };
  return checkedSave(i.saver, i.user, {
    label: `confirm-${step}-${slug}`,
    title: wording ? `Only the wording of ${slug}'s spec changed` : `Confirm ${step} of ${slug} still holds`,
    meta: { kind: "signoff", slug, step, decision: "confirm" },
    build: (main, p) => signoffChange(p, main, slug, i.user, action, i.at),
    fallback: i.project,
  });
}

export interface BugSaveInput {
  saver: Saver;
  project: Project;
  user: string;
  slug: unknown;
  bug: Partial<BugInput>;
  /** The step QA found it in, usually verify. */
  foundIn?: string;
  /** When it is filed: a pass recorded before it is checked again. */
  at?: string;
}

/** Files a bug: `hub/bugs/BUG-NNNN.md` in the feature, through a merge request. */
export async function saveBug(i: BugSaveInput): Promise<SaveOutcome> {
  if (typeof i.slug !== "string" || !SLUG.test(i.slug)) return { ok: false, code: "bad-input", error: "Give the feature's slug" };
  const b = i.bug;
  if (typeof b.title !== "string" || typeof b.team !== "string" || typeof b.severity !== "string") return { ok: false, code: "bad-input", error: "A bug needs a title, a team and a severity" };
  if (b.ac !== undefined && (typeof b.ac !== "string" || !/^AC-\d+[a-z]?$/.test(b.ac))) return { ok: false, code: "bad-input", error: "Write the criterion as AC-NN" };
  if (b.platforms !== undefined && (!Array.isArray(b.platforms) || !b.platforms.every((p) => typeof p === "string" && /^[a-z0-9-]+$/.test(p)))) return { ok: false, code: "bad-input", error: "Give the platforms as a list of names" };
  if (b.body !== undefined && typeof b.body !== "string") return { ok: false, code: "bad-input", error: "The description is text" };
  const slug = i.slug;
  const input: BugInput = { title: b.title, team: b.team, severity: b.severity, ...(b.ac ? { ac: b.ac } : {}), ...(b.platforms ? { platforms: b.platforms } : {}), ...(b.body ? { body: b.body } : {}) };
  try {
    bugChange({ read: () => undefined, list: () => [] }, slug, input, i.user, i.foundIn, i.project.config.teams.map((t) => t.id));
  } catch (e) {
    return { ok: false, code: "bad-input", error: (e as Error).message };
  }
  return checkedSave(i.saver, i.user, {
    label: `bug-${slug}`,
    title: `Bug in ${slug}: ${input.title.trim()}`,
    meta: { kind: "bug", slug },
    build: (main, p) => bugChange(main, slug, input, i.user, i.foundIn, p.config.teams.map((t) => t.id), i.at),
    fallback: i.project,
  });
}

/** Test cases: several new ones at once, another text for one, or its removal. */
export async function saveCases(i: { saver: Saver; project: Project; user: string; slug: unknown; add?: unknown; id?: unknown; edit?: unknown; at: string }): Promise<SaveOutcome> {
  if (typeof i.slug !== "string" || !SLUG.test(i.slug)) return { ok: false, code: "bad-input", error: "Give the feature's slug" };
  const slug = i.slug;
  const caseOf = (x: unknown): CaseInput | string => {
    const c = (x ?? {}) as Record<string, unknown>;
    const text = (k: string) => c[k] === undefined || typeof c[k] === "string";
    if (typeof c["title"] !== "string" || typeof c["expect"] !== "string") return "A case says what it checks and what must happen";
    const wrong = (["ac", "steps", "test", "from"] as const).find((k) => !text(k));
    if (wrong) return `The case's ${{ ac: "criterion", steps: "steps", test: "autotest", from: "source" }[wrong]} must be text`;
    if ((c["on"] !== undefined && !(Array.isArray(c["on"]) && c["on"].every((p) => typeof p === "string")))) return "A case's platforms are a list of names";
    if (c["run"] !== undefined && c["run"] !== "person" && c["run"] !== "autotest") return "A person or an autotest runs a case";
    const { title, ac, on, steps, expect, run, test, from } = c as unknown as CaseInput;
    return { title, expect, run: run ?? "person", ...(ac ? { ac } : {}), ...(on ? { on } : {}), ...(steps ? { steps } : {}), ...(test ? { test } : {}), ...(from ? { from } : {}) };
  };
  if (i.id !== undefined) {
    const id = i.id;
    const edit = i.edit === null ? null : caseOf(i.edit);
    if (typeof id !== "string" || typeof edit === "string") return { ok: false, code: "bad-input", error: typeof edit === "string" ? edit : "Name the case, such as TC-0001" };
    return checkedSave(i.saver, i.user, { label: `case-${id}-${slug}`, title: `${edit ? "Change" : "Remove"} the test case ${id} of ${slug}`, meta: { kind: "case", slug, case: id }, build: (main) => caseEditChange(main, slug, id, edit, i.user, i.at), fallback: i.project });
  }
  const add = Array.isArray(i.add) ? i.add.map(caseOf) : [];
  const bad = add.find((c) => typeof c === "string");
  if (!add.length || bad) return { ok: false, code: "bad-input", error: (bad as string | undefined) ?? "Give at least one case" };
  return checkedSave(i.saver, i.user, {
    label: `cases-${slug}`,
    title: add.length === 1 ? `Test case of ${slug}: ${(add[0] as CaseInput).title.trim()}` : `${add.length} test cases of ${slug}`,
    meta: { kind: "case", slug },
    build: (main) => caseAddChanges(main, slug, add as CaseInput[], i.user, i.at),
    fallback: i.project,
  });
}

export interface PeopleSaveInput {
  saver: Saver;
  project: Project;
  /** product-specs as this machine has it, to refuse a bad edit before anything is fetched. */
  local: FileSource;
  user: string;
  /** The request: { kind: "set", person } or { kind: "remove", user }. */
  edit: unknown;
}

const OS = ["macos", "linux", "windows"];
const ASSISTANTS = ["claude", "codex", "cursor"];

/** The edit a request asks for, or why it is not one. */
function peopleEdit(x: unknown): PeopleEdit | string {
  const b = (x ?? {}) as Record<string, unknown>;
  if (b["kind"] === "remove") return typeof b["user"] === "string" ? { kind: "remove", user: b["user"] } : "Name the person to remove";
  if (b["kind"] !== "set") return "Give kind: set or remove";
  const p = (b["person"] ?? {}) as Record<string, unknown>;
  const str = (k: string) => (typeof p[k] === "string" && (p[k] as string).trim() ? (p[k] as string).trim() : undefined);
  const user = str("user");
  const name = str("name");
  const roles = Array.isArray(p["roles"]) && p["roles"].every((r) => typeof r === "string") ? (p["roles"] as string[]) : undefined;
  if (!user || !name || !roles?.length) return "A person needs a username, a name and at least one role";
  const os = str("os");
  const assistant = str("assistant");
  if (os && !OS.includes(os)) return `The system is one of ${OS.join(", ")}`;
  if (assistant && !ASSISTANTS.includes(assistant)) return `The assistant is one of ${ASSISTANTS.join(", ")}`;
  const team = str("team");
  return {
    kind: "set",
    person: { user, name, roles, ...(team ? { team } : {}), ...(p["lead"] === true ? { lead: true } : {}), ...(os ? { os: os as "macos" } : {}), ...(assistant ? { assistant: assistant as "claude" } : {}) },
  };
}

/** Adds, changes or removes a person in .hub/roles.yaml. Only the admin passes the guard. */
export async function savePeople(i: PeopleSaveInput): Promise<SaveOutcome> {
  const edit = peopleEdit(i.edit);
  if (typeof edit === "string") return { ok: false, code: "bad-input", error: edit };
  try {
    peopleChange(i.local, i.project.config, edit);
  } catch (e) {
    return { ok: false, code: "bad-input", error: (e as Error).message };
  }
  const who = edit.kind === "set" ? edit.person.user : edit.user;
  const isNew = edit.kind === "set" && !i.project.roles.people.some((p) => p.user === who);
  const verb = edit.kind === "remove" ? "Remove" : isNew ? "Add" : "Change";
  return checkedSave(i.saver, i.user, {
    label: `people-${verb.toLowerCase()}-${who}`,
    title: `${verb} ${who} on the Team page`,
    meta: { kind: "person", person: who, action: verb.toLowerCase() },
    build: (main, p) => peopleChange(main, p.config, edit),
    fallback: i.project,
  });
}

/**
 * Saves the restrictions for the assistants: the project's, by the admin, with the assistants' files of product-specs in
 * the same request; or a team's, by its lead or the admin, which hub-fanout takes to the team's repository.
 */
export async function saveLimits(i: { saver: Saver; project: Project; user: string; team: unknown; rules: unknown; noSkip: unknown }): Promise<SaveOutcome> {
  const bad = (error: string): SaveOutcome => ({ ok: false, code: "bad-input", error });
  const { team, rules } = i;
  if (team !== undefined && team !== null && (typeof team !== "string" || !i.project.config.teams.some((t) => t.id === team))) return bad("There is no such team");
  if (!Array.isArray(rules) || !rules.every((r: unknown) => !!r && typeof r === "object" && (LIMIT_DO as readonly unknown[]).includes((r as LimitRule).do) && typeof (r as LimitRule).which === "string" && ((r as LimitRule).why === undefined || typeof (r as LimitRule).why === "string"))) return bad("Send the restrictions as a list");
  const me = i.project.roles.people.find((p) => p.user === i.user);
  const admin = !!me?.roles.includes("admin");
  if (!admin && !(typeof team === "string" && me?.lead && me.team === team)) return { ok: false, code: "refused", error: typeof team === "string" ? "The team's lead or the admin adds restrictions for a team" : "Only the admin sets the restrictions of the whole project" };
  const edit = { ...(typeof team === "string" ? { team } : {}), rules: rules as LimitRule[], ...(i.noSkip === true ? { no_skip: true } : {}) };
  return checkedSave(i.saver, i.user, {
    label: typeof team === "string" ? `limits-${team}` : "limits",
    title: typeof team === "string" ? `Change the assistants' restrictions of ${team}` : "Change the assistants' restrictions",
    meta: { kind: "limits", ...(typeof team === "string" ? { team } : {}) },
    build: (main, p) => {
      const c = limitsChange(main, edit);
      if (c === "Nothing to change") throw new Unchanged("Nothing to save: main already has these restrictions");
      if (typeof c === "string") throw new Error(c);
      if (edit.team) return c;
      const { files, problem } = limitFiles((x) => main.read(x), { rules: edit.rules, ...(edit.no_skip ? { no_skip: true } : {}) }, { codex: p.config.assistants.includes("codex") });
      if (problem) throw new Error(problem);
      return [c, ...Object.entries(files).map(([path, next]) => ({ path, ...(main.read(path) !== undefined ? { base: main.read(path)! } : {}), ...(next !== null ? { next } : {}) }))];
    },
    fallback: i.project,
  });
}

/** Holds a test server for a feature, or frees it. */
export async function saveHold(i: { saver: Saver; project: Project; user: string; server: unknown; feature: unknown; tester: unknown; line?: unknown; at: string }): Promise<SaveOutcome> {
  const { server, feature, tester, line } = i;
  if (typeof server !== "string" || (feature !== null && typeof feature !== "string") || (tester !== undefined && typeof tester !== "string") || (line !== undefined && line !== "wait" && line !== "leave")) return { ok: false, code: "bad-input", error: "Name the server, and the feature or null to free it" };
  return checkedSave(i.saver, i.user, {
    label: `server-${server}`,
    title: feature === null ? `Free ${server}` : line === "leave" ? `${feature} no longer waits for ${server}` : line ? `${feature} waits for ${server}` : `Hold ${server} for ${feature}`,
    meta: { kind: "server", server },
    build: (main, p) => holdChange(main, p.config, p.roles, server, feature === null ? "free" : line === "leave" ? { leave: feature } : { feature, ...(line ? { wait: true } : {}), ...(tester ? { tester } : {}) }, i.user, i.at),
    fallback: i.project,
  });
}

/** A test build for QA: a link to install it from. */
export async function saveBuild(i: FeatureSaveInput & { build: unknown }): Promise<SaveOutcome> {
  const slug = i.slug;
  const b = (i.build ?? {}) as Record<string, unknown>;
  if (typeof slug !== "string" || !i.state(slug)) return { ok: false, code: "no-feature", error: "There is no such feature" };
  if (typeof b["team"] !== "string" || typeof b["version"] !== "string" || typeof b["url"] !== "string" || (b["fixes"] !== undefined && !(Array.isArray(b["fixes"]) && b["fixes"].every((x) => typeof x === "string")))) return { ok: false, code: "bad-input", error: "Give the team, the version and the link" };
  const build = { team: b["team"], version: b["version"], url: b["url"], ...(b["fixes"] ? { fixes: b["fixes"] as string[] } : {}) };
  return checkedSave(i.saver, i.user, {
    label: `build-${build.team}-${slug}`,
    title: `Build ${build.version} of ${build.team} for ${slug}`,
    meta: { kind: "build", slug, team: build.team },
    build: (main, p) => buildChange(main, p.config, slug, build, i.user, i.at),
    fallback: i.project,
  });
}

export interface SettingsSaveInput {
  saver: Saver;
  project: Project;
  user: string;
  edit: unknown;
}

/** Changes .hub/config.yaml from Settings. Only the admin passes the guard, in any guard mode. */
export async function saveSettings(i: SettingsSaveInput): Promise<SaveOutcome> {
  const edit = settingsEdit(i.edit);
  if (typeof edit === "string") return { ok: false, code: "bad-input", error: edit };
  if (!i.project.roles.people.find((p) => p.user === i.user)?.roles.includes("admin")) return { ok: false, code: "refused", error: "Only the admin changes Settings" };
  return checkedSave(i.saver, i.user, {
    label: "settings",
    title: "Change Settings",
    meta: { kind: "settings" },
    build: (main) => {
      const c = settingsChange(main.read(".hub/config.yaml") ?? "", edit);
      if (c === "Nothing to change") throw new Unchanged("Nothing to save: main already has these settings");
      if (typeof c === "string") throw new Error(c);
      return c;
    },
    fallback: i.project,
  });
}

export interface FeatureSaveInput {
  saver: Saver;
  project: Project;
  state: (slug: string) => FeatureState | undefined;
  local: FileSource;
  user: string;
  slug: unknown;
  at: string;
}

/** Checks the slug and returns the feature's state, or why not. */
export function feature(i: Pick<FeatureSaveInput, "slug" | "state">): { slug: string; state: FeatureState } | SaveOutcome {
  if (typeof i.slug !== "string" || !SLUG.test(i.slug)) return { ok: false, code: "bad-input", error: "Give the feature's slug" };
  const state = i.state(i.slug);
  return state ? { slug: i.slug, state } : { ok: false, code: "no-feature", error: `There is no feature ${i.slug}` };
}
export const isOutcome = (x: unknown): x is SaveOutcome => typeof x === "object" && x !== null && "ok" in x;

/** QA's verdicts at verify, appended to hub/verification.yaml. */
export async function saveVerdicts(i: FeatureSaveInput & { verdicts: unknown; /** From the site: a pass closes a fixed bug, a fail files or opens one again. */ withBugs?: boolean }): Promise<SaveOutcome> {
  const f = feature(i);
  if (isOutcome(f)) return f;
  if (!Array.isArray(i.verdicts) || !i.verdicts.every((v) => v && typeof v === "object")) return { ok: false, code: "bad-input", error: "Give the verdicts" };
  const verdicts = i.verdicts as CheckInput[];
  const platforms = platformsOf(i.project.config, f.state);
  const foundIn = ["verify", "autotests", "qa-final"].includes(f.state.current) ? f.state.current : undefined;
  if (i.withBugs && verdicts.some((v) => v.newBug !== undefined && (typeof v.newBug !== "object" || !v.newBug || !(["title", "severity", "team"] as const).every((k) => typeof v.newBug![k] === "string")))) return { ok: false, code: "bad-input", error: "A new bug needs what you saw, how bad it is and its team" };
  try {
    if (i.withBugs) for (const v of verdicts) if (v.newBug) bugChange({ read: () => undefined, list: () => [] }, f.slug, { title: v.newBug.title, severity: v.newBug.severity, team: v.newBug.team }, i.user, foundIn, i.project.config.teams.map((t) => t.id));
    verdictChange(i.local, f.slug, platforms, i.withBugs ? verdicts.map(({ newBug, ...v }) => (newBug && v.verdict === "fail" ? { ...v, bugs: ["BUG-0000"] } : v)) : verdicts, i.user, i.at, { bugs: false });
  } catch (e) {
    return { ok: false, code: "bad-input", error: (e as Error).message };
  }
  return checkedSave(i.saver, i.user, {
    label: `verdicts-${f.slug}`,
    title: `Verdicts for ${f.slug}: ${verdicts.map((v) => `${v.ac} ${v.platform} ${v.verdict}`).join(", ")}`.slice(0, 200),
    meta: { kind: "verdicts", slug: f.slug },
    build: (main, p) => (i.withBugs ? checkChanges(main, p.config, f.slug, platforms, verdicts.map(({ ac, platform, verdict, bugs, newBug }) => ({ ac, platform, verdict, ...(bugs ? { bugs } : {}), ...(newBug ? { newBug: { title: newBug.title, severity: newBug.severity, team: newBug.team } } : {}) })), i.user, i.at, foundIn) : verdictChange(main, f.slug, platforms, verdicts, i.user, i.at)),
    fallback: i.project,
  });
}

/** A bug's status, severity, team or title. */
export async function saveBugEdit(i: FeatureSaveInput & { id: unknown; edit: unknown }): Promise<SaveOutcome> {
  const f = feature(i);
  if (isOutcome(f)) return f;
  if (typeof i.id !== "string" || !/^BUG-\d{4,}$/.test(i.id)) return { ok: false, code: "bad-input", error: "Name the bug as BUG-NNNN" };
  const raw = (i.edit ?? {}) as Record<string, unknown>;
  const edit: BugEdit = Object.fromEntries(["status", "severity", "team", "title", "reason"].filter((k) => typeof raw[k] === "string").map((k) => [k, raw[k]]));
  if (!Object.keys(edit).length) return { ok: false, code: "bad-input", error: "Change the status, severity, team or title" };
  const id = i.id;
  const teams = i.project.config.teams.map((t) => t.id);
  try {
    bugEditChange(i.local, f.slug, id, edit, teams);
  } catch (e) {
    return { ok: false, code: "bad-input", error: (e as Error).message };
  }
  return checkedSave(i.saver, i.user, {
    label: `bug-${id}`,
    title: `${id} in ${f.slug}: ${Object.entries(edit).map(([k, v]) => `${k} ${v}`).join(", ")}`,
    meta: { kind: "bug", slug: f.slug, bug: id },
    build: (main) => bugEditChange(main, f.slug, id, edit, teams),
    fallback: i.project,
  });
}

/** A field of release.yaml: the smoke check, the checklist and the rollout (Ops), the go or no-go (PM). */
export async function saveRelease(i: FeatureSaveInput & { edit: unknown }): Promise<SaveOutcome> {
  const f = feature(i);
  if (isOutcome(f)) return f;
  const e = (i.edit ?? {}) as Record<string, unknown>;
  // What Ops records one by one or several together: checklist items and versions.
  const item = (e: Record<string, unknown>) =>
    (e["kind"] === "check" && typeof e["item"] === "string" && typeof e["done"] === "boolean") ||
    (e["kind"] === "add-item" && typeof e["item"] === "string") ||
    (e["kind"] === "version" && typeof e["team"] === "string" && typeof e["value"] === "string");
  const ok =
    item(e) ||
    (e["kind"] === "batch" && Array.isArray(e["edits"]) && e["edits"].length > 0 && e["edits"].every((x) => !!x && typeof x === "object" && item(x as Record<string, unknown>))) ||
    (e["kind"] === "smoke" && ["pending", "passed", "failed"].includes(e["value"] as string)) ||
    (e["kind"] === "go" && ["go", "no-go"].includes(e["value"] as string) && (e["reason"] === undefined || typeof e["reason"] === "string")) ||
    (e["kind"] === "rollout" && typeof e["stage"] === "number");
  if (!ok) return { ok: false, code: "bad-input", error: "Not a release change the site knows" };
  const edit = e as ReleaseEdit;
  try {
    releaseChange(i.local, i.project.flow, f.slug, edit, i.user, i.at);
  } catch (err) {
    return { ok: false, code: "bad-input", error: (err as Error).message };
  }
  const what = edit.kind === "batch" ? "the checklist and versions" : edit.kind === "smoke" ? `staging smoke ${edit.value}` : edit.kind === "go" ? edit.value : edit.kind === "rollout" ? `rollout ${edit.stage}%` : edit.kind === "version" ? `${edit.team} version ${edit.value || "cleared"}` : edit.kind === "check" ? `${edit.done ? "done" : "not done"}: ${edit.item}` : `new item: ${edit.item}`;
  return checkedSave(i.saver, i.user, {
    label: `release-${edit.kind}-${f.slug}`,
    title: `Release of ${f.slug}: ${what}`,
    meta: { kind: "release", slug: f.slug, field: edit.kind },
    build: (main, p) => releaseChange(main, p.flow, f.slug, edit, i.user, i.at),
    fallback: i.project,
  });
}

/** A release of one team: what is in it, its notes, and how far it is out. */
export async function saveTeamRelease(i: { saver: Saver; project: Project; user: string; id: unknown; edit: unknown; at: string }): Promise<SaveOutcome> {
  const e = (i.edit ?? {}) as Record<string, unknown>;
  const list = (x: unknown) => Array.isArray(x) && x.every((y) => typeof y === "string");
  const text = (x: unknown) => typeof x === "string";
  const known =
    (e["kind"] === "create" && text(e["team"]) && text(e["version"]) && list(e["features"]) && list(e["bugs"])) ||
    (e["kind"] === "add" && list(e["features"]) && list(e["bugs"])) ||
    (e["kind"] === "take-out" && text(e["item"])) ||
    (e["kind"] === "text" && (e["notes"] === undefined || text(e["notes"])) && (e["version"] === undefined || text(e["version"]))) ||
    e["kind"] === "sent" ||
    (e["kind"] === "rollout" && typeof e["stage"] === "number") ||
    e["kind"] === "remove";
  if (!known || (e["kind"] !== "create" && typeof i.id !== "string")) return { ok: false, code: "bad-input", error: "Not a release change the site knows" };
  const edit = e as TeamReleaseEdit;
  const id = edit.kind === "create" ? teamReleaseId(edit.team, edit.version) : (i.id as string);
  const what = { create: "new release", add: "add to it", "take-out": "take out of it", text: "notes and version", sent: "sent to the store", rollout: edit.kind === "rollout" ? `rollout ${edit.stage}%` : "", remove: "remove" }[edit.kind];
  return checkedSave(i.saver, i.user, {
    label: `release-${edit.kind}-${id}`,
    title: `Release ${id}: ${what}`,
    meta: { kind: "team-release", release: id },
    build: (main, p) => teamReleaseChange(main, p.config, p.roles, edit.kind === "create" ? null : id, edit, i.user, i.at),
    fallback: i.project,
  });
}

/** The PM's token estimate of a feature, low and high, in millions. */
export async function saveEstimate(i: FeatureSaveInput & { tokensM: unknown }): Promise<SaveOutcome> {
  const f = feature(i);
  if (isOutcome(f)) return f;
  const t = i.tokensM;
  if (!Array.isArray(t) || t.length !== 2 || !t.every((x) => typeof x === "number")) return { ok: false, code: "bad-input", error: "Give the low and the high estimate in millions of tokens" };
  const range = t as [number, number];
  try {
    estimateChange(i.local, f.slug, range);
  } catch (e) {
    return { ok: false, code: "bad-input", error: (e as Error).message };
  }
  return checkedSave(i.saver, i.user, {
    label: `estimate-${f.slug}`,
    title: `Token estimate of ${f.slug}: ${range[0]} to ${range[1]} million`,
    meta: { kind: "estimate", slug: f.slug },
    build: (main) => estimateChange(main, f.slug, range),
    fallback: i.project,
  });
}

/**
 * The lead's check of a task a developer of the team did: accept, or return with the reason. Or the developer's own
 * "check it again" once a returned task is fixed.
 */
export async function saveTaskCheck(i: FeatureSaveInput & { team: unknown; task: unknown; decision: unknown; reason?: unknown }): Promise<SaveOutcome> {
  const f = feature(i);
  if (isOutcome(f)) return f;
  if (typeof i.team !== "string" || typeof i.task !== "string" || (i.decision !== "accept" && i.decision !== "return" && i.decision !== "ready")) return { ok: false, code: "bad-input", error: "Give the team, the task and the decision (accept, return or ready)" };
  const reason = typeof i.reason === "string" ? i.reason.trim() : "";
  if (i.decision === "return" && !reason) return { ok: false, code: "bad-input", error: "A return needs a reason: the developer reads it" };
  const d = f.state.delegated.find((x) => x.team === i.team && x.task === i.task);
  if (!d) return { ok: false, code: "not-waiting", error: `${i.team} ${i.task} of ${f.slug} is not a task a lead gave to another developer` };
  if (i.decision === "ready") {
    if (d.owner !== i.user) return { ok: false, code: "not-waiting", error: `${i.team} ${i.task} is ${d.owner}'s task, not yours` };
    if (d.check !== "returned") return { ok: false, code: "not-waiting", error: `${i.team} ${i.task} was not returned to you` };
  } else if (d.check !== "awaits") return { ok: false, code: "not-waiting", error: d.check === "working" ? `${i.team} ${i.task} is not done yet` : `${i.team} ${i.task} is ${d.check} already` };
  const action: TaskCheckAction = { team: i.team, task: i.task, decision: i.decision, ...(reason ? { reason } : {}) };
  const what = i.decision === "accept" ? "Accept" : i.decision === "return" ? "Return" : "Check again";
  return checkedSave(i.saver, i.user, {
    label: `task-${i.decision}-${i.team}-${i.task.toLowerCase()}-${f.slug}`,
    title: `${what} ${i.team} ${i.task} of ${f.slug}`,
    meta: { kind: "task-check", slug: f.slug, team: i.team, task: i.task, decision: i.decision },
    build: (main) => taskCheckChange(main, f.slug, i.user, action, i.at),
    fallback: i.project,
  });
}

/** The lead gives a task of the team to a developer of it, or keeps it (owner null), from the Tasks screen. */
export async function saveAssignment(i: FeatureSaveInput & { team: unknown; task?: unknown; step?: unknown; owner: unknown }): Promise<SaveOutcome> {
  const f = feature(i);
  if (isOutcome(f)) return f;
  if (i.step !== undefined) return saveStepAssignment(i, f);
  if (typeof i.team !== "string" || typeof i.task !== "string" || (i.owner !== null && typeof i.owner !== "string")) return { ok: false, code: "bad-input", error: "Give the team, the task and the developer (or none, for the lead)" };
  const team = f.state.teams.find((t) => t.id === i.team);
  if (!team?.snapshot?.tracker?.some((r) => r.id === i.task)) return { ok: false, code: "no-feature", error: `${i.team} has no task ${i.task} in ${f.slug}` };
  const lead = f.state.delegated.find((d) => d.team === i.team)?.lead ?? i.project.roles.people.find((p) => p.team === i.team && p.lead)?.user;
  // The lead keeps a task given back to them: that is no owner, not the lead's name.
  const owner = i.owner === "" || i.owner === lead ? null : (i.owner as string | null);
  const now = f.state.owners.find((o) => o.team === i.team && o.task === i.task)?.owner ?? null;
  if ((now === lead ? null : now) === owner) return { ok: false, code: "unchanged", error: `${i.team} ${i.task} is ${owner ? `${owner}'s` : "the lead's"} already` };
  if (f.state.delegated.some((d) => d.team === i.team && d.task === i.task && d.check === "accepted")) return { ok: false, code: "not-waiting", error: `${i.team} ${i.task} is accepted already: it stays with whoever did it` };
  const who = owner ?? "the lead";
  return checkedSave(i.saver, i.user, {
    label: `assign-${i.team}-${i.task.toLowerCase()}-${f.slug}`,
    title: `Give ${i.team} ${i.task} of ${f.slug} to ${who}`,
    meta: { kind: "assign", slug: f.slug, team: i.team, task: i.task },
    build: (main) => assignmentChange(main, f.slug, i.user, { team: i.team as string, task: i.task as string, owner }, i.at),
    fallback: i.project,
  });
}

/** The lead gives a whole step of Engineering for the team to a developer of it, or keeps it (owner null). */
async function saveStepAssignment(i: FeatureSaveInput & { team: unknown; step?: unknown; owner: unknown }, f: { slug: string; state: FeatureState }): Promise<SaveOutcome> {
  if (typeof i.team !== "string" || typeof i.step !== "string" || (i.owner !== null && typeof i.owner !== "string")) return { ok: false, code: "bad-input", error: "Give the team, the step and the developer (or none, for the lead)" };
  const step = i.project.flow.steps.find((s) => s.id === i.step);
  if (!step || step.role !== "dev" || i.step === "implement") return { ok: false, code: "bad-input", error: i.step === "implement" ? "implement is given out task by task, on the Tasks screen" : `${i.step} is not a step of Engineering` };
  const st = f.state.steps.find((s) => s.id === i.step);
  if (st?.status === "done" || st?.status === "skipped") return { ok: false, code: "not-waiting", error: `${i.step} of ${f.slug} is ${st.status}` };
  const inContract = i.project.engine.steps[i.step]?.in === "contract" && f.state.contractTeam;
  if (inContract ? i.team !== f.state.contractTeam : !f.state.teams.some((t) => t.id === i.team)) return { ok: false, code: "bad-input", error: inContract ? `${i.step} runs in the ${f.state.contractTeam} team's repository: its lead gives it out` : `${i.team} is not a team of ${f.slug}` };
  const lead = i.project.roles.people.find((p) => p.team === i.team && p.lead && p.roles.includes("dev"))?.user;
  const owner = i.owner === "" || i.owner === lead ? null : (i.owner as string | null);
  const now = f.state.stepOwners.find((o) => o.step === i.step && o.team === i.team)?.owner ?? null;
  if (now === owner) return { ok: false, code: "unchanged", error: `${i.step} of ${i.team} is ${owner ? `${owner}'s` : "the lead's"} already` };
  return checkedSave(i.saver, i.user, {
    label: `assign-${i.step}-${i.team}-${f.slug}`,
    title: `Give ${i.step} of ${f.slug} (${i.team}) to ${owner ?? "the lead"}`,
    meta: { kind: "assign", slug: f.slug, team: i.team, step: i.step },
    build: (main) => assignmentChange(main, f.slug, i.user, { team: i.team as string, step: i.step as string, owner }, i.at),
    fallback: i.project,
  });
}

/** The PO answers an open question of the spec on the site: spec.md through a merge request in their name. */
export async function saveAnswer(i: FeatureSaveInput & { n: unknown; answer: unknown }): Promise<SaveOutcome> {
  const f = feature(i);
  if (isOutcome(f)) return f;
  if (typeof i.n !== "number" || !Number.isInteger(i.n) || typeof i.answer !== "string" || !i.answer.trim()) return { ok: false, code: "bad-input", error: "Give the question's number and the answer" };
  const n = i.n;
  const answer = i.answer;
  try {
    answerQuestionChange(i.local, f.slug, n, answer);
  } catch (e) {
    return { ok: false, code: "bad-input", error: (e as Error).message };
  }
  return checkedSave(i.saver, i.user, {
    label: `answer-q${n}-${f.slug}`,
    title: `Answer open question ${n} of ${f.slug}`,
    meta: { kind: "answer", slug: f.slug, n: String(n) },
    build: (main, p) => {
      const spec = answerQuestionChange(main, f.slug, n, answer);
      // clarify approves this spec, "every open question closed or deferred": the PO who answers signs it again with
      // the spec as it is now, so the answer does not turn its sign-off stale.
      const path = `docs/features/${f.slug}/hub/signoffs.yaml`;
      const text = main.read(path);
      const last = (text ? (parseSignoffs(text, path).value ?? []) : []).filter((e) => e.step === "clarify" && (e.decision === "pass" || e.decision === "return")).at(-1);
      const po = p.roles.people.find((x) => x.user === i.user)?.roles.includes("po");
      if (last?.decision !== "pass" || !po) return spec;
      const after: FileSource = { ...main, read: (x: string) => (x === spec.path ? spec.next : main.read(x)) };
      return [spec, signoffChange(p, after, f.slug, i.user, { decision: "pass", step: "clarify" }, i.at)];
    },
    fallback: i.project,
  });
}

/** A validation report, saved as a new file in hub/validation/. */
/** The PM's light edits of a feature: its title and links. */
export async function saveFeatureDetails(i: FeatureSaveInput & { edit: unknown }): Promise<SaveOutcome> {
  const f = feature(i);
  if (isOutcome(f)) return f;
  const e = (i.edit ?? {}) as Record<string, unknown>;
  const links = (e["links"] ?? {}) as Record<string, unknown>;
  const teams = e["teams"];
  const ok =
    (e["title"] === undefined || typeof e["title"] === "string") &&
    !!links && typeof links === "object" &&
    Object.entries(links).every(([k, v]) => (LINK_KINDS as readonly string[]).includes(k) && typeof v === "string") &&
    (teams === undefined || (!!teams && typeof teams === "object" && Object.values(teams).every((t) => !!t && typeof (t as { lead?: unknown }).lead === "string"))) &&
    (e["ui"] === undefined || typeof e["ui"] === "boolean") &&
    Object.keys(e).every((k) => ["title", "links", "teams", "ui"].includes(k));
  if (!ok) return { ok: false, code: "bad-input", error: "Change the title, the links, the teams or whether it has a user interface" };
  const edit = e as FeatureDetailsEdit;
  const known = { teams: i.project.config.teams.map((t) => t.id), people: i.project.roles.people };
  try {
    featureDetailsChange(i.local, f.slug, edit, i.project.config.tracker, known);
  } catch (err) {
    const msg = (err as Error).message;
    return { ok: false, code: msg === "Nothing to change" ? "unchanged" : "bad-input", error: msg };
  }
  return checkedSave(i.saver, i.user, {
    label: `details-${f.slug}`,
    title: `Details of ${f.slug}`,
    meta: { kind: "details", slug: f.slug },
    build: (main) => featureDetailsChange(main, f.slug, edit, i.project.config.tracker, known),
    fallback: i.project,
  });
}

export async function saveValidation(i: FeatureSaveInput & { report: unknown }): Promise<SaveOutcome> {
  const f = feature(i);
  if (isOutcome(f)) return f;
  if (typeof i.report !== "string" || !i.report.trim()) return { ok: false, code: "bad-input", error: "The report is empty" };
  const report = i.report;
  return checkedSave(i.saver, i.user, {
    label: `validation-${f.slug}`,
    title: `Validation report of ${f.slug}`,
    meta: { kind: "validation", slug: f.slug },
    build: () => validationChange(f.slug, report, i.at),
    fallback: i.project,
  });
}

/** What /hub:adopt read from a source: docs/adopt/<source>.yaml and .md, replacing the source's last proposal. */
export async function saveAdoption(i: { saver: Saver; project: Project; user: string; source: unknown; items: unknown; report: unknown; at: string }): Promise<SaveOutcome> {
  if (typeof i.source !== "string" || !(ADOPT_SOURCES as readonly string[]).includes(i.source)) return { ok: false, code: "bad-input", error: `Name the source: ${ADOPT_SOURCES.join(", ")}` };
  if (typeof i.report !== "string" || !i.report.trim()) return { ok: false, code: "bad-input", error: "Write the report for people" };
  const parsed = adoptSchema.safeParse({ schema_version: 1, source: i.source, read_at: i.at, items: i.items });
  if (!parsed.success) return { ok: false, code: "bad-input", error: parsed.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ") };
  const a = parsed.data;
  const report = i.report;
  return checkedSave(i.saver, i.user, {
    label: `adopt-${a.source}`,
    title: `What ${a.source} already has, for the hub: ${a.items.length} item${a.items.length === 1 ? "" : "s"}`,
    meta: { kind: "adopt", source: a.source },
    build: (main) => adoptChanges(main, a, report),
    fallback: i.project,
  });
}

/** The design system's first version, from the Figma proposal: docs/design-system.md, the designer's. */
export async function saveDesignSystem(i: { saver: Saver; project: Project; local: FileSource; user: string; source: unknown }): Promise<SaveOutcome> {
  const source = (typeof i.source === "string" ? i.source : "figma") as AdoptSource;
  const item = readAdoptions(i.local).find((r) => r.source === source)?.adoption?.items.find((x) => x.kind === "design-system");
  if (!item || item.kind !== "design-system") return { ok: false, code: "bad-input", error: `The ${source} proposal has no design system` };
  const content = item.content;
  return checkedSave(i.saver, i.user, {
    label: "design-system",
    title: `The design system, as ${source} has it`,
    meta: { kind: "design-system" },
    build: (main) => {
      try {
        return designSystemChange(main, content);
      } catch (e) {
        throw (e as Error).message === "Nothing to change" ? new Unchanged("main has this design system already") : e;
      }
    },
    fallback: i.project,
  });
}

/** Builds one change from main of the remote, checks it with the guard as the author, and pushes it. */
/** A file an engine stage left in the checkout: its content now, or absent when the stage deleted it. */
export interface StageFile {
  path: string;
  next?: string;
  /** base64: next is a binary file's bytes (a design snapshot). */
  encoding?: "base64";
}

/** The result of an engine stage in product-specs, saved as one merge request in the person's name. */
export async function saveStage(i: FeatureSaveInput & { step: string; files: StageFile[] }): Promise<SaveOutcome> {
  const f = feature(i);
  if (isOutcome(f)) return f;
  if (!i.files.length) return { ok: false, code: "unchanged", error: "Nothing to save" };
  return checkedSave(i.saver, i.user, {
    label: `stage-${i.step}-${f.slug}`,
    title: `${i.step} of ${f.slug}`,
    meta: { kind: "stage", slug: f.slug, step: i.step },
    build: (main) => {
      const changes = i.files.map((x): Change => {
        if (x.encoding === "base64" || isBinaryPath(x.path)) {
          const bytes = fileBytes(main, x.path);
          const base = bytes ? Buffer.from(bytes).toString("base64") : undefined;
          return { path: x.path, encoding: "base64", ...(base !== undefined ? { base } : {}), ...(x.next !== undefined ? { next: x.next } : {}) };
        }
        const base = main.read(x.path);
        return { path: x.path, ...(base !== undefined ? { base } : {}), ...(x.next !== undefined ? { next: x.next } : {}) };
      });
      const changed = changes.filter((c) => c.base !== c.next);
      if (!changed.length) throw new Unchanged("main has these files already");
      return changed;
    },
    fallback: i.project,
  });
}

export async function checkedSave(saver: Saver, user: string, o: { label: string; title: string; meta: Record<string, string>; build: (main: FileSource, p: Project) => Change | Change[]; fallback: Project }): Promise<SaveOutcome> {
  try {
    let warned: Finding[] | undefined;
    const save = await saver.save({
      warnings: () => warned,
      user,
      label: o.label,
      title: o.title,
      meta: o.meta,
      build(main) {
        // Judge the change as hub-guard will: by the files on main of the remote, not this checkout.
        const p = loadProject(main).value ?? o.fallback;
        const built = o.build(main, p);
        const changes = Array.isArray(built) ? built : [built];
        const r = guard({ author: user, pushers: [user], changes }, { config: p.config, roles: p.roles, flow: p.flow, feature: (x) => main.read(`docs/features/${x}/hub/feature.yaml`), main });
        // In advisory mode the guard only warns: the save goes ahead and carries the warnings.
        if (blocks(r, guardSettings(p.config).mode)) throw new Refused(r.findings);
        if (!r.ok) warned = r.findings;
        return changes;
      },
    });
    return { ok: true, save };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, code: "refused", error: "hub-guard would refuse this", findings: e.findings };
    if (e instanceof Unchanged) return { ok: false, code: "unchanged", error: e.message };
    if (e instanceof NotReady) return { ok: false, code: "not-waiting", error: e.message };
    if (e instanceof Pending) return { ok: false, code: "pending", error: e.message };
    return { ok: false, code: "failed", error: (e as Error).message };
  }
}
