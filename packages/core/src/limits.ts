// Restrictions for the code assistants. The admin's are in .hub/limits.yaml, for every repository; a team lead adds the
// team's in docs/limits/<team>.yaml, for that team's repository. Rules only forbid or ask, and the strictest wins, so a
// team adds and never loosens. The hub writes them into the files the assistants read themselves: here for product-specs,
// and through hub-fanout for each team repository.

import { z } from "zod";
import { parseDocument } from "yaml";
import type { Change } from "./access.ts";
import type { Issue } from "./issues.ts";
import { claudePermissions, LIMIT_DO, limitProblem, type LimitRule, type Limits } from "./limits-rules.ts";
import { parseYaml } from "./parse.ts";
import { schemaVersion } from "./schema/common.ts";
import type { FileSource } from "./source.ts";

export const PROJECT_LIMITS = ".hub/limits.yaml";
export const teamLimitsPath = (team: string) => `docs/limits/${team}.yaml`;

const rule = z.strictObject({ do: z.enum(LIMIT_DO), which: z.string().min(1).max(200), when: z.enum(["never", "ask"]), why: z.string().min(1).max(200).regex(/^[^\n\r]*$/, "Write the reason on one line").optional() }).superRefine((r, ctx) => {
  const p = limitProblem(r);
  if (p) ctx.addIssue({ code: "custom", path: ["which"], message: p });
});
const limitsSchema = z.strictObject({ schema_version: schemaVersion, rules: z.array(rule).max(200), no_skip: z.boolean().optional() });
const teamSchema = z.strictObject({ schema_version: schemaVersion, rules: z.array(rule).max(200) });
export const parseLimits = (text: string, file: string) => parseYaml(limitsSchema, text, file);
export const parseTeamLimits = (text: string, file: string) => parseYaml(teamSchema, text, file);

export interface LoadedLimits {
  project: Limits;
  /** By team id, only the teams that added some. */
  teams: Record<string, LimitRule[]>;
  issues: Issue[];
}

export function loadLimits(specs: FileSource, teams: string[]): LoadedLimits {
  const issues: Issue[] = [];
  const text = specs.read(PROJECT_LIMITS);
  const p = text === undefined ? undefined : parseLimits(text, PROJECT_LIMITS);
  if (p) issues.push(...p.issues);
  const out: LoadedLimits = { project: { rules: p?.value?.rules ?? [], ...(p?.value?.no_skip ? { no_skip: true } : {}) }, teams: {}, issues };
  for (const t of teams) {
    const mine = specs.read(teamLimitsPath(t));
    if (mine === undefined) continue;
    const r = parseTeamLimits(mine, teamLimitsPath(t));
    issues.push(...r.issues);
    out.teams[t] = r.value?.rules ?? [];
  }
  return out;
}

const HEAD = (team?: string) => `# Restrictions for the code assistants${team ? ` in this team's repository, added by its lead` : ", in every repository"}. Changed on Settings, Restrictions.\n`;

/** The new file for what the site sends, or why not. */
export function limitsChange(specs: FileSource, edit: { team?: string; rules: LimitRule[]; no_skip?: boolean }): Change | string {
  const path = edit.team ? teamLimitsPath(edit.team) : PROJECT_LIMITS;
  const base = specs.read(path);
  const clean = edit.rules.map((r) => ({ do: r.do, which: typeof r.which === "string" ? r.which.trim() : r.which, when: r.when, ...(r.why?.trim() ? { why: r.why.trim() } : {}) }));
  const value = { schema_version: 1, ...(!edit.team && edit.no_skip ? { no_skip: true } : {}), rules: clean };
  const doc = parseDocument("");
  doc.contents = doc.createNode(value) as unknown as typeof doc.contents;
  const rules = doc.get("rules") as { items?: { flow?: boolean }[] } | undefined;
  for (const item of rules?.items ?? []) item.flow = true;
  const next = HEAD(edit.team) + doc.toString({ lineWidth: 0 });
  const read = edit.team ? parseTeamLimits(next, path) : parseLimits(next, path);
  if (!read.value) return read.issues.map((i) => i.message).join("; ");
  if (base === next || (base === undefined && !clean.length && !edit.no_skip)) return "Nothing to change";
  return { path, ...(base !== undefined ? { base } : {}), next };
}

