// A sign-off or a return recorded from the site: the new entry of signoffs.yaml, as a change the guard checks
// before anything is pushed. The entry records the content hash of the file it approves (see "Guard rules").

import { contentHash } from "./content/hash.ts";
import type { Change } from "./access.ts";
import type { FeatureState, Project } from "./detect.ts";
import { parseAssignments, parseBugFile, parseFeature, parseSignoffs } from "./files.ts";
import { parseSpecQuestions } from "./sdd.ts";
import { splitFrontMatter } from "./parse.ts";
import { BUG_STATUSES, SEVERITIES, type BugFront } from "./schema/feature.ts";
import type { Flow } from "./schema/project.ts";
import type { FileSource } from "./source.ts";

export type SignoffAction =
  | { decision: "pass"; step: string }
  | { decision: "return"; step: string; reason: string; bugs?: string[] }
  /** The owner's "no change needed" after something their step is built on changed: the file checked against. */
  | { decision: "confirm"; step: string; file: string }
  /** Whoever reworks a returned step answers that nothing had to change, and why: the gate asks its signers again. */
  | { decision: "reply"; step: string; reason: string };

/** The file names a step's evidence asks for in product-specs, in order; globs are skipped. */
function ownFiles(project: Project, stepId: string): string[] | null {
  const es = project.engine.steps[stepId];
  const step = project.flow.steps.find((s) => s.id === stepId);
  if (es && es.in !== "specs") return null;
  const reqs = es ? es.done_when : (step?.evidence ?? []);
  const out: string[] = [];
  for (const r of reqs)
    for (const a of r.anyOf) {
      if (a.kind === "file" && !/[*?[{]/.test(a.glob)) out.push(a.glob);
      if (a.kind === "section") out.push(a.file);
    }
  return out;
}

/**
 * The file a sign-off of this step approves: the step's own file in product-specs, or, when the gate is the step's
 * only evidence, the previous step's file (clarify approves spec.md). None for steps whose files are elsewhere.
 */
export function approvedFile(project: Project, specs: FileSource, slug: string, stepId: string): string | undefined {
  const dir = `docs/features/${slug}`;
  const exists = (f: string) => specs.read(`${dir}/${f}`) !== undefined;
  const own = ownFiles(project, stepId);
  if (own === null) return undefined;
  const found = own.find(exists);
  if (found) return `${dir}/${found}`;
  if (own.length) return undefined;
  const i = project.flow.steps.findIndex((s) => s.id === stepId);
  const prev = i > 0 ? ownFiles(project, project.flow.steps[i - 1]!.id) : null;
  const p = prev?.find(exists);
  return p ? `${dir}/${p}` : undefined;
}

const q = (s: string) => JSON.stringify(s);

/** The bugs of a feature as its files have them, in the order of their ids. */
export function bugsOf(specs: FileSource, slug: string): BugFront[] {
  const dir = `docs/features/${slug}/hub/bugs`;
  return specs
    .list(dir)
    .filter((p) => p.endsWith(".md"))
    .sort()
    .flatMap((p) => parseBugFile(specs.read(p) ?? "", p).value?.front ?? []);
}

/**
 * Why verify cannot pass after a return: QA's final check or the PO sent the feature back, and bugs are still open.
 * The retest closes them, or rejects them with a reason, before the sign-off. A verify signed after the return is done.
 */
function openAfterReturn(specs: FileSource, slug: string, flow: Flow): string | undefined {
  const path = `docs/features/${slug}/hub/signoffs.yaml`;
  const text = specs.read(path);
  const entries = text ? (parseSignoffs(text, path).value ?? []) : [];
  const index = (id: string) => flow.steps.findIndex((s) => s.id === id);
  const verify = index("verify");
  const signed = entries.filter((e) => e.step === "verify" && e.decision === "pass").map((e) => e.at).sort().at(-1) ?? "";
  const back = flow.steps.slice(verify).some((s) => {
    const last = entries.filter((e) => e.step === s.id && (e.decision === "pass" || e.decision === "return")).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
    return last?.decision === "return" && last.at > signed && index(last.returns_to ?? s.gate?.returns_to ?? s.id) <= verify;
  });
  if (!back) return undefined;
  const left = bugsOf(specs, slug).filter((b) => b.status !== "closed" && b.status !== "rejected").map((b) => b.id);
  return left.length ? `${left.join(", ")} ${left.length === 1 ? "is" : "are"} not closed yet: retest and close first, or reject with a reason` : undefined;
}

/**
 * Why a pass of this step cannot be signed yet, beyond its evidence: epic approves the teams and their leads, so
 * feature.yaml must name at least one; verify after a return needs its bugs closed. Undefined when nothing stands in
 * the way. The site, the plugin and the guard all ask this.
 */
export function passBlocker(specs: FileSource, slug: string, step: string, flow: Flow): string | undefined {
  if (step === "verify") return openAfterReturn(specs, slug, flow);
  if (step !== "epic") return undefined;
  const path = `docs/features/${slug}/hub/feature.yaml`;
  const text = specs.read(path);
  const teams = text ? parseFeature(text, path).value?.teams : undefined;
  if (!teams || !Object.keys(teams).length) return "Name the teams and their leads first, with Edit details on the feature: the epic sign-off approves them, and tasks and the shared files go to those teams";
  return undefined;
}

/**
 * Answers question n of spec.md's "Open questions": "- [ ]" becomes "- [x]" and " — answer: <text>" is appended, on
 * the question's own line. The rest of the spec stays as it is.
 */
export function answerQuestionChange(specs: FileSource, slug: string, n: number, answer: string): Change {
  const path = `docs/features/${slug}/spec.md`;
  const base = specs.read(path);
  if (base === undefined) throw new Error(`There is no ${path}`);
  const q = parseSpecQuestions(base).find((x) => x.n === n);
  if (!q) throw new Error(`The spec has no open question ${n}`);
  if (!q.open) throw new Error(`Question ${n} is answered already`);
  const text = answer.replace(/\s+/g, " ").trim();
  if (!text) throw new Error("Write the answer");
  const lines = base.split("\n");
  lines[q.line - 1] = `${lines[q.line - 1]!.replace(/\[ \]/, "[x]").replace(/\s+$/, "")} — answer: ${text}`;
  return { path, base, next: lines.join("\n") };
}

/** Who the lead gave a step of a feature to, for a team, as main has it: for the access rules of the step's file. */
export function stepOwnerReader(specs: FileSource): (slug: string, step: string, team: string) => string | undefined {
  return (slug, step, team) => {
    const path = `docs/features/${slug}/hub/assignments.yaml`;
    const text = specs.read(path);
    const list = text ? (parseAssignments(text, path).value ?? []) : [];
    return list.filter((a) => a.step === step && a.team === team).sort((a, b) => a.at.localeCompare(b.at)).at(-1)?.owner ?? undefined;
  };
}

/** The change to assignments.yaml that gives a task (or a step) to a developer of the team, or back to the lead (owner null). */
export function assignmentChange(specs: FileSource, slug: string, user: string, a: { team: string; task?: string; step?: string; owner: string | null }, at: string): Change {
  const path = `docs/features/${slug}/hub/assignments.yaml`;
  const base = specs.read(path);
  const what = a.step ? `step: ${a.step}` : `task: ${q(a.task!)}`;
  const entry = `- { team: ${a.team}, ${what}, owner: ${a.owner ? q(a.owner) : "null"}, user: ${q(user)}, at: ${at} }`;
  const head = base === undefined || base.trim() === "" || base.trim() === "[]" ? "" : base.endsWith("\n") ? base : `${base}\n`;
  return { path, ...(base !== undefined ? { base } : {}), next: `${head}${entry}\n` };
}

export type TaskCheckAction = { team: string; task: string; decision: "accept" | "return" | "ready"; reason?: string };

/** The change to task-checks.yaml that records the lead's check of a task, or the developer's request for it. */
export function taskCheckChange(specs: FileSource, slug: string, user: string, action: TaskCheckAction, at: string): Change {
  const path = `docs/features/${slug}/hub/task-checks.yaml`;
  const base = specs.read(path);
  const reason = action.reason?.trim();
  if (action.decision === "return" && !reason) throw new Error("A return needs a reason");
  const entry = `- { team: ${action.team}, task: ${q(action.task)}, user: ${q(user)}, at: ${at}, decision: ${action.decision}${action.decision === "return" ? `, reason: ${q(reason!)}` : ""} }`;
  const head = base === undefined || base.trim() === "" || base.trim() === "[]" ? "" : base.endsWith("\n") ? base : `${base}\n`;
  return { path, ...(base !== undefined ? { base } : {}), next: `${head}${entry}\n` };
}

/** The change to signoffs.yaml that records the action: the file on main with one entry appended. */
export function signoffChange(project: Project, specs: FileSource, slug: string, user: string, action: SignoffAction, at: string): Change {
  const path = `docs/features/${slug}/hub/signoffs.yaml`;
  const base = specs.read(path);
  if (action.decision === "return" && !action.reason.trim()) throw new Error("A return needs a reason");
  if (action.decision === "reply" && !action.reason.trim()) throw new Error("Say why nothing had to change");
  const file = action.decision === "confirm" ? action.file : action.decision === "reply" ? undefined : approvedFile(project, specs, slug, action.step);
  if (action.decision === "confirm" && specs.read(action.file) === undefined) throw new Error(`There is no ${action.file}`);
  const lines = [`- step: ${action.step}`, `  user: ${q(user)}`, `  at: ${at}`];
  if (file) lines.push(`  file: ${file}`, `  hash: ${contentHash(specs.read(file)!)}`);
  lines.push(`  decision: ${action.decision}`);
  if (action.decision === "reply") lines.push(`  reason: ${q(action.reason.trim())}`);
  if (action.decision === "return") {
    const before = (base ? (parseSignoffs(base, path).value ?? []) : []).filter((e) => e.step === action.step && e.decision === "return").length;
    lines.push(`  reason: ${q(action.reason.trim())}`);
    if (action.bugs?.length) lines.push(`  bugs: [${action.bugs.join(", ")}]`);
    lines.push(`  cycle: ${before + 1}`);
  }
  const head = base === undefined || base.trim() === "" || base.trim() === "[]" ? "" : base.endsWith("\n") ? base : `${base}\n`;
  return { path, ...(base !== undefined ? { base } : {}), next: `${head}${lines.join("\n")}\n` };
}

/**
 * Whether a step's gate waits for a sign-off now: its evidence is there (status signoff), it came back after a
 * return, or its evidence is only people's records (clarify's sign-off; accept's sign-off and go) and the step is open.
 */
export function awaitsSignoff(project: Project, state: FeatureState, stepId: string): boolean {
  const step = project.flow.steps.find((s) => s.id === stepId);
  const st = state.steps.find((s) => s.id === stepId);
  if (!step?.gate || step.gate.role === "auto" || !st) return false;
  if (st.status === "signoff" || st.status === "returned") return true;
  if (st.status !== "ready" && st.status !== "running") return false;
  // The step's evidence is people's records only: its own sign-off, and at accept the PM's go in release.yaml.
  const reqs = project.engine.steps[stepId]?.done_when ?? step.evidence ?? [];
  const byPeople = (a: (typeof reqs)[number]["anyOf"][number]) => (a.kind === "signoff" && a.step === stepId) || (a.kind === "release" && a.what === "go");
  return reqs.some((r) => r.anyOf.some((a) => a.kind === "signoff" && a.step === stepId)) && reqs.every((r) => r.anyOf.every(byPeople));
}

export interface BugInput {
  title: string;
  ac?: string;
  platforms?: string[];
  team: string;
  severity: string;
  body?: string;
}

/**
 * A new bug file, `hub/bugs/BUG-NNNN.md`, numbered after the highest bug of every feature. Two bugs filed at the
 * same moment get the same number; the second merge request then fails to merge and is filed again.
 */
export function bugChange(specs: FileSource, slug: string, b: BugInput, user: string, foundIn?: string, teams?: string[], at?: string): Change {
  if (!b.title.trim()) throw new Error("A bug needs a title");
  if (teams && !teams.includes(b.team)) throw new Error(`There is no team ${b.team}; the teams are ${teams.join(", ")}`);
  const highest = specs
    .list("docs/features")
    .map((p) => /\/hub\/bugs\/BUG-(\d+)\.md$/.exec(p)?.[1])
    .filter((x): x is string => !!x)
    .reduce((n, x) => Math.max(n, Number(x)), 0);
  const id = `BUG-${String(highest + 1).padStart(4, "0")}`;
  const lines = ["---", `id: ${id}`, `title: ${q(b.title.trim())}`];
  if (b.ac) lines.push(`ac: ${b.ac}`);
  if (b.platforms?.length) lines.push(`platforms: [${b.platforms.join(", ")}]`);
  lines.push(`team: ${b.team}`, `severity: ${b.severity}`, "status: open", `found_by: ${q(user)}`);
  if (foundIn) lines.push(`found_in: ${foundIn}`);
  if (at) lines.push(`found_at: ${at}`);
  lines.push("---", (b.body ?? "").trim(), "");
  const path = `docs/features/${slug}/hub/bugs/${id}.md`;
  const next = lines.join("\n");
  const parsed = parseBugFile(next, path);
  if (!parsed.value) throw new Error(parsed.issues.map((i) => i.message).join("; "));
  return { path, next };
}

export interface BugEdit {
  status?: (typeof BUG_STATUSES)[number];
  severity?: (typeof SEVERITIES)[number];
  team?: string;
  title?: string;
  /** Why, for status rejected. */
  reason?: string;
}

/** A bug with some of its fields changed: only those lines of the front matter differ, the description stays. */
export function bugEditChange(specs: FileSource, slug: string, id: string, edit: BugEdit, teams?: string[]): Change {
  const path = `docs/features/${slug}/hub/bugs/${id}.md`;
  const base = specs.read(path);
  if (base === undefined) throw new Error(`There is no bug ${id} in ${slug}`);
  const split = splitFrontMatter(base);
  if (!split) throw new Error(`${id} has no front matter`);
  if (edit.status !== undefined && !(BUG_STATUSES as readonly string[]).includes(edit.status)) throw new Error(`A status is one of ${BUG_STATUSES.join(", ")}`);
  if (edit.severity !== undefined && !(SEVERITIES as readonly string[]).includes(edit.severity)) throw new Error(`A severity is one of ${SEVERITIES.join(", ")}`);
  if (edit.team !== undefined && teams && !teams.includes(edit.team)) throw new Error(`There is no team ${edit.team}`);
  if (edit.title !== undefined && !edit.title.trim()) throw new Error("A bug needs a title");
  if (edit.status === "rejected" && !edit.reason?.trim()) throw new Error("Say why the bug is rejected: QA decides with that reason");
  // Line by line, so every other line stays byte for byte: a developer may change the status line only.
  let front = split.front;
  // The reason belongs to a rejection: it goes when the bug is taken up again.
  if (edit.status !== undefined && edit.status !== "rejected") front = front.replace(/^reason: .*\n/m, "").replace(/\nreason: .*$/, "");
  for (const [k, v] of Object.entries(edit)) {
    if (v === undefined || (k === "reason" && edit.status !== "rejected")) continue;
    const line = `${k}: ${k === "title" || k === "reason" ? q(String(v).trim().replace(/\s+/g, " ")) : v}`;
    const re = new RegExp(`^${k}:.*$`, "m");
    front = re.test(front) ? front.replace(re, () => line) : front.endsWith("\n") || !front ? `${front}${line}\n` : `${front}\n${line}`;
  }
  const at = base.indexOf(split.front);
  const next = base.slice(0, at) + front + base.slice(at + split.front.length);
  const parsed = parseBugFile(next, path);
  if (!parsed.value) throw new Error(parsed.issues.map((i) => i.message).join("; "));
  return { path, base, next };
}
