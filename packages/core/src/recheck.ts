// Documents built on an older version of what they depend on. A step's document landed on main, and later something
// it is built on changed: the spec's stories and criteria (by id: AC-04, US-2, SCR-02), the flows, the data model or
// the contract. Its owner runs the step again, or confirms that nothing needs to change (a `confirm` sign-off).
// Everything comes from git: the time each file last landed on main, and the text of a file at a time.

import { contentHash } from "./content/hash.ts";
import type { Signoff } from "./schema/feature.ts";
import type { Project } from "./detect.ts";
import type { SettledWork } from "./sdd.ts";
import type { FileSource } from "./source.ts";

/** One document to check again, and what changed under it. */
export interface Recheck {
  step: string;
  /** The repository path of the document (a folder for the contract), or the team for the tasks of one team. */
  file: string;
  team?: string;
  because: RecheckCause[];
}

export interface RecheckCause {
  /** The repository path that changed. */
  file: string;
  /** The changed ids that the document refers to, or that were added or removed; empty when the whole file counts. */
  ids: string[];
  /** When the change landed on main, and who made it. */
  at: string;
  by?: string;
  /** For the spec: each id's text before and after (absent when added or removed), to tell a new meaning from new words. */
  texts?: { id: string; before?: string; after?: string }[];
  /** An open item of the team's design that was settled, and asks for work: its question and what was decided. */
  answer?: { text: string; outcome: string };
}

const ID = String.raw`(?:AC|US|SCR|FR|NFR)-\d+[a-z]?`;
const ID_ANY = new RegExp(String.raw`\b${ID}\b`, "g");
const HEADING = /^(#{1,6})\s/;
const STARTS_HEADING = new RegExp(String.raw`^(#{1,6})\s+\**(${ID})\b`);
const STARTS_ITEM = new RegExp(String.raw`^(\s*)(?:[-*+]|\d+\.)\s+\**(${ID})\b`);

/**
 * The text that defines each id of a markdown file: a heading that starts with the id owns the lines up to the next
 * heading of its level or above; a list item that starts with the id owns its line and the lines indented under it.
 * An id named inside a sentence is a reference, not a definition. Only the first block of an id defines it: a later
 * one, such as "- AC-01: one unit test" under the test plan, refers to it.
 */
export function idBlocks(md: string): Map<string, string> {
  const out = new Map<string, string[]>();
  let open: { id: string; level?: number; indent?: number; again?: boolean } | undefined;
  for (const line of md.replace(/\r\n?/g, "\n").split("\n")) {
    const h = STARTS_HEADING.exec(line);
    const li = STARTS_ITEM.exec(line);
    const heading = HEADING.exec(line);
    const again = (id: string) => out.has(id) && open?.id !== id;
    if (h) open = { id: h[2]!, level: h[1]!.length, again: again(h[2]!) };
    else if (li) open = { id: li[2]!, indent: li[1]!.length, again: again(li[2]!) };
    else if (open && heading && (open.level === undefined || heading[1]!.length <= open.level)) open = undefined;
    else if (open?.indent !== undefined && line.trim() && line.length - line.trimStart().length <= open.indent) open = undefined;
    if (open && !open.again) out.set(open.id, [...(out.get(open.id) ?? []), line]);
  }
  return new Map([...out].map(([id, lines]) => [id, lines.join(" ").replace(/\s+/g, " ").trim()]));
}

/** How many headings of a markdown text start with each id: more than one defines it twice. */
export function headingIds(md: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const line of md.replace(/\r\n?/g, "\n").split("\n")) {
    const id = STARTS_HEADING.exec(line)?.[2];
    if (id) out.set(id, (out.get(id) ?? 0) + 1);
  }
  return out;
}

/** The ids whose definition differs between two versions, and those added or removed. */
export function changedIds(before: string, after: string): { changed: string[]; added: string[]; removed: string[] } {
  const a = idBlocks(before), b = idBlocks(after);
  return {
    changed: [...b.keys()].filter((id) => a.has(id) && a.get(id) !== b.get(id)),
    added: [...b.keys()].filter((id) => !a.has(id)),
    removed: [...a.keys()].filter((id) => !b.has(id)),
  };
}

