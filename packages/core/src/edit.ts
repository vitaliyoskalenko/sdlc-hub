// Light edits of a feature's documents on the site ("Edits that need no LLM" in the specification): who may edit
// which document, and what an edit would do before it is saved. The analysis is the hub's own reading of the two
// texts, with no LLM: what hub-guard would say, ids added, removed or defined twice, sections the engine reads,
// open questions, the sign-offs it makes stale and the documents it marks for validation.

import { parse as parseYamlText } from "yaml";
import { checkChange, writeScope, type AccessContext } from "./access.ts";
import { contentHash } from "./content/hash.ts";
import { parseStructure, replaceSectionBody, sectionBody } from "./content/structure.ts";
import type { FeatureState, Project } from "./detect.ts";
import { parseSignoffs } from "./files.ts";
import { guard } from "./guard.ts";
import { guardSettings } from "./schema/project.ts";
import { splitFrontMatter } from "./parse.ts";
import { changedIds, headingIds, idBlocks, idsIn, plainBlock, RECHECK_DEPS, recheckRole } from "./recheck.ts";
import { parseSpecQuestions } from "./sdd.ts";
import { approvedFile, signoffChange, stepOwnerReader } from "./signoff.ts";
import type { FileSource } from "./source.ts";

/** What the person may edit of a document on the site: all of it, one section, or nothing, and why not. */
export type EditScope = { kind: "file" } | { kind: "section"; heading: string } | { kind: "none"; why: string };

/** The step whose stage writes each document; its owner reruns it for a change beyond the wording. */
const DOC_STEP: Record<string, string> = {
  "spec.md": "clarify",
  "CONTEXT.md": "clarify",
  "ux-flows.md": "ux-flows",
  "sad.md": "tech-design",
  "data-model.md": "data-model",
  "screens.md": "screens",
  "test-plan.md": "plan-tests",
};

/** The step a document (or the QA's section of the spec) is written by. */
export function documentStep(path: string, scope?: EditScope): string | undefined {
  if (path === "spec.md" && scope?.kind === "section" && scope.heading === "## Test plan") return "plan-tests";
  return DOC_STEP[path];
}

/** Why a document cannot be edited on the site whatever the person's roles: it has its own screen, or a stage writes it. */
function notEditable(path: string): string | undefined {
  if (path === ".size" || path === ".route") return "classify-size writes it in the assistant: to change the size or the route, run clarify again";
  if (path === "hub/feature.yaml") return "Change the title, the links and the teams with Edit details on the feature";
  if (path === "hub/release.yaml") return "Change the release on the Release tab";
  if (path.startsWith("hub/bugs/")) return "Change a bug on the QA tab";
  if (path.startsWith("hub/validation/")) return "A validation report is a record: it stays as it was saved";
  if (path.startsWith("contracts/")) return "The contract changes through the api stage in the assistant, so the teams' tasks follow it";
  if (!path.endsWith(".md")) return "Only Markdown documents are edited on the site";
  return undefined;
}

const ROLE_NAME: Record<string, string> = { po: "the PO", pm: "the PM", designer: "the designer", dev: "the contract team's lead", qa: "QA", ops: "Ops", admin: "the admin" };

/** What `user` may edit of `docs/features/<slug>/<path>`, by roles.yaml on `specs`. */
export function editScope(project: Project, specs: FileSource, slug: string, path: string, user: string, owner?: string): EditScope {
  const fixed = notEditable(path);
  if (fixed) return { kind: "none", why: fixed };
  const ctx: AccessContext = { config: project.config, roles: project.roles, stepOwner: stepOwnerReader(specs) };
  const s = writeScope(user, `docs/features/${slug}/${path}`, ctx);
  if (s.kind === "file") return { kind: "file" };
  const section = s.kind === "regions" ? s.regions.find((r) => r.kind === "section") : undefined;
  const text = specs.read(`docs/features/${slug}/${path}`);
  if (section?.kind === "section" && text !== undefined && sectionBody(text, section.heading) !== undefined) return { kind: "section", heading: section.heading };
  if (section?.kind === "section") return { kind: "none", why: `Your role may change only "${section.heading}" here, and the file has no such section yet: its stage adds it` };
  if (s.kind === "regions") return { kind: "none", why: "Your role keeps one field of this file, which its stage sets" };
  return { kind: "none", why: `${(owner && ROLE_NAME[owner]) ?? "Its owner"} keeps this document${owner === "dev" ? ", or the developer the lead gave its step to" : ""}` };
}

/** The whole new text of a document from what the editor holds: a section's body goes back under its heading. */
export function composeEdit(base: string, scope: EditScope, text: string): string {
  if (scope.kind === "section") return replaceSectionBody(base, scope.heading, text);
  return text;
}

