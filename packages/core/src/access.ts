// Who may change which paths: "Roles and the paths they may change" and "Guard rules" in the specification.
// The site uses this to disable controls, and hub-guard runs the same code at merge (guard.ts adds the rules for the
// entries of signoffs.yaml).

import picomatch from "picomatch";
import { isDeepStrictEqual } from "node:util";
import { parse as parseYamlText } from "yaml";
import { checkRegionEdit, type Region } from "./content/structure.ts";
import { splitFrontMatter } from "./parse.ts";
import type { BuiltinRole } from "./schema/common.ts";
import { contractTeam, type Config, type Person, type Roles } from "./schema/project.ts";

export interface AccessContext {
  config: Config;
  roles: Roles;
  /** Who the lead gave a step of a feature to, for a team (assignments.yaml on main): that developer writes its file. */
  stepOwner?: (slug: string, step: string, team: string) => string | undefined;
}

/** The file of each step that lives in product-specs, written by the contract team's lead or whom they gave the step. */
const STEP_FILE: [RegExp, string][] = [
  [/^docs\/features\/([^/]+)\/sad\.md$/, "tech-design"],
  [/^docs\/features\/([^/]+)\/data-model\.md$/, "data-model"],
  [/^docs\/features\/([^/]+)\/contracts\/.+$/, "api"],
];

/** The step a developer of the contract team was given, when the path is that step's file. */
function givenStep(person: Person, ctx: AccessContext, path: string): string | undefined {
  const contract = contractTeam(ctx.config)?.id;
  if (!contract || !ctx.stepOwner || person.team !== contract || !person.roles.includes("dev")) return undefined;
  for (const [re, step] of STEP_FILE) {
    const m = re.exec(path);
    if (m && ctx.stepOwner(m[1]!, step, contract) === person.user) return step;
  }
  return undefined;
}

/** One changed path. `base` is the version on main (absent for a new file); `next` is absent for a deletion. */
export interface Change {
  path: string;
  /** For a rename, the old path. A rename counts as a change to both paths. */
  from?: string;
  base?: string;
  next?: string;
  /** base64: base and next are a binary file's bytes (a design snapshot), not text. */
  encoding?: "base64";
}

export type AccessResult = { ok: true; rule: string } | { ok: false; reason: string; line?: number };

const F = "docs/features/*";
/** Whoever tests or deploys holds a server and frees it; guard.ts checks whose hold it is. */
const HOLDS = "docs/servers/*.yaml";
/** Ops and every lead; guard.ts checks whose team the release is. */
const RELEASES = "docs/releases/*.yaml";

/** The path rules init writes for each built-in role. A `roles:` entry in roles.yaml replaces the role's list. */
export const DEFAULT_ROLE_RULES: Record<BuiltinRole, string[]> = {
  admin: ["**"],
  po: [
    `${F}/spec.md`,
    `${F}/.size`,
    `${F}/.route`,
    "CONTEXT.md",
    `${F}/CONTEXT.md`,
    `${F}/hub/feature.yaml`,
    `${F}/hub/validation/**`,
    `${F}/sad.md#front:feature_size`,
    `${F}/hub/signoffs.yaml`,
    "docs/adopt/jira.*",
    "docs/adopt/taskme.*",
    "docs/adopt/confluence.*",
  ],
  pm: ["docs/roadmap.md", `${F}/hub/feature.yaml`, `${F}/hub/release.yaml#keys:go`, `${F}/hub/signoffs.yaml`, "docs/adopt/jira.*", "docs/adopt/taskme.*", "docs/adopt/confluence.*", HOLDS],
  // The designer keeps the feature's Figma page in feature.yaml, and nothing else in it.
  designer: ["docs/design-system.md", `${F}/ux-flows.md`, `${F}/screens.md`, `${F}/design/**`, `${F}/screens.pen`, `${F}/hub/feature.yaml#keys:links.figma`, `${F}/hub/signoffs.yaml`, "docs/adopt/figma.*"],
  // task-checks.yaml: the lead's check of a task a developer did, and the developer's "check it again".
  dev: [`${F}/hub/bugs/*.md#front:status`, `${F}/hub/signoffs.yaml`, `${F}/hub/task-checks.yaml`, `${F}/hub/assignments.yaml`, `${F}/hub/builds.yaml`, HOLDS],
  qa: [`${F}/test-plan.md`, `${F}/spec.md#Test plan`, `${F}/hub/bugs/**`, `${F}/hub/cases/**`, `${F}/hub/verification.yaml`, `${F}/hub/signoffs.yaml`, HOLDS],
  ops: [`${F}/hub/release.yaml#keys:!go`, `${F}/hub/signoffs.yaml`, `${F}/hub/builds.yaml`, HOLDS, RELEASES],
};

