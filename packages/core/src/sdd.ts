// Readers for what genkovich/sdd 2.3 writes, and the team snapshot that hub-report publishes.
// Formats checked against the SDD v2.3.0 skill files and templates (see docs/decisions.md), and against a real run
// from specify to tasks (9 October 2026; the output is in test/fixtures/sdd-2.3.0). What that run did not reach (the
// review record) is still tagged @assumed-sdd-format, here and nowhere else.

import { parse as parseYamlText } from "yaml";
import { z } from "zod";
import type { Issue, Result } from "./issues.ts";
import { parseJson, splitFrontMatter } from "./parse.ts";
import { ROUTES, SIZES, type Route, type Size } from "./schema/common.ts";
import { sddTaskSchema, TRACKER_STATUSES, type SddTask, type TeamSnapshot, type TrackerRow } from "./schema/feature.ts";
import type { FileSource } from "./source.ts";
import { contentHash } from "./content/hash.ts";
import { isBinaryPath } from "./design.ts";

// --- .size and .route: one bare word each

export function readSize(text: string): { value?: Size } {
  const word = text.trim();
  return (SIZES as readonly string[]).includes(word) ? { value: word as Size } : {};
}

export function readRoute(text: string): { value?: Route } {
  const word = text.trim();
  return (ROUTES as readonly string[]).includes(word) ? { value: word as Route } : {};
}

// --- sad.md: target_surfaces in the front matter, written by SDD's design stage

export const UI_SURFACES = ["web-frontend", "mobile-app", "desktop-app"] as const;

export function readTargetSurfaces(sad: string): string[] | undefined {
  const front = splitFrontMatter(sad)?.front;
  if (front === undefined) return undefined;
  try {
    const list = (parseYamlText(front) as { target_surfaces?: unknown } | null)?.target_surfaces;
    return Array.isArray(list) && list.every((x) => typeof x === "string") ? list : undefined;
  } catch {
    return undefined;
  }
}

// --- tasks.json

const tasksFileSchema = z.strictObject({ slug: z.string(), tasks: z.array(sddTaskSchema) });

export function parseTasksJson(text: string, file: string): Result<{ slug: string; tasks: SddTask[] }> {
  const r = parseJson(tasksFileSchema, text, file);
  if (!r.value) return r;
  const ids = new Set(r.value.tasks.map((t) => t.id));
  const issues = [...r.issues];
  r.value.tasks.forEach((t, i) => {
    for (const dep of t.deps)
      if (!ids.has(dep))
        issues.push({
          level: "error",
          file,
          path: `tasks.${i}.deps`,
          message: `Task ${t.id} depends on ${dep}, which is not in the same file. SDD reads ids of the same file only; write a wait on another team in the Blocked by column of tasks/tracker.md`,
        });
  });
  return { value: r.value, issues };
}

// --- tasks/tracker.md: the status table
// Checked against a real SDD 2.3.0 run (9 October 2026): the columns and states of skills/tasks/templates/tracker.md,
// one table per file, each id a link to its task file.

const CELL_SPLIT = /(?<!\\)\|/;
const TASK_REF = /\b(?:[a-z][a-z0-9]*(?:-[a-z0-9]+)*:)?T\d+\b/g;

/**
 * The Owner cell as a username: "oleh.b" or "@oleh.b". SDD writes "<TBD lead>" until the lead names one; that, a dash
 * or an empty cell is no owner. @assumed-sdd-format: SDD 2.3 asks for "a named owner (or <TBD lead>)" and does not
 * say how it is written; the hub takes the roles.yaml username.
 */
function ownerOf(cell: string | undefined): string | undefined {
  const v = (cell ?? "").trim().replace(/^@/, "");
  return !v || /^<.*>$/.test(v) || /^(—|-|tbd)$/i.test(v) || /\s/.test(v) ? undefined : v;
}