// --- the assistants' own files

const CLAUDE = ".claude/settings.json";
/** What the hub put into .claude/settings.json, so it takes out only its own rules the next time. */
export const LIMITS_NOTE = ".claude/hub-limits.json";
const CODEX = ".codex/rules/hub.rules";
export const LIMIT_FILES = [CLAUDE, LIMITS_NOTE, CODEX];

const json = (x: unknown) => `${JSON.stringify(x, null, 2)}\n`;
const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);

/** Codex reads command rules only: exact words from the start. A rule with * inside, or for all commands, has no form there. */
function codexRules(rules: LimitRule[]): string {
  const lines = rules
    .filter((r) => r.do === "run")
    .map((r) => ({ words: r.which.trim().replace(/ \*$/, "").split(/\s+/), r }))
    .filter(({ words }) => !words.some((w) => w.includes("*")))
    .map(({ words, r }) => `prefix_rule(\n    pattern = ${JSON.stringify(words)},\n    decision = "${r.when === "never" ? "forbidden" : "prompt"}",\n${r.why ? `    justification = ${JSON.stringify(r.why)},\n` : ""})\n`);
  return `# Written by SDLC Hub from the project's restrictions (Settings, Restrictions). Change them there.\n${lines.join("")}`;
}

/**
 * The assistants' files with these limits, by path; only those that change, null for one to remove. What a person or a
 * team wrote in .claude/settings.json stays. A settings file that is not JSON is left alone, and named.
 */
export function limitFiles(read: (path: string) => string | undefined, limits: Limits, o: { codex: boolean }): { files: Record<string, string | null>; problem?: string } {
  const files: Record<string, string | null> = {};
  const put = (path: string, next: string | null) => {
    const now = read(path);
    if (next === null ? now !== undefined : now !== next) files[path] = next;
  };
  const codex = o.codex && limits.rules.some((r) => r.do === "run") ? codexRules(limits.rules) : null;
  put(CODEX, codex);

  const now = read(CLAUDE);
  let s: Record<string, unknown> = {};
  let had: { deny: string[]; ask: string[]; bypass: boolean } = { deny: [], ask: [], bypass: false };
  try {
    const parsed: unknown = now?.trim() ? JSON.parse(now) : {};
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    s = parsed as Record<string, unknown>;
  } catch {
    return { files, problem: `${CLAUDE} is not valid JSON, so the restrictions for Claude Code were not written` };
  }
  try {
    const note = JSON.parse(read(LIMITS_NOTE) ?? "{}") as Record<string, unknown>;
    had = { deny: strings(note["deny"]), ask: strings(note["ask"]), bypass: note["disableBypassPermissionsMode"] === "disable" };
  } catch {
    /* no note to go by: everything there counts as someone's own */
  }
  const want = claudePermissions(limits);
  const perms = { ...((s["permissions"] as Record<string, unknown> | undefined) ?? {}) };
  const note: Record<string, unknown> = {};
  for (const k of ["deny", "ask"] as const) {
    const own = strings(perms[k]).filter((x) => !had[k].includes(x));
    // One the team already had stays the team's: it is not in the note, and does not go when the hub's go.
    const added = (want[k] ?? []).filter((x) => !own.includes(x));
    if (added.length) note[k] = added;
    if (own.length + added.length) perms[k] = [...own, ...added];
    else delete perms[k];
  }
  if (want.disableBypassPermissionsMode && (had.bypass || perms["disableBypassPermissionsMode"] === undefined)) {
    perms["disableBypassPermissionsMode"] = "disable";
    note["disableBypassPermissionsMode"] = "disable";
  } else if (had.bypass) delete perms["disableBypassPermissionsMode"];
  const next = { ...s };
  if (Object.keys(perms).length) next["permissions"] = perms;
  else delete next["permissions"];
  // Same content in the person's own layout is no change.
  if (JSON.stringify(next) !== JSON.stringify(s)) put(CLAUDE, Object.keys(next).length ? json(next) : null);
  put(LIMITS_NOTE, Object.keys(note).length ? json({ about: "Rules SDLC Hub wrote into settings.json. Change them on the hub: Settings, Restrictions.", ...note }) : null);
  return { files };
}