/** Every lead: validation reports, and what /hub:adopt read from the team repositories. */
export const LEAD_RULES = [`${F}/hub/validation/**`, "docs/adopt/repos.*", RELEASES];
/** The contract team's lead: the only files of steps 5 to 7 that live in product-specs. */
export const CONTRACT_LEAD_RULES = [`${F}/sad.md`, `${F}/data-model.md`, `${F}/contracts/**`];

interface Rule {
  source: string;
  match: (path: string) => boolean;
  region?: Region;
  /**
   * For a YAML data file: the keys the rule allows (`#keys:go`, or a nested one such as `#keys:links.figma`), or all
   * top-level keys but these (`#keys:!go`).
   */
  keys?: { only: string[] } | { except: string[] };
}

function parseRule(source: string): Rule {
  const hash = source.indexOf("#");
  const glob = hash < 0 ? source : source.slice(0, hash);
  const fragment = hash < 0 ? undefined : source.slice(hash + 1);
  let region: Region | undefined;
  let keys: Rule["keys"];
  if (fragment?.startsWith("keys:")) {
    const list = fragment.slice("keys:".length);
    keys = list.startsWith("!") ? { except: list.slice(1).split(",") } : { only: list.split(",") };
  } else if (fragment?.startsWith("front:")) region = { kind: "front", key: fragment.slice("front:".length) };
  // `#Test plan` names a level-2 section, where SDD writes; `#### Title` gives the level explicitly.
  else if (fragment) region = { kind: "section", heading: fragment.startsWith("#") ? fragment : `## ${fragment}` };
  return { source, match: picomatch(glob, { dot: true }), region, ...(keys ? { keys } : {}) };
}

function rulesFor(person: Person, ctx: AccessContext): Rule[] {
  const sources: string[] = [];
  for (const role of person.roles) {
    const custom = ctx.roles.roles?.[role]?.write;
    sources.push(...(custom ?? DEFAULT_ROLE_RULES[role as BuiltinRole] ?? []));
  }
  if (person.lead && person.roles.includes("dev")) {
    sources.push(...LEAD_RULES);
    // Restrictions for the assistants in the team's own repository: a lead adds to the project's.
    if (person.team) sources.push(`docs/limits/${person.team}.yaml`);
    if (person.team && contractTeam(ctx.config)?.id === person.team) sources.push(...CONTRACT_LEAD_RULES);
  }
  return sources.map(parseRule);
}

/**
 * How much of a file a person may write by their roles: all of it, only some regions (a section or a front matter
 * key), or nothing. The site uses it to offer an editor; the guard still judges the change itself.
 */
export type WriteScope = { kind: "file"; rule: string } | { kind: "regions"; regions: Region[] } | { kind: "none" };

export function writeScope(user: string, path: string, ctx: AccessContext): WriteScope {
  const person = ctx.roles.people.find((p) => p.user === user);
  if (!person) return { kind: "none" };
  const given = givenStep(person, ctx, path);
  if (given) return { kind: "file", rule: `${given}, which the lead gave to ${person.user} (assignments.yaml)` };
  const regions: Region[] = [];
  for (const rule of rulesFor(person, ctx)) {
    if (!rule.match(path) || rule.keys) continue;
    if (!rule.region) return { kind: "file", rule: rule.source };
    regions.push(rule.region);
  }
  return regions.length ? { kind: "regions", regions } : { kind: "none" };
}

/** Files that only grow: a new version keeps every entry of the old one. */
const SIGNOFFS = picomatch([`${F}/hub/signoffs.yaml`, `${F}/hub/task-checks.yaml`, `${F}/hub/assignments.yaml`, `${F}/hub/builds.yaml`], { dot: true });
const BUG = picomatch(`${F}/hub/bugs/*.md`, { dot: true });

export function checkChange(user: string, change: Change, ctx: AccessContext): AccessResult {
  const person = ctx.roles.people.find((p) => p.user === user);
  if (!person) return { ok: false, reason: `${user} is not in roles.yaml` };
  if (change.from !== undefined && change.from !== change.path) {
    // A rename is a deletion of the old path and a new file at the new one, each checked in full.
    const old = checkPath(person, ctx, change.from, change.base, undefined);
    if (!old.ok) return old;
    return checkPath(person, ctx, change.path, undefined, change.next);
  }
  return checkPath(person, ctx, change.path, change.base, change.next);
}