export function parseTracker(text: string, file: string): Result<TrackerRow[]> {
  const lines = text.split("\n");
  const headerAt = lines.findIndex((l) => /^\s*\|/.test(l) && /\|\s*Status\s*\|/i.test(l) && /\|\s*#\s*\|/.test(l));
  if (headerAt < 0) return { issues: [{ level: "error", file, message: "No status table with # and Status columns" }] };
  const cols = cells(lines[headerAt]!).map((c) => c.toLowerCase());
  const col = (name: string) => cols.indexOf(name);
  const [iId, iTask, iBlocked, iStatus, iOwner] = [col("#"), col("task"), col("blocked by"), col("status"), col("owner")];

  const rows: TrackerRow[] = [];
  const issues: Issue[] = [];
  for (let n = headerAt + 2; n < lines.length; n++) {
    const line = lines[n]!;
    if (!/^\s*\|/.test(line)) break;
    const c = cells(line);
    // SDD 2.3.0 links each id to its task file: [T05](./t05-implement-the-order-exports-repository.md).
    const id = (c[iId] ?? "").trim().replace(/^\[([^\]]+)\]\([^)]*\)$/, "$1");
    const status = c[iStatus]?.trim() ?? "";
    if (!(TRACKER_STATUSES as readonly string[]).includes(status)) {
      issues.push({ level: "error", file, line: n + 1, message: `Task ${id || "?"} has the status "${status}"; SDD uses ${TRACKER_STATUSES.join(", ")}` });
      continue;
    }
    rows.push({
      id,
      ...(iTask >= 0 && c[iTask] ? { title: c[iTask]!.trim() } : {}),
      status: status as TrackerRow["status"],
      blocked_by: iBlocked >= 0 ? [...(c[iBlocked] ?? "").matchAll(TASK_REF)].map((m) => m[0]) : [],
      ...(ownerOf(c[iOwner]) ? { owner: ownerOf(c[iOwner])! } : {}),
    });
  }
  return { value: rows, issues };
}

/**
 * Merges two versions of tracker.md that started from the same one, task by task and cell by cell: two developers who
 * each finished their own task change neighbouring lines, which git calls a conflict. Undefined when it is a real one:
 * the same cell of a task changed in two ways, or the text around the table did.
 */
export function mergeTracker(base: string, ours: string, theirs: string): string | undefined {
  const split = (text: string) => {
    const lines = text.split("\n");
    const head = lines.findIndex((l) => /^\s*\|/.test(l) && /\|\s*Status\s*\|/i.test(l) && /\|\s*#\s*\|/.test(l));
    if (head < 0) return undefined;
    let end = head + 2;
    while (end < lines.length && /^\s*\|/.test(lines[end]!)) end++;
    const at = cells(lines[head]!).indexOf("#");
    const rows = new Map(lines.slice(head + 2, end).map((l) => [(cells(l)[at] ?? "").replace(/^\[([^\]]+)\]\([^)]*\)$/, "$1"), l] as const));
    return rows.size === end - head - 2 ? { before: lines.slice(0, head + 2).join("\n"), rows, after: lines.slice(end).join("\n") } : undefined;
  };
  const pick = (b: string | undefined, o: string | undefined, t: string | undefined): { ok: boolean; value?: string } => (o === t || t === b ? { ok: true, ...(o !== undefined ? { value: o } : {}) } : o === b ? { ok: true, ...(t !== undefined ? { value: t } : {}) } : { ok: false });
  const [b, o, t] = [split(base), split(ours), split(theirs)];
  if (!b || !o || !t) return undefined;
  const before = pick(b.before, o.before, t.before);
  const after = pick(b.after, o.after, t.after);
  if (!before.ok || !after.ok) return undefined;
  const rows: string[] = [];
  for (const id of [...o.rows.keys(), ...[...t.rows.keys()].filter((k) => !o.rows.has(k))]) {
    const [rb, ro, rt] = [b.rows.get(id), o.rows.get(id), t.rows.get(id)];
    const row = pick(rb, ro, rt);
    if (row.ok) {
      if (row.value !== undefined) rows.push(row.value);
      continue;
    }
    if (rb === undefined || ro === undefined || rt === undefined) return undefined;
    const [cb, co, ct] = [cells(rb), cells(ro), cells(rt)];
    if (cb.length !== co.length || cb.length !== ct.length) return undefined;
    const merged = cb.map((c, i) => pick(c, co[i], ct[i]));
    if (merged.some((m) => !m.ok)) return undefined;
    rows.push(`| ${merged.map((m) => m.value ?? "").join(" | ")} |`);
  }
  return [before.value!, ...rows, after.value!].join("\n");
}

function cells(line: string): string[] {
  const parts = line.trim().split(CELL_SPLIT);
  return parts.slice(1, parts.length - 1).map((p) => p.trim());
}

// --- _review/review-<date>.md
// @assumed-sdd-format: <date> is YYYY-MM-DD, so the newest record sorts last.

