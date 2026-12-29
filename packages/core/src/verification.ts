// QA's verdicts at verify: hub/verification.yaml in the feature, one record per criterion and platform. The newest
// record for a pair wins and earlier ones stay as history, so a retest in a new cycle adds records. The verify gate
// asks that every criterion passes or does not apply on every platform of the feature.

import { parse as parseYamlText } from "yaml";
import { z } from "zod";
import type { Change } from "./access.ts";
import type { FeatureState } from "./detect.ts";
import { parseYaml } from "./parse.ts";
import { isoTime } from "./schema/common.ts";
import { parseSignoffs } from "./files.ts";
import type { BugFront, Signoff } from "./schema/feature.ts";
import type { Config } from "./schema/project.ts";
import { bugChange, bugEditChange, bugsOf } from "./signoff.ts";
import { readCriteria } from "./sdd.ts";
import type { FileSource } from "./source.ts";

export const VERDICTS = ["pass", "fail", "na"] as const;
export type Verdict = (typeof VERDICTS)[number];

const record = z.strictObject({
  ac: z.string().regex(/^AC-\d+[a-z]?$/, "Write the criterion as AC-NN"),
  platform: z.string().min(1),
  verdict: z.enum(VERDICTS),
  bugs: z.array(z.string().regex(/^BUG-\d{4,}$/)).optional(),
  user: z.string().min(1),
  at: isoTime,
});
export const verificationSchema = z.strictObject({ verdicts: z.array(record) });
export type VerdictRecord = z.output<typeof record>;
export const parseVerification = (text: string, file: string) => parseYaml(verificationSchema, text, file);

export const verificationPath = (slug: string) => `docs/features/${slug}/hub/verification.yaml`;

/**
 * The platforms a feature is verified on: the kinds of its client teams, or of all its teams when it has none. A QA
 * group that checks the backend adds it as a platform of its own.
 */
export function platformsOf(config: Config, state: FeatureState): string[] {
  const kinds = state.teams.map((t) => config.teams.find((c) => c.id === t.id)?.kind).filter((k): k is NonNullable<typeof k> => !!k);
  const clients = kinds.filter((k) => k !== "backend" && k !== "other");
  const own = state.teams.filter((t) => config.qa?.some((g) => g.checks.includes(t.id))).flatMap((t) => config.teams.find((c) => c.id === t.id)?.kind ?? []);
  return [...new Set(clients.length ? [...clients, ...own] : kinds.length ? kinds : ["other"])];
}

export interface Matrix {
  platforms: string[];
  criteria: { id: string; text: string; cells: Record<string, VerdictRecord | null> }[];
  /** Every criterion passes or does not apply on every platform. */
  complete: boolean;
  /** "AC-03 on ios: fail" for each cell that is not pass or na. */
  open: string[];
  /** The bugs that came after a cell's pass, by "AC-03|web": the pass is older than the bug, so QA checks it again. */
  recheck: Record<string, string[]>;
}

/** The bugs found on a criterion and platform after its pass was recorded, by filing or by a return that names them.
 *  A verify signed after that answered them: the gate had looked at every verdict. */
function foundAfter(pass: VerdictRecord, bugs: BugFront[], signoffs: Signoff[]): string[] {
  const returns = signoffs.filter((e) => e.decision === "return");
  const settled = Math.max(Date.parse(pass.at), ...signoffs.filter((e) => e.step === "verify" && e.decision === "pass").map((e) => Date.parse(e.at)));
  return bugs
    .filter((b) => b.status !== "rejected" && b.ac === pass.ac && (!b.platforms?.length || b.platforms.includes(pass.platform)))
    .filter((b) => [b.found_at, ...returns.filter((r) => r.bugs?.includes(b.id)).map((r) => r.at)].some((t) => t && Date.parse(t) > settled))
    .map((b) => b.id);
}

export function verificationMatrix(specs: FileSource, slug: string, platforms: string[]): Matrix {
  const spec = specs.read(`docs/features/${slug}/spec.md`) ?? "";
  const text = specs.read(verificationPath(slug));
  const records = text ? (parseVerification(text, verificationPath(slug)).value?.verdicts ?? []) : [];
  const latest = new Map<string, VerdictRecord>();
  for (const r of records) latest.set(`${r.ac}|${r.platform}`, r);
  const criteria = readCriteria(spec).map((c) => ({ ...c, cells: Object.fromEntries(platforms.map((p) => [p, latest.get(`${c.id}|${p}`) ?? null])) }));
  const bugs = bugsOf(specs, slug);
  const signed = specs.read(`docs/features/${slug}/hub/signoffs.yaml`);
  const signoffs = signed ? (parseSignoffs(signed, "signoffs.yaml").value ?? []) : [];
  const recheck: Record<string, string[]> = {};
  const open = criteria.flatMap((c) =>
    platforms.flatMap((p) => {
      const v = c.cells[p];
      const after = v?.verdict === "pass" ? foundAfter(v, bugs, signoffs) : [];
      if (after.length) recheck[`${c.id}|${p}`] = after;
      if (after.length) return [`${c.id} on ${p}: check again after ${after.join(", ")}`];
      return v?.verdict === "pass" || v?.verdict === "na" ? [] : [`${c.id} on ${p}: ${v?.verdict ?? "no verdict"}`];
    }),
  );
  return { platforms, criteria, complete: criteria.length > 0 && open.length === 0, open, recheck };
}