function checkPath(person: Person, ctx: AccessContext, path: string, base: string | undefined, next: string | undefined): AccessResult {
  if (base === undefined && next !== undefined && ownKeyFile(person, path)) return { ok: true, rule: ".hub/keys/<own user>/<machine>.pub" };
  const given = givenStep(person, ctx, path);
  if (given) return { ok: true, rule: `${given}, which the lead gave to ${person.user} (assignments.yaml)` };

  let refusal: AccessResult | undefined;
  for (const rule of rulesFor(person, ctx)) {
    if (!rule.match(path)) continue;
    if (rule.keys) {
      const r = checkKeys(base, next, rule.keys);
      if (r === true) return { ok: true, rule: rule.source };
      refusal ??= { ok: false, reason: r };
      continue;
    }
    if (!rule.region) {
      if (SIGNOFFS(path) && !person.roles.includes("admin")) {
        // Append-only: the file on main must stay as it is at the start of the new version.
        if (base !== undefined && (next === undefined || !next.startsWith(base))) {
          refusal ??= { ok: false, reason: `${path.split("/").pop()} is append-only: existing entries cannot be edited or removed` };
          continue;
        }
      }
      return { ok: true, rule: rule.source };
    }
    if (next === undefined) {
      refusal ??= { ok: false, reason: `${rule.source} allows one part of the file, not deleting it` };
      continue;
    }
    if (rule.region.kind === "front" && rule.region.key === "status" && BUG(path) && !bugOfOwnTeam(person, base)) {
      refusal ??= { ok: false, reason: "A developer may change the status of a bug on their own team only" };
      continue;
    }
    // The team that rejects a bug says why, beside the status.
    const bug = rule.region.kind === "front" && rule.region.key === "status" && BUG(path);
    const r = checkRegionEdit(bug ? withoutReason(base) : base, bug ? withoutReason(next)! : next, rule.region);
    if (r.ok) return { ok: true, rule: rule.source };
    refusal ??= { ok: false, reason: r.reason, ...(r.line !== undefined ? { line: r.line } : {}) };
  }
  return refusal ?? { ok: false, reason: `No role of ${person.user} (${person.roles.join(", ")}) may change ${path}` };
}

/** A bug file without the reason line of its front matter, to compare the rest. */
const withoutReason = (text: string | undefined) => text?.replace(/^---\n[\s\S]*?\n---$/m, (front) => front.replace(/^reason: .*\n/m, ""));

/** Compares two YAML data files key by key: only the allowed top-level keys may differ. */
function checkKeys(base: string | undefined, next: string | undefined, keys: NonNullable<Rule["keys"]>): true | string {
  if (next === undefined) return "This rule allows some fields of the file, not deleting it";
  let a: Record<string, unknown>;
  let b: Record<string, unknown>;
  try {
    a = (base === undefined ? {} : (parseYamlText(base) ?? {})) as Record<string, unknown>;
    b = (parseYamlText(next) ?? {}) as Record<string, unknown>;
  } catch {
    return "The file is not valid YAML";
  }
  if ("only" in keys) {
    // Everything but the allowed keys must stay as it is; a key's parent that only held it may come or go with it.
    const x = without(a, keys.only);
    const y = without(b, keys.only);
    const bad = [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !isDeepStrictEqual(x[k], y[k]));
    return bad.length ? `Your role may change only ${keys.only.join(", ")} in this file, not ${bad.join(", ")}` : true;
  }
  const changed = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !isDeepStrictEqual(a[k], b[k]));
  const bad = changed.filter((k) => keys.except.includes(k));
  return bad.length ? `Your role may not change ${bad.join(", ")} in this file` : true;
}

/** A copy of a YAML document without these keys (dotted for nested ones), and without a map they leave empty. */
function without(doc: Record<string, unknown>, paths: string[]): Record<string, unknown> {
  const copy = structuredClone(doc);
  for (const path of paths) {
    const parts = path.split(".");
    const chain: Record<string, unknown>[] = [copy];
    for (const p of parts.slice(0, -1)) {
      const next = chain.at(-1)![p];
      if (!next || typeof next !== "object" || Array.isArray(next)) break;
      chain.push(next as Record<string, unknown>);
    }
    if (chain.length !== parts.length) continue;
    delete chain.at(-1)![parts.at(-1)!];
    for (let i = chain.length - 1; i > 0; i--) if (!Object.keys(chain[i]!).length) delete chain[i - 1]![parts[i - 1]!];
  }
  return copy;
}

function ownKeyFile(person: Person, path: string): boolean {
  // A folder per person: with <user>-<machine>.pub, user "olena" could add a key named like "olena-k"'s.
  const prefix = `.hub/keys/${person.user}/`;
  return path.startsWith(prefix) && path.endsWith(".pub") && !path.slice(prefix.length).includes("/");
}

function bugOfOwnTeam(person: Person, base: string | undefined): boolean {
  if (base === undefined || !person.team) return false;
  const front = splitFrontMatter(base)?.front ?? "";
  return new RegExp(`^team:[ \\t]*["']?${person.team}["']?[ \\t]*$`, "m").test(front);
}