// A later review the same day carries a suffix: review-2026-10-14-2.md or review-2026-10-14-r2.md (seen in the
// full cycle). The newest is the latest date, then the highest round; no suffix is the first round.
export function latestReviewFile(featureFiles: string[]): string | undefined {
  const key = (f: string) => {
    const m = /^_review\/review-(\d{4}-\d{2}-\d{2})(.*)\.md$/.exec(f)!;
    return { date: m[1]!, round: m[2] ? Number(/\d+/.exec(m[2])?.[0] ?? 1) : 1, suffix: m[2]! };
  };
  return featureFiles
    .filter((f) => /^_review\/review-\d{4}-\d{2}-\d{2}[^/]*\.md$/.test(f))
    .sort((a, b) => {
      const x = key(a);
      const y = key(b);
      return x.date !== y.date ? (x.date < y.date ? -1 : 1) : x.round !== y.round ? x.round - y.round : x.suffix < y.suffix ? -1 : x.suffix > y.suffix ? 1 : 0;
    })
    .at(-1);
}

const VERDICTS = ["CHANGES REQUESTED", "PASS"] as const;
const hasVerdict = (s: string, v: string) => new RegExp(`\\b${v}\\b`).test(s);

/**
 * @assumed-sdd-format
 * SDD 2.3 writes the gate result in prose with no fixed line. Prefer a line that names the gate result or
 * verdict and carries exactly one literal; otherwise accept the only literal in the record.
 */
export function readReviewVerdict(text: string): "PASS" | "CHANGES REQUESTED" | undefined {
  for (const line of text.split("\n")) {
    if (!/gate result|verdict/i.test(line)) continue;
    const found = VERDICTS.filter((v) => hasVerdict(line, v));
    if (found.length === 1) return found[0];
  }
  const found = VERDICTS.filter((v) => hasVerdict(text, v));
  return found.length === 1 ? found[0] : undefined;
}

// --- the team snapshot

/**
 * The files of a feature that hub-fanout copies from product-specs to each team's repository, beside contracts/ and the
 * design. The size, the route and the glossary too: every SDD stage reads them, and without them it guesses.
 */
export const SHARED_FILES = ["spec.md", ".size", ".route", "CONTEXT.md", "ux-flows.md", "screens.md", "test-plan.md"];
/** Whether a path in the feature's folder is a shared text file, of which a snapshot carries the hash. */
export const isShared = (rel: string) => SHARED_FILES.includes(rel) || (rel.startsWith("contracts/") && !isBinaryPath(rel));

export interface SnapshotInput {
  team: string;
  slug: string;
  source: FileSource;
  commit: string | null;
  now: string;
  mr?: TeamSnapshot["mr"];
  pipeline?: TeamSnapshot["pipeline"];
}

/** What hub-report publishes to hub-state, and what the site builds from a local clone when there is none. */
export function buildTeamSnapshot(input: SnapshotInput): Result<TeamSnapshot> {
  const dir = `docs/features/${input.slug}`;
  const files = input.source.list(dir).map((p) => p.slice(dir.length + 1));
  const warnings: string[] = [];

  let tasks: SddTask[] | null = null;
  const tasksText = input.source.read(`${dir}/tasks.json`);
  if (tasksText !== undefined) {
    const r = parseTasksJson(tasksText, `${dir}/tasks.json`);
    tasks = r.value?.tasks ?? null;
    warnings.push(...r.issues.map((i) => `tasks.json: ${i.message}`));
  }

  let tracker: TrackerRow[] | null = null;
  const trackerText = input.source.read(`${dir}/tasks/tracker.md`);
  if (trackerText !== undefined) {
    const r = parseTracker(trackerText, `${dir}/tasks/tracker.md`);
    tracker = r.value ?? null;
    warnings.push(...r.issues.map((i) => `tasks/tracker.md${i.line ? ` line ${i.line}` : ""}: ${i.message}`));
  }

  let review: TeamSnapshot["review"] = null;
  const reviewFile = latestReviewFile(files);
  if (reviewFile) {
    const verdict = readReviewVerdict(input.source.read(`${dir}/${reviewFile}`) ?? "");
    if (verdict) review = { file: reviewFile, verdict };
    else warnings.push(`${reviewFile}: no single PASS or CHANGES REQUESTED found`);
  }

  const sad = input.source.read(`${dir}/sad.md`);
  // The open questions of the design (sad.md's risks table) and those the api stage saved in its report.
  const REPORT = "contracts/api-sync-report.md";
  const report = input.source.read(`${dir}/${REPORT}`);
  const openItems = [...(sad !== undefined ? parseSadOpenItems(sad) : []), ...(report !== undefined ? parseStageOpenQuestions(report, "api").map((x) => ({ ...x, file: REPORT })) : [])];
  const settled = [...parseSettledWork(sad ?? ""), ...parseSettledWork(report ?? "")];
  const tasksChanged = tasks ? input.source.history?.changedAt(`${dir}/tasks.json`) : undefined;

  return {
    value: {
      schema_version: 1,
      team: input.team,
      slug: input.slug,
      source_commit: input.commit,
      generated_at: input.now,
      files,
      shared: Object.fromEntries(files.filter(isShared).flatMap((f) => (input.source.read(`${dir}/${f}`) === undefined ? [] : [[f, contentHash(input.source.read(`${dir}/${f}`)!)]]))),
      target_surfaces: sad === undefined ? null : (readTargetSurfaces(sad) ?? null),
      ...(openItems.length ? { open_items: openItems } : {}),
      ...(settled.length ? { settled_work: settled } : {}),
      tasks,
      ...(tasksChanged ? { tasks_changed_at: tasksChanged } : {}),
      tracker,
      review,
      mr: input.mr ?? null,
      pipeline: input.pipeline ?? null,
      warnings,
    },
    issues: [],
  };
}