/** What the editor shows of a document. */
export function editableText(base: string, scope: EditScope): string {
  return scope.kind === "section" ? (sectionBody(base, scope.heading) ?? "") : base;
}

export interface EditFinding {
  /** block: the save is refused; warn: the person should know before saving. */
  level: "block" | "warn";
  text: string;
  line?: number;
  /** From the role rules: hub-guard says the same at merge. */
  guard?: true;
}

export interface EditAnalysis {
  changed: boolean;
  lines: { added: number; removed: number };
  findings: EditFinding[];
  /** The stories and criteria (or screens) whose text changed, with the text before and after. */
  ids: { id: string; before: string; after: string }[];
  /**
   * The text of a story or criterion changed. The site changes only the wording: the person says the meaning stays
   * the same, or runs the step in the assistant instead.
   */
  wordingRequired: boolean;
  /** The step to run in the assistant for a change of meaning. */
  step?: string;
  /** Gates whose sign-off approves the document as it is now: the edit makes them stale, and the step waits again. */
  stale: { step: string; signers: string[]; resign: boolean }[];
  /**
   * Documents the edit marks "needs validation", with whether the person's "only the wording changed" covers them
   * (the PO for the spec, an owner for their own step).
   */
  marks: { step: string; file: string; team?: string; ids: string[]; covered: boolean }[];
  /** Earlier changes of the spec still wait for validation: the wording statement does not clear them. */
  earlier: boolean;
}

export interface EditInput {
  project: Project;
  /** product-specs as the edit is judged: this checkout for the check, main of the remote for the save. */
  specs: FileSource;
  state: FeatureState;
  slug: string;
  /** Relative to the feature's folder. */
  path: string;
  user: string;
  scope: EditScope;
  /** The text the person started from, and the whole new text. */
  base: string;
  next: string;
}

/** Lines added and removed, by the longest common run of lines; above a size it counts lines that differ. */
export function lineChanges(a: string, b: string): { added: number; removed: number } {
  const x = a.split("\n"), y = b.split("\n");
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  const p = x.slice(s, x.length - e), q = y.slice(s, y.length - e);
  if (p.length * q.length > 4_000_000) return { added: q.length, removed: p.length };
  let prev = new Array<number>(q.length + 1).fill(0);
  for (let i = 1; i <= p.length; i++) {
    const row = new Array<number>(q.length + 1).fill(0);
    for (let j = 1; j <= q.length; j++) row[j] = p[i - 1] === q[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, row[j - 1]!);
    prev = row;
  }
  const common = prev[q.length]!;
  return { added: q.length - common, removed: p.length - common };
}