/** A definition as a person reads it: without the heading marks, the list mark and the bold. */
export const plainBlock = (block: string): string =>
  block
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/, "")
    .replace(/\*\*|__/g, "")
    .trim();

/** Every id a text names. */
export const idsIn = (text: string): Set<string> => new Set(text.match(ID_ANY) ?? []);

type Basis = [file: string, by: "ids" | "file"];

/** What each step's document in product-specs is built on, relative to the feature's folder. */
export const RECHECK_DEPS: { step: string; doc: string; on: Basis[] }[] = [
  { step: "ux-flows", doc: "ux-flows.md", on: [["spec.md", "ids"]] },
  { step: "tech-design", doc: "sad.md", on: [["spec.md", "ids"]] },
  { step: "data-model", doc: "data-model.md", on: [["spec.md", "ids"]] },
  { step: "api", doc: "contracts", on: [["spec.md", "ids"], ["data-model.md", "file"]] },
  { step: "screens", doc: "screens.md", on: [["spec.md", "ids"], ["ux-flows.md", "file"]] },
  { step: "plan-tests", doc: "test-plan.md", on: [["spec.md", "ids"], ["screens.md", "file"]] },
];

export interface RecheckInput {
  specs: FileSource;
  slug: string;
  /** The steps that are done: only a finished document can be built on an older version. */
  done: Set<string>;
  signoffs: Signoff[];
  /** Each team of the feature: the criteria its tasks name, when known, and when its people last finished the tasks stage. */
  teams: { id: string; acs: string[] | null; finished?: string; settled?: SettledWork[] }[];
  contractTeam?: string;
  /** When the tasks stage last finished, from the stage events. */
  tasksFinished?: string;
  /** The team of a person, for a lead's confirmation of their team's tasks. */
  teamOf(user: string): string | undefined;
}