// --- open questions: spec.md's "Open questions" checklist, and the open items of sad.md's risks table

/** One question of spec.md's "Open questions": n counts from 1 in the list; line is its 1-based line in the file. */
export interface SpecQuestion {
  n: number;
  line: number;
  text: string;
  open: boolean;
  owner?: string;
  /** The due as written, such as "before sdd:design" or "before release". */
  due?: string;
  answer?: string;
}

const QUESTIONS_HEADING = /^##\s+(?:\d+\.\s+)?Open questions\s*$/i;
const QUESTION_ITEM = /^\s*[-*]\s+\[( |x|X)\]\s+(.+?)\s*$/;

/**
 * The questions of spec.md's "## <n>. Open questions" section. @assumed-sdd-format: SDD 2.3's specify writes
 * "- [ ] <question> — owner: <user> (<role>), due: <when>", as in the cycle's low-stock-alerts (19 October 2026); a
 * closed one is "- [x]", and the hub appends " — answer: <text>" when it is answered on the site.
 */
export function parseSpecQuestions(text: string): SpecQuestion[] {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => QUESTIONS_HEADING.test(l));
  if (at < 0) return [];
  const out: SpecQuestion[] = [];
  for (let i = at + 1; i < lines.length && !/^##\s/.test(lines[i]!); i++) {
    const m = QUESTION_ITEM.exec(lines[i]!);
    if (!m) continue;
    const parts = m[2]!.split(/\s+—\s+/);
    const fields = Object.fromEntries(
      parts.slice(1).flatMap((p) => [...p.matchAll(/\b(owner|due|answer):\s*([^,]+(?:,(?!\s*(?:owner|due|answer):)[^,]+)*)/g)].map((f) => [f[1]!, f[2]!.trim()])),
    ) as Record<string, string>;
    const owner = fields["owner"]?.split(/\s+/)[0];
    out.push({ n: out.length + 1, line: i + 1, text: parts[0]!, open: m[1] === " ", ...(owner ? { owner } : {}), ...(fields["due"] ? { due: fields["due"] } : {}), ...(fields["answer"] ? { answer: fields["answer"] } : {}) });
  }
  return out;
}

/** An item of sad.md's risks table that is still to settle: an open question, or a mitigation due "before `<step>`". */
export interface SadOpenItem {
  text: string;
  severity: string;
  mitigation: string;
  owner?: string;
  /** The step it must be settled before, as written in backticks, such as "api". */
  before?: string;
  /** Due before the sign-off of this step, the one whose stage saved it ("before the contract is signed off"). */
  gate?: string;
  /** Where it is written, relative to the feature's folder, when not sad.md. */
  file?: string;
}

/**
 * The open items of sad.md's "Risks and technical debt" table. @assumed-sdd-format: SDD 2.3's design writes a table
 * "| Risk / debt | Severity | Mitigation | Owner |", with "Open question" as a severity and "before `api`" in the
 * mitigation of what must be settled first (the cycle's low-stock-alerts, 19 October 2026). A fix of a review can add a
 * second table there, "| # | Open question | … | Owner | Settle before |" (the same feature, 24 December 2026).
 */