export interface VerdictInput {
  ac: string;
  platform: string;
  verdict: Verdict;
  bugs?: string[];
}

/** New verdicts appended to verification.yaml, checked against the spec's criteria and the feature's platforms. */
export function verdictChange(specs: FileSource, slug: string, platforms: string[], input: VerdictInput[], user: string, at: string, o: { /** False for a checkout that may not have a bug filed a moment ago. */ bugs?: boolean } = {}): Change {
  if (!input.length) throw new Error("Give at least one verdict");
  const filed = new Set(o.bugs === false ? [] : bugsOf(specs, slug).map((b) => b.id));
  const known = readCriteria(specs.read(`docs/features/${slug}/spec.md`) ?? "").map((c) => c.id);
  for (const v of input) {
    if (!known.includes(v.ac)) throw new Error(`${v.ac} is not a criterion of ${slug}`);
    if (!platforms.includes(v.platform)) throw new Error(`${v.platform} is not a platform of ${slug}; they are ${platforms.join(", ")}`);
    if (!(VERDICTS as readonly string[]).includes(v.verdict)) throw new Error(`A verdict is ${VERDICTS.join(", ")}`);
    if (v.verdict === "fail" && !v.bugs?.length) throw new Error(`${v.ac} on ${v.platform} fails: name the bug`);
    const unknown = o.bugs === false ? undefined : v.bugs?.find((b) => !filed.has(b));
    if (unknown) throw new Error(`${unknown} is not a bug of ${slug}${filed.size ? `; its bugs are ${[...filed].join(", ")}` : ": file it first"}`);
  }
  const path = verificationPath(slug);
  const base = specs.read(path);
  const head = base?.trim() ? (base.endsWith("\n") ? base : `${base}\n`) : "verdicts:\n";
  if (base?.trim() && !(parseYamlText(base) as { verdicts?: unknown } | null)?.verdicts) throw new Error(`${path} is not valid`);
  const lines = input.map((v) => `  - { ac: ${v.ac}, platform: ${v.platform}, verdict: ${v.verdict}${v.bugs?.length ? `, bugs: [${v.bugs.join(", ")}]` : ""}, user: ${JSON.stringify(user)}, at: ${at} }`);
  const next = `${head}${lines.join("\n")}\n`;
  const check = parseVerification(next, path);
  if (!check.value) throw new Error(check.issues.map((i) => i.message).join("; "));
  return { path, ...(base !== undefined ? { base } : {}), next };
}

/** A verdict from the QA page: a fail may bring the bug to file, with what QA saw as its title. */
export interface CheckInput extends VerdictInput {
  newBug?: { title: string; severity: string; team: string };
}

/**
 * What QA checked, with its bugs, as one save: a fail files its new bug, or opens a fixed one again; a pass closes a
 * fixed bug once every platform the bug is about passes or does not apply.
 */
export function checkChanges(specs: FileSource, config: Config, slug: string, platforms: string[], input: CheckInput[], user: string, at: string, foundIn?: string): Change[] {
  const changes = new Map<string, Change>();
  // Later parts see what the earlier ones wrote: two new bugs get two numbers.
  const view: FileSource = {
    read: (p) => (changes.has(p) ? changes.get(p)!.next : specs.read(p)),
    list: (prefix) => [...new Set([...specs.list(prefix), ...[...changes.keys()].filter((p) => p.startsWith(`${prefix}/`))])].sort(),
  };
  const put = (c: Change) => {
    const was = changes.get(c.path);
    const { base: _written, ...rest } = c;
    changes.set(c.path, was ? { ...rest, ...(was.base !== undefined ? { base: was.base } : {}) } : c);
  };
  const teams = config.teams.map((t) => t.id);
  const verdicts = input.map(({ newBug, ...v }) => {
    if (v.verdict !== "fail" || !newBug) return v;
    const c = bugChange(view, slug, { ...newBug, ac: v.ac, platforms: [v.platform] }, user, foundIn, teams, at);
    put(c);
    return { ...v, bugs: [...(v.bugs ?? []), /(BUG-\d+)\.md$/.exec(c.path)![1]!] };
  });
  put(verdictChange(view, slug, platforms, verdicts, user, at));
  const { open } = verificationMatrix(view, slug, platforms);
  for (const b of bugsOf(view, slug)) {
    if (b.status !== "retest") continue;
    if (verdicts.some((v) => v.verdict === "fail" && v.bugs?.includes(b.id))) {
      put(bugEditChange(view, slug, b.id, { status: "open" }, teams));
      continue;
    }
    const kind = config.teams.find((t) => t.id === b.team)?.kind;
    const about = platforms.filter((p) => (b.platforms?.length ? b.platforms.includes(p) : kind && platforms.includes(kind) ? p === kind : true));
    const passedNow = verdicts.some((v) => v.verdict === "pass" && v.ac === b.ac && about.includes(v.platform));
    if (passedNow && about.every((p) => !open.some((o) => o.startsWith(`${b.ac} on ${p}: `)))) put(bugEditChange(view, slug, b.id, { status: "closed" }, teams));
  }
  return [...changes.values()];
}