export function rechecksFor(x: RecheckInput): Recheck[] {
  const h = x.specs.history;
  if (!h) return [];
  const dir = `docs/features/${x.slug}`;
  const out: Recheck[] = [];
  /** The last time an owner confirmed the step still holds, for one team or for anyone. */
  const confirmed = (step: string, team?: string) =>
    x.signoffs
      .filter((e) => e.decision === "confirm" && e.step === step && (team === undefined || x.teamOf(e.user) === team))
      .map((e) => e.at)
      .sort()
      .at(-1);
  // The PO's "only the wording changed": the spec's changes up to then count for no document.
  const wording = x.signoffs
    .filter((e) => e.decision === "confirm" && (e.step === "specify" || e.step === "clarify") && e.file === `${dir}/spec.md`)
    .map((e) => e.at)
    .sort()
    .at(-1);
  /**
   * A confirmation made against a file as it is now covers every change of it until then, whenever it is dated: an
   * edit on the site and its confirmation merge together, so the entry is dated before the change lands on main. The
   * PO's "only the wording changed" covers the spec for every step; an owner's covers their step (a lead's, their team).
   */
  const coveredNow = (step: string, team: string | undefined, path: string, now: string) => {
    const hash = contentHash(now);
    return x.signoffs.some(
      (e) =>
        e.decision === "confirm" &&
        e.file === path &&
        e.hash === hash &&
        ((path === `${dir}/spec.md` && (e.step === "specify" || e.step === "clarify")) || (e.step === step && (team === undefined || x.teamOf(e.user) === team))),
    );
  };
  const causes = (step: string, team: string | undefined, on: Basis[], after: string, refs: Set<string> | null): RecheckCause[] =>
    on.flatMap(([rel, by]): RecheckCause[] => {
      const path = `${dir}/${rel}`;
      const since = rel === "spec.md" && wording && wording > after ? wording : after;
      const at = h.changedAt(path);
      if (!at || at <= since) return [];
      const now = x.specs.read(path);
      if (now !== undefined && coveredNow(step, team, path, now)) return [];
      // Not there yet at that time (a record dated before its file landed): compare with its first version, unless
      // that is the only one.
      const first = h.firstAt(path);
      const known = h.readAt(path, since);
      if (known === undefined && first === at) return [];
      const then = known ?? (first ? h.readAt(path, first) : undefined);
      if (now === undefined || then === undefined) return [];
      const who = x.specs.author?.(path);
      const cause = (ids: string[]): RecheckCause[] => [{ file: path, ids, at, ...(who ? { by: who } : {}) }];
      if (by === "file") return then.replace(/\s+/g, " ").trim() === now.replace(/\s+/g, " ").trim() ? [] : cause([]);
      const d = changedIds(then, now);
      const was = idBlocks(then), is = idBlocks(now);
      // A new or removed story or criterion counts for every document; a changed one for those that name it (all of
      // them when the document's references are not known, as for tasks nobody published).
      const named = d.changed.filter((id) => !refs || refs.has(id));
      const ids = [...d.added, ...d.removed, ...named];
      if (!ids.length) return [];
      const texts = ids.map((id) => ({ id, ...(was.has(id) ? { before: plainBlock(was.get(id)!) } : {}), ...(is.has(id) ? { after: plainBlock(is.get(id)!) } : {}) }));
      return [{ ...cause(ids)[0]!, texts }];
    });

  /** A folder changed since a time: a file in it now reads otherwise than then; nothing to compare if none existed. */
  const folderChanged = (folder: string, since: string): RecheckCause[] => {
    const at = h.changedAt(folder);
    if (!at || at <= since) return [];
    const files = x.specs.list(folder);
    const then = files.map((p) => h.readAt(p, since));
    if (then.every((t) => t === undefined)) return [];
    if (files.every((p, i) => then[i] !== undefined && then[i]!.replace(/\s+/g, " ").trim() === (x.specs.read(p) ?? "").replace(/\s+/g, " ").trim())) return [];
    return [{ file: folder, ids: [], at }];
  };

  for (const dep of RECHECK_DEPS) {
    if (!x.done.has(dep.step)) continue;
    const doc = `${dir}/${dep.doc}`;
    const landed = h.changedAt(doc);
    if (!landed) continue;
    const since = [landed, confirmed(dep.step)].filter((t): t is string => !!t).sort().at(-1)!;
    const text = dep.doc === "contracts" ? x.specs.list(doc).map((p) => x.specs.read(p) ?? "").join("\n") : (x.specs.read(doc) ?? "");
    const because = causes(dep.step, undefined, dep.on, since, idsIn(text));
    if (because.length) out.push({ step: dep.step, file: doc, because });
  }

  // Each team's tasks are built on the spec, the screens and, for a client team, the contract. They live in the team's
  // repository: their time is when the tasks stage last finished, or when the leads signed the tasks off.
  const tasksSigned = x.signoffs.filter((e) => e.step === "tasks" && e.decision === "pass").map((e) => e.at).sort().at(-1);
  const tasksAt = [x.tasksFinished, tasksSigned].filter((v): v is string => !!v).sort().at(-1);
  if (x.done.has("tasks") && tasksAt)
    for (const t of x.teams) {
      const on: Basis[] = [["spec.md", "ids"], ["screens.md", "file"]];
      const since = [t.finished ?? tasksAt, confirmed("tasks", t.id)].filter((v): v is string => !!v).sort().at(-1)!;
      const because = causes("tasks", t.id, on, since, t.acs ? new Set(t.acs) : null);
      if (t.id !== x.contractTeam && x.contractTeam) because.push(...folderChanged(`${dir}/contracts`, since));
      for (const a of t.settled ?? []) if (a.at > since) because.push({ file: `${dir}/sad.md`, ids: [], at: a.at, by: a.by, answer: { text: a.text, outcome: a.outcome } });
      if (because.length) out.push({ step: "tasks", file: t.id, team: t.id, because });
    }
  return out;
}

/**
 * Who answers a recheck: "owner" reruns the step or confirms it (the step's role; for an Engineering step the lead of
 * the team it belongs to, the contract team's for the design, the data model and the contract); "team" is told.
 */
export function recheckRole(project: Project, r: Recheck, user: string): "owner" | "team" | null {
  const p = project.roles.people.find((x) => x.user === user);
  const step = project.flow.steps.find((s) => s.id === r.step);
  if (!p || !step) return null;
  const team = r.team ?? (step.role === "dev" ? project.config.teams.find((t) => t.api_contract)?.id : undefined);
  if (step.role === "dev") return p.roles.includes("dev") && p.team === team ? (p.lead ? "owner" : "team") : null;
  return p.roles.includes(step.role) ? "owner" : null;
}