/** Each row of sad.md's risks table, with its line and whether it is still open. */
function sadRiskRows(lines: string[]): { line: number; cells: string[]; cols: { risk: number; severity: number; mitigation: number; owner: number }; item?: SadOpenItem }[] {
  const at = lines.findIndex((l) => /^##\s+(?:\d+\.\s+)?Risks and technical debt\s*$/i.test(l));
  if (at < 0) return [];
  const next = lines.slice(at + 1).findIndex((l) => /^##\s/.test(l));
  const end = next < 0 ? lines.length : at + 1 + next;
  const out: ReturnType<typeof sadRiskRows> = [];
  for (let h = at + 1; h < end; h++) {
    if (!/^\s*\|/.test(lines[h]!)) continue;
    const names = cells(lines[h]!).map((c) => c.toLowerCase());
    const col = (re: RegExp) => names.findIndex((c) => re.test(c));
    // A table of open questions beside the risks: every row is a question, due before the step in its last column.
    const due = col(/^(settle|due|needed|answer)?\s*(before|due)/);
    const asks = col(/^open question/);
    const questions = asks >= 0 && due >= 0;
    const cols = { risk: questions ? asks : col(/risk/), severity: questions ? -1 : col(/severity/), mitigation: questions ? due : col(/mitigation/), owner: col(/owner/) };
    let n = h + 2;
    for (; n < end && /^\s*\|/.test(lines[n]!); n++) {
      if (cols.risk < 0) continue;
      const c = cells(lines[n]!);
      const mitigation = (c[cols.mitigation] ?? "").trim();
      const severity = questions ? "Open question" : (c[cols.severity] ?? "").trim();
      const before = (questions ? /^(?:before\s+)?`?(?:sdd:)?([a-z][a-z0-9-]*)`?$/i : /before\s+`([a-z][a-z0-9-]*)`/i).exec(mitigation)?.[1];
      const open = questions ? !/^settled\b/i.test(mitigation) : /open question/i.test(severity) || !!before;
      const owner = (c[cols.owner] ?? "").trim();
      out.push({ line: n, cells: c, cols, ...(open ? { item: { text: (c[cols.risk] ?? "").trim(), severity, mitigation, ...(owner ? { owner } : {}), ...(before ? { before } : {}) } } : {}) });
    }
    h = n - 1;
  }
  return out;
}

export function parseSadOpenItems(text: string): SadOpenItem[] {
  return sadRiskRows(text.split("\n")).flatMap((r) => (r.item ? [r.item] : []));
}

/** How an open item is settled. work: the answer asks for work the split does not have, with the time it was given. */
export interface Settlement {
  outcome: string;
  by: string;
  date: string;
  /** "10:05", in UTC. */
  work?: string;
  remove?: boolean;
}
const settledBy = (how: Settlement) => `${how.date}${how.work ? ` at ${how.work} UTC` : ""} by ${how.by}${how.work ? ", needs a task" : ""}`;

/** An answer that needs a task: what was asked, what was decided, by whom and when. */
export interface SettledWork {
  text: string;
  outcome: string;
  by: string;
  at: string;
}

/**
 * The settled items of sad.md or of a stage's report whose answer asks for work ("Settled on 2026-12-24 at 10:05 UTC by
 * taras.m, needs a task: …"): the team's tasks are checked again until the split changes after that time.
 */
export function parseSettledWork(text: string): SettledWork[] {
  return text.split("\n").flatMap((line): SettledWork[] => {
    const m = /\bsettled on (\d{4}-\d{2}-\d{2}) at (\d{2}:\d{2}) UTC by ([^\s,:]+), needs a task: (.+)$/i.exec(line);
    if (!m) return [];
    const row = /^\s*\|/.test(line);
    const asked = row ? cells(line).find((c) => c && !/^(settled\b.*|#?\d+)$/i.test(c)) : line.slice(0, m.index).replace(/^\s*[-*+]\s+\[[xX]\]\s+/, "").replace(/\s+—\s*$/, "").replace(/\*\*/g, "");
    const outcome = row ? m[4]!.split(CELL_SPLIT)[0]! : m[4]!;
    // To the end of that minute: a split finished before the answer, in the same minute, does not have it.
    return [{ text: (asked ?? "").trim(), outcome: outcome.replace(/\\\|/g, "|").trim(), by: m[3]!, at: `${m[1]}T${m[2]}:59Z` }];
  });
}

/**
 * Settles one open item of sad.md's risks table, found by its text: its severity becomes "Settled" and its mitigation
 * the outcome, with who settled it and when, so it is no longer open; or, with `remove`, the row goes. Every other line
 * stays as it was. @assumed-sdd-format: the same table parseSadOpenItems reads.
 */
export function settleSadItem(text: string, item: string, how: Settlement): string {
  const lines = text.split("\n");
  const rows = sadRiskRows(lines).filter((r) => r.item?.text === item.trim());
  if (rows.length !== 1) throw new Error(rows.length ? `sad.md has "${item}" more than once` : `sad.md has no open item "${item}"`);
  // One line of the table: no line break, a pipe escaped, and no "before \`step\`" that would open it again.
  const outcome = how.outcome.replace(/\s+/g, " ").trim().replace(/(?<!\\)\|/g, "\\|").replace(/before\s+`([^`]*)`/gi, "before $1");
  if (!outcome) throw new Error("Write the outcome: what was decided, and by whom");
  const r = rows[0]!;
  if (how.remove) lines.splice(r.line, 1);
  else {
    const c = [...r.cells];
    if (r.cols.severity >= 0) c[r.cols.severity] = "Settled";
    if (r.cols.mitigation >= 0) c[r.cols.mitigation] = `Settled on ${settledBy(how)}: ${outcome}`;
    lines[r.line] = `| ${c.join(" | ")} |`;
  }
  return lines.join("\n");
}

// --- acceptance criteria in spec.md

// Checked against a real SDD 2.3.0 run (9 October 2026): SDD writes headings (CRITERION_HEADING). The list items
// "- AC-01: text" or "- **AC-01** text" are still read, for specs written by hand.
const CRITERION = /^\s*[-*]\s+\**(AC-\d+[a-z]?)\**[:.]?\**\s+(.+?)\s*$/;
/**
 * SDD 2.3.0 writes each criterion as a heading with Given/When/Then lines under it; clarify adds ids such as AC-02b
 * (seen in a real run, 9 October 2026): `### AC-01 (US-01, US-04) — happy path`.
 */
const CRITERION_HEADING = /^#{2,4}\s+(AC-\d+[a-z]?)\b\s*(?:\([^)]*\))?\s*[—–:-]?\s*(.*?)\s*$/;

/**
 * The acceptance criteria of a spec, in order, each once. Under a heading, the text is the criterion itself (its first
 * paragraph, the Given/When/Then lines, plain), and the heading's label (happy path, error…) is its kind.
 */
export function readCriteria(spec: string): { id: string; text: string; kind?: string }[] {
  const out: { id: string; text: string; kind?: string }[] = [];
  const lines = spec.split("\n");
  lines.forEach((line, i) => {
    const item = CRITERION.exec(line);
    if (item) {
      if (!out.some((c) => c.id === item[1])) out.push({ id: item[1]!, text: item[2]!.replace(/^[:–-]\s*/, "") });
      return;
    }
    const heading = CRITERION_HEADING.exec(line);
    if (!heading || out.some((c) => c.id === heading[1])) return;
    const body: string[] = [];
    for (const next of lines.slice(i + 1)) {
      if (/^#{1,6}\s/.test(next)) break;
      if (!next.trim()) {
        if (body.length) break;
        continue;
      }
      body.push(next.trim());
    }
    const label = heading[2]!.replace(/^[:–-]\s*/, "");
    const text = body.join(" ").replace(/\*\*|__|`/g, "").trim();
    out.push(text ? { id: heading[1]!, text, ...(label ? { kind: label } : {}) } : { id: heading[1]!, text: label });
  });
  return out;
}

// --- the open questions an engine stage saved in its report (contracts/api-sync-report.md)

const STAGE_QUESTIONS = /^##\s+(?:\d+\.\s+)?Open questions saved by this stage\s*$/i;
const STAGE_ITEM = /^\s*[-*]\s+\[ \]\s+\*\*([A-Za-z][\w-]*)\*\*:?\s*(.+?)\s*$/;

/** The open items of a stage's report, with their lines. */
function stageItems(lines: string[], step: string): { line: number; item: SadOpenItem }[] {
  const at = lines.findIndex((l) => STAGE_QUESTIONS.test(l));
  if (at < 0) return [];
  const out: { line: number; item: SadOpenItem }[] = [];
  for (let n = at + 1; n < lines.length && !/^##\s/.test(lines[n]!); n++) {
    const m = STAGE_ITEM.exec(lines[n]!);
    if (!m) continue;
    const body = m[2]!;
    const tail = /\s+Owner:\s+(.+?)\.\s+Due:\s+(.+?)\.?\s*$/.exec(body);
    const raw = tail?.[1]?.replace(/`/g, "").trim();
    // "sequences / design (oleh.b)" names the person in brackets: the person first, as the site matches owners.
    const who = raw ? /^(.*?)\s*\(([a-z0-9][a-z0-9._-]*)\)$/.exec(raw) : null;
    const owner = who ? `${who[2]} (${who[1]})` : raw;
    const due = tail?.[2]?.trim();
    const before = due ? /before\s+`([a-z][a-z0-9-]*)`/i.exec(due)?.[1] : undefined;
    const gate = due && !before && /signed off|sign-off|signoff/i.test(due) ? step : undefined;
    out.push({
      line: n,
      item: { text: `${m[1]}: ${tail ? body.slice(0, tail.index) : body}`, severity: "Open question", mitigation: due ? `Due: ${due}` : "", ...(owner ? { owner } : {}), ...(before ? { before } : {}), ...(gate ? { gate } : {}) },
    });
  }
  return out;
}

/**
 * The open questions a stage saved under "Open questions saved by this stage" in its report: `- [ ] **OQ-API-1**: text.
 * Owner: who. Due: before \`step\`.` A due "before the contract is signed off" is before the sign-off of `step`, the
 * stage's own. Ticked items are settled. @assumed-sdd-format: SDD 2.3's api stage, read in a real run (20 October 2026).
 */
export function parseStageOpenQuestions(text: string, step: string): SadOpenItem[] {
  return stageItems(text.split("\n"), step).map((x) => x.item);
}

/** Settles one open item of a stage's report: ticked, with the outcome, who and when; or, with `remove`, the line goes. */
export function settleChecklistItem(text: string, item: string, how: Settlement): string {
  const lines = text.split("\n");
  const rows = stageItems(lines, "").filter((r) => r.item.text === item.trim());
  if (rows.length !== 1) throw new Error(rows.length ? `The report has "${item}" more than once` : `The report has no open item "${item}"`);
  const outcome = how.outcome.replace(/\s+/g, " ").trim();
  if (!outcome) throw new Error("Write the outcome: what was decided, and by whom");
  const r = rows[0]!;
  if (how.remove) lines.splice(r.line, 1);
  else lines[r.line] = `${lines[r.line]!.replace("[ ]", "[x]").trimEnd()} — settled on ${settledBy(how)}: ${outcome}`;
  return lines.join("\n");
}


// --- screens.md, the screen manifest

export interface ScreensManifest {
  /** figma, pencil or code: where the visuals are (code: wireframes inline). */
  tool?: string;
  /** The Figma file's address, or the .pen file's path. */
  file?: string;
  /** The hub's stamp: the hash of the snapshots in design/ when the stage saved them. */
  designHash?: string;
  /** The design's pinned version: a Figma named version's link, or a note of what is approved. */
  designVersion?: string;
  screens: { id: string; name: string; states: { state: string; ref: string }[] }[];
}

const unquote = (v: string) => v.trim().replace(/^["']|["']$/g, "");
const SCREEN_HEADING = /^###\s+(SCR-\d+[a-z]?)\s*(?:[—–-]+\s*(.+?))?\s*$/;

/**
 * The manifest SDD's screens stage writes. @assumed-sdd-format: SDD 2.3's template (skills/screens/templates/screens.md):
 * front matter `tool: figma | pencil | code`; under "## Source" the line `- **File:** <URL / screens.pen>`; a `### SCR-NN —
 * name` section per screen with a table whose first column is the state and last the source-ref (a Figma node id, a
 * node of the .pen file, or the wireframe below). `design_hash` and `design_version` are the hub's, in the front matter.
 */
export function parseScreensManifest(text: string): ScreensManifest {
  const front = splitFrontMatter(text)?.front ?? "";
  const key = (k: string) => {
    const m = new RegExp(`^${k}:\\s*(.+)$`, "m").exec(front);
    return m ? unquote(m[1]!.replace(/\s+#.*$/, "")) : undefined;
  };
  const tool = key("tool");
  const designHash = key("design_hash");
  const designVersion = key("design_version");
  const file = /^-\s*\*\*File:\*\*\s*(.+?)\s*$/m.exec(text)?.[1]?.replace(/^`|`$/g, "");
  const screens: ScreensManifest["screens"] = [];
  let current: ScreensManifest["screens"][number] | undefined;
  let header = false;
  for (const line of text.split("\n")) {
    const h = SCREEN_HEADING.exec(line);
    if (h) {
      current = { id: h[1]!, name: (h[2] ?? "").trim(), states: [] };
      screens.push(current);
      header = false;
      continue;
    }
    if (/^#{1,3}\s/.test(line)) {
      current = undefined;
      continue;
    }
    if (!current || !/^\s*\|/.test(line)) continue;
    const c = cells(line);
    if (!header) {
      header = /state/i.test(c[0] ?? "");
      continue;
    }
    if (c.every((x) => /^:?-+:?$/.test(x)) || !c[0] || /^n\/a\b/i.test(c[0])) continue;
    current.states.push({ state: c[0].replace(/[*`]/g, "").trim(), ref: (c.at(-1) ?? "").replace(/`/g, "").trim() });
  }
  return { ...(tool ? { tool } : {}), ...(file ? { file } : {}), ...(designHash ? { designHash } : {}), ...(designVersion ? { designVersion } : {}), screens };
}

/** The file name of a state's snapshot in design/: SCR-01-error-403.png. */
export const snapshotName = (screen: string, state: string): string =>
  `${screen}-${state.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}.png`;

/** screens.md with a key of its front matter set, replacing an older value. */
export function setScreensKey(text: string, key: string, value: string): string {
  const line = `${key}: "${value}"`;
  if (!text.startsWith("---\n")) return `---\n${line}\n---\n\n${text}`;
  const end = text.indexOf("\n---", 3);
  const front = text.slice(4, end);
  const re = new RegExp(`^${key}:.*$`, "m");
  return `---\n${re.test(front) ? front.replace(re, line) : `${front}\n${line}`}${text.slice(end)}`;
}

/** screens.md with `design_hash` set in its front matter, replacing an older one. */
export function stampScreens(text: string, hash: string): string {
  const line = `design_hash: "${hash}"`;
  if (!text.startsWith("---\n")) return `---\n${line}\n---\n\n${text}`;
  const end = text.indexOf("\n---", 3);
  const front = text.slice(4, end);
  const next = /^design_hash:.*$/m.test(front) ? front.replace(/^design_hash:.*$/m, line) : `${front}\n${line}`;
  return `---\n${next}${text.slice(end)}`;
}

// --- ux-flows.md, the screen inventory

export interface ScreenMap {
  nodes: { id: string; name: string }[];
  /** One screen leads to another; the label is how, in the inventory's words. */
  edges: { from: string; to: string; label: string }[];
}

const SCR = /\(?\b(SCR-\d+[a-z]?)\b\)?/g;

/** Each screen a cell names, with the words before it since the last one: "A row, which opens the product's page". */
function namedScreens(cell: string): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  let at = 0;
  for (const m of cell.matchAll(SCR)) {
    // Only the part of the cell about this screen: after the last ";" before it.
    const label = (cell.slice(at, m.index).split(";").at(-1) ?? "").replace(/^[\s),;:.]+|[\s(,;:.]+$/g, "").replace(/^(?:and|or)\s+/i, "");
    out.push({ id: m[1]!, label });
    at = m.index! + m[0].length;
  }
  return out;
}

/**
 * How the screens of a feature lead to one another. @assumed-sdd-format: SDD 2.3's ux-flows.md has a "## Screen
 * inventory" table with the columns ID, Screen, Purpose, Entry and Exit (its template, and the cycle's low-stock-alerts,
 * 17 October 2026); a cell names other screens by id, in brackets or not. Exit gives the way and its words; Entry adds
 * the ways only the other end names.
 */
export function parseScreenInventory(text: string): ScreenMap {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => /^##\s+(?:\d+\.\s+)?Screen inventory\s*$/i.test(l));
  if (at < 0) return { nodes: [], edges: [] };
  const h = lines.findIndex((l, n) => n > at && /^\s*\|/.test(l));
  if (h < 0) return { nodes: [], edges: [] };
  const names = cells(lines[h]!).map((c) => c.toLowerCase());
  const col = (re: RegExp, fallback: number) => {
    const i = names.findIndex((c) => re.test(c));
    return i < 0 ? fallback : i;
  };
  const [iId, iName, iFrom, iTo] = [col(/^id$/, 0), col(/^(screen|name)/, 1), col(/^(entry|entered)/, -1), col(/^(exit|leads)/, -1)];
  const rows: { id: string; name: string; from: string; to: string }[] = [];
  for (let n = h + 2; n < lines.length && /^\s*\|/.test(lines[n]!); n++) {
    const c = cells(lines[n]!);
    const id = /SCR-\d+[a-z]?/.exec(c[iId] ?? "")?.[0];
    if (id) rows.push({ id, name: (c[iName] ?? "").replace(/[*`]/g, "").trim(), from: iFrom >= 0 ? (c[iFrom] ?? "") : "", to: iTo >= 0 ? (c[iTo] ?? "") : "" });
  }
  const known = new Set(rows.map((r) => r.id));
  const edges: ScreenMap["edges"] = [];
  const add = (from: string, to: string, label: string) => {
    if (from !== to && known.has(from) && known.has(to) && !edges.some((e) => e.from === from && e.to === to)) edges.push({ from, to, label });
  };
  for (const r of rows) for (const x of namedScreens(r.to)) add(r.id, x.id, x.label);
  for (const r of rows) for (const x of namedScreens(r.from)) add(x.id, r.id, x.label);
  return { nodes: rows.map(({ id, name }) => ({ id, name })), edges };
}