const lineOf = (text: string, needle: RegExp): number | undefined => {
  const i = text.split("\n").findIndex((l) => needle.test(l));
  return i < 0 ? undefined : i + 1;
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The spec without its test plan: under it, an id names a criterion, it does not define one. */
function definitions(path: string, text: string): string {
  if (path !== "spec.md") return text;
  try {
    return replaceSectionBody(text, "## Test plan", "");
  } catch {
    return text;
  }
}

/** Which ids a document defines, by kind: the spec its stories, criteria and requirements; screens.md its screens. */
const DEFINES: Record<string, RegExp> = { "spec.md": /^(?:AC|US|FR|NFR)-/, "screens.md": /^SCR-/ };

export function analyzeEdit(i: EditInput): EditAnalysis {
  const { project, specs, state, slug, path, user, base, next } = i;
  const dir = `docs/features/${slug}`;
  const full = `${dir}/${path}`;
  const step = documentStep(path, i.scope);
  const out: EditAnalysis = { changed: base !== next, lines: lineChanges(base, next), findings: [], ids: [], wordingRequired: false, stale: [], marks: [], earlier: false, ...(step ? { step } : {}) };
  if (!out.changed) return out;
  const block = (text: string, line?: number) => out.findings.push({ level: "block", text, ...(line ? { line } : {}) });
  const warn = (text: string, line?: number) => out.findings.push({ level: "warn", text, ...(line ? { line } : {}) });

  if (!next.trim()) block("The document would be empty. To remove a document, run its stage in the assistant");

  // What hub-guard will say at merge, with the same rules.
  const access = checkChange(user, { path: full, base, next }, { config: project.config, roles: project.roles, stepOwner: stepOwnerReader(specs) });
  if (!access.ok) out.findings.push({ level: guardSettings(project.config).mode === "advisory" ? "warn" : "block", text: `hub-guard: ${access.reason}`, ...(access.line ? { line: access.line } : {}), guard: true });

  // The front matter stays valid YAML, with its keys.
  const fb = splitFrontMatter(base), fn = splitFrontMatter(next);
  if (fb && !fn) block("The front matter (the block between the first two --- lines) is gone: the engine reads it", 1);
  if (fn) {
    let keys: string[] | undefined;
    try {
      const v = parseYamlText(fn.front) as unknown;
      keys = v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : [];
    } catch (e) {
      block(`The front matter is not valid YAML: ${(e as Error).message.split("\n")[0]}`, 1);
    }
    if (keys && fb) {
      let was: string[] = [];
      try {
        const v = parseYamlText(fb.front) as unknown;
        was = v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : [];
      } catch {
        // An invalid front matter on main: anything valid is better.
      }
      const gone = was.filter((k) => !keys!.includes(k));
      if (gone.length) warn(`The front matter lost ${gone.map((k) => `${k}:`).join(", ")}, which its stage wrote`, 1);
    }
  }

  // Stories, criteria and screens: the site changes their words, not which there are.
  const defines = DEFINES[path];
  const defBase = definitions(path, base), defNext = definitions(path, next);
  if (defines) {
    const d = changedIds(defBase, defNext);
    const mine = (id: string) => defines.test(id);
    const cmd = step ? `run ${step} in the assistant` : "use the assistant";
    for (const id of d.added.filter(mine)) block(`${id} is new. A new story, criterion or screen changes what is built: ${cmd}, so the documents built on it follow`, lineOf(next, new RegExp(`\\b${escape(id)}\\b`)));
    for (const id of d.removed.filter(mine)) block(`${id} is gone. Removing a story, criterion or screen changes what is built: ${cmd}, so the documents built on it follow`);
    const was = idBlocks(defBase), is = idBlocks(defNext);
    out.ids = d.changed.filter(mine).map((id) => ({ id, before: plainBlock(was.get(id)!), after: plainBlock(is.get(id)!) }));
    const hb = headingIds(defBase);
    for (const [id, n] of headingIds(defNext)) if (n > 1 && n > (hb.get(id) ?? 0)) block(`${id} is defined twice: keep one heading for it`, lineOf(next, new RegExp(`^#{1,6}\\s+\\**${escape(id)}\\b`)));
    out.wordingRequired = out.ids.length > 0 && path === "spec.md";
  }

  // Ids the edit names that nothing defines: a criterion or screen that does not exist.
  // The spec defines stories and criteria; a screen is known once the flows or the screens name it.
  const spec = path === "spec.md" ? defNext : definitions("spec.md", specs.read(`${dir}/spec.md`) ?? "");
  const design = ["ux-flows.md", "screens.md"].map((f) => (f === path ? next : specs.read(`${dir}/${f}`))).filter((t): t is string => t !== undefined);
  const known = new Set([...idBlocks(spec).keys(), ...design.flatMap((t) => [...idsIn(t)].filter((id) => id.startsWith("SCR-")))]);
  const named = idsIn(base);
  for (const id of idsIn(next)) {
    if (named.has(id) || known.has(id) || (id.startsWith("SCR-") && !design.length)) continue;
    warn(`${id} is named here, but ${id.startsWith("SCR-") ? "neither the flows nor the screens name it" : "the spec does not define it"}`, lineOf(next, new RegExp(`\\b${escape(id)}\\b`)));
  }

  // A section the engine's evidence reads shows that a step is done: the edit keeps its heading.
  const headings = (t: string) => new Set(parseStructure(t).sections.map((s) => s.heading));
  const hb = headings(base), hn = headings(next);
  const evidence = new Set<string>();
  for (const [id, es] of Object.entries(project.engine.steps))
    for (const r of es.done_when)
      for (const a of r.anyOf)
        if (a.kind === "section" && a.file === path && hb.has(`## ${a.heading}`) && !hn.has(`## ${a.heading}`)) {
          evidence.add(`## ${a.heading}`);
          block(`"## ${a.heading}" is gone: the hub reads it as the evidence that ${id} is done. Keep the heading as it is`);
        }
  for (const h of hb) if (!hn.has(h) && !evidence.has(h) && /^#{1,2}\s/.test(h)) warn(`The section "${h}" is gone or renamed. The engine and the reviewers find sections by their headings`);

  // The spec's open questions are answered with Answer…, which keeps the answer beside the question.
  if (path === "spec.md") {
    const before = parseSpecQuestions(base), after = parseSpecQuestions(next);
    for (const q of before.filter((x) => x.open)) {
      const now = after.find((x) => x.text === q.text);
      if (!now) warn(`Open question ${q.n} ("${q.text}") is gone. To settle it, use Answer… under Open questions, so the answer stays in the spec`);
      else if (!now.open && !now.answer) warn(`Open question ${q.n} is ticked without an answer: add " — answer: …" after it`, now.line);
    }
  }

  // The step that writes this document runs now: its result is built on the old text.
  const running = step ? state.steps.find((s) => s.id === step && s.status === "running") : undefined;
  if (running) warn(`${step} is running now${running.by ? ` (${running.by})` : ""}: its result is built on the text before your edit, and may conflict with it`);

  // Sign-offs that approve the document as it is now go stale, and the step waits for its signers again.
  const now = specs.read(full);
  if (now !== undefined && now !== base) warn("This document changed since you opened it. Saving merges your edit into the newer text, or says which lines conflict");
  const current = now ?? base;
  const signoffsPath = `${dir}/hub/signoffs.yaml`;
  const entries = parseSignoffs(specs.read(signoffsPath) ?? "[]", signoffsPath).value ?? [];
  for (const s of project.flow.steps) {
    if (!s.gate || s.gate.role === "auto" || approvedFile(project, specs, slug, s.id) !== full) continue;
    const passes = entries.filter((e) => e.step === s.id && e.decision === "pass" && e.file === full && e.hash === contentHash(current));
    if (!passes.length) continue;
    const after: FileSource = { ...specs, read: (x: string) => (x === full ? next : specs.read(x)) };
    const r = guard({ author: user, pushers: [user], changes: [signoffChange(project, after, slug, user, { decision: "pass", step: s.id }, "2000-01-01T00:00:00Z")] }, { config: project.config, roles: project.roles, flow: project.flow, feature: (x) => specs.read(`docs/features/${x}/hub/feature.yaml`), main: specs });
    out.stale.push({ step: s.id, signers: [...new Set(passes.map((e) => e.user))], resign: r.ok });
  }

  // Documents built on this one, finished before the edit, get "needs validation" (as "After a product owner changes
  // the spec" says), unless the release is under way.
  const releasing = state.current === "released" || !!state.watch || state.steps.find((s) => s.id === "release")?.status === "running";
  const done = new Set(state.steps.filter((s) => s.status === "done").map((s) => s.id));
  const flat = (t: string) => t.replace(/\s+/g, " ").trim();
  const d = changedIds(defBase, defNext);
  const touched = path === "spec.md" ? [...d.added, ...d.removed] : [];
  const changedSpecIds = path === "spec.md" ? d.changed : [];
  const owns = (stepId: string, team?: string) => recheckRole(project, { step: stepId, file: "", ...(team ? { team } : {}), because: [] }, user) === "owner";
  const isPo = !!project.roles.people.find((p) => p.user === user)?.roles.includes("po");
  out.earlier = path === "spec.md" && state.rechecks.some((r) => r.because.some((c) => c.file === `${dir}/spec.md`));
  const coveredBySpec = path === "spec.md" && isPo && !out.earlier;
  if (!releasing) {
    for (const dep of RECHECK_DEPS) {
      const basis = dep.on.find(([rel]) => rel === path);
      if (!basis || !done.has(dep.step)) continue;
      const docPath = `${dir}/${dep.doc}`;
      const text = dep.doc === "contracts" ? specs.list(docPath).map((p) => specs.read(p) ?? "").join("\n") : (specs.read(docPath) ?? "");
      if (basis[1] === "file") {
        if (flat(base) !== flat(next)) out.marks.push({ step: dep.step, file: dep.doc, ids: [], covered: owns(dep.step) });
        continue;
      }
      const refs = idsIn(text);
      const ids = [...touched, ...changedSpecIds.filter((id) => refs.has(id))];
      if (ids.length) out.marks.push({ step: dep.step, file: dep.doc, ids, covered: coveredBySpec || owns(dep.step) });
    }
    if (done.has("tasks") && (path === "spec.md" || path === "screens.md"))
      for (const t of state.teams) {
        const acs = t.snapshot?.tasks ? new Set(t.snapshot.tasks.flatMap((x) => x.acs)) : null;
        const ids = path === "screens.md" ? [] : [...touched, ...changedSpecIds.filter((id) => !acs || acs.has(id))];
        if (path === "screens.md" ? flat(base) !== flat(next) : ids.length) out.marks.push({ step: "tasks", file: t.id, team: t.id, ids, covered: coveredBySpec || owns("tasks", t.id) });
      }
  }

  return out;
}

/** The person's word that only the wording changed: is it needed to save, and would it do anything? */
export function wordingOffered(a: EditAnalysis): boolean {
  return a.wordingRequired || a.stale.some((s) => s.resign) || a.marks.some((m) => m.covered);
}
