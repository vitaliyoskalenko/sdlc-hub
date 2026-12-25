// Test servers and test builds. The list of servers is in config.yaml (the admin's). A server under test is held by one
// feature: docs/servers/<id>.yaml on main says which, who holds it and who tests. The hold ends by itself when QA signs
// the check (or the final check, as Settings says) or the feature is gone, so nobody has to remember to free it.
// A build is an app QA installs from a link (TestFlight, Firebase): hub/builds.yaml of the feature, append only.

import { stringify } from "yaml";
import type { Change } from "./access.ts";
import { parseBuilds, parseHold, parseSignoffs } from "./files.ts";
import type { Build, Hold } from "./schema/feature.ts";
import type { Config, Roles } from "./schema/project.ts";
import type { FileSource } from "./source.ts";

export type ServerConfig = NonNullable<Config["servers"]>[number];
export const holdPath = (server: string) => `docs/servers/${server}.yaml`;
export const buildsPath = (slug: string) => `docs/features/${slug}/hub/builds.yaml`;
/** The step whose sign-off frees a held server. */
export const holdUntil = (c: Config): "verify" | "qa-final" => c.hold_until ?? "verify";

/** Who holds a server now; undefined when nobody does, or when the hold ended by itself. */
export function holdOf(specs: FileSource, config: Config, server: string): Hold | undefined {
  const text = specs.read(holdPath(server));
  const h = text === undefined ? undefined : parseHold(text, holdPath(server)).value;
  return h && holds(specs, config, h) ? h : undefined;
}

export function holds(specs: FileSource, config: Config, h: Hold): boolean {
  const dir = `docs/features/${h.feature}`;
  if (specs.read(`${dir}/spec.md`) === undefined && specs.read(`${dir}/hub/feature.yaml`) === undefined) return false;
  const signs = parseSignoffs(specs.read(`${dir}/hub/signoffs.yaml`) ?? "[]", "signoffs.yaml").value ?? [];
  return !signs.some((s) => s.step === holdUntil(config) && s.decision === "pass" && Date.parse(s.at) > Date.parse(h.at));
}

/** Why a person may not free a held server, or undefined: its holder, its tester, the lead of its team and the admin may. */
export function freeProblem(roles: Roles, server: ServerConfig | undefined, h: Hold, user: string): string | undefined {
  const p = roles.people.find((x) => x.user === user);
  if (h.by === user || h.tester === user || p?.roles.includes("admin") || (p?.lead && server?.team && p.team === server.team)) return undefined;
  return `${server?.id ?? "The server"} is held by ${h.feature}: ${h.by}${h.tester && h.tester !== h.by ? ` or ${h.tester}` : ""}, the lead of its team or the admin frees it`;
}

export function holdChange(specs: FileSource, config: Config, roles: Roles, server: string, edit: { feature: string; tester?: string } | "free", user: string, at: string): Change {
  const s = config.servers?.find((x) => x.id === server);
  if (!s) throw new Error(`There is no server ${server}`);
  const path = holdPath(server);
  const base = specs.read(path);
  const now = holdOf(specs, config, server);
  if (edit === "free") {
    if (base === undefined || !now) throw new Error(`${server} is free already`);
    const no = freeProblem(roles, s, now, user);
    if (no) throw new Error(no);
    return { path, base };
  }
  if (!s.hold) throw new Error(`${server} is shared: no feature holds it`);
  if (now) throw new Error(`${now.feature} holds ${server}; ask ${now.by} to free it`);
  const h: Hold = { schema_version: 1, feature: edit.feature, by: user, ...(edit.tester ? { tester: edit.tester } : {}), at };
  if (!holds(specs, config, h)) throw new Error(`There is no feature ${edit.feature}`);
  if (edit.tester && !roles.people.some((p) => p.user === edit.tester)) throw new Error(`${edit.tester} is not in roles.yaml`);
  return { path, ...(base !== undefined ? { base } : {}), next: stringify(h, { lineWidth: 0 }) };
}

/** What hub-guard says of a change of a hold, beyond who may touch the file. */
export function holdFinding(change: Change, author: string, config: Config, roles: Roles, main: FileSource): string | undefined {
  const id = /^docs\/servers\/([^/]+)\.yaml$/.exec(change.path)?.[1];
  if (!id) return undefined;
  const now = holdOf(main, config, id);
  const server = config.servers?.find((s) => s.id === id);
  if (change.next === undefined) return now ? freeProblem(roles, server, now, author) : undefined;
  const h = parseHold(change.next, change.path).value;
  if (!h) return undefined; // invalidFiles says why
  if (!server?.hold) return `config.yaml has no server ${id} that a feature may hold`;
  if (now) return `${now.feature} holds ${id} already; it is freed first`;
  if (h.by !== author) return `A hold names the merge request author (${author}), not ${h.by}`;
  return undefined;
}

/** Whether a deploy may go to a server: nobody holds it, or the feature of the branch does. */
export function deployCheck(specs: FileSource, config: Config, server: string, feature: string | undefined): { ok: boolean; text: string } {
  if (!config.servers?.some((s) => s.id === server)) return { ok: false, text: `There is no server ${server} on Settings, Servers` };
  const h = holdOf(specs, config, server);
  if (!h) return { ok: true, text: `${server} is free` };
  if (h.feature === feature) return { ok: true, text: `${server} is held by ${feature}, which this is` };
  return { ok: false, text: `${server} is under test for ${h.feature}, held by ${h.by} since ${h.at.slice(0, 10)}. Use another server, or ask ${h.by} to free it` };
}

export function buildChange(specs: FileSource, config: Config, slug: string, b: { team: string; version: string; url: string; fixes?: string[] }, user: string, at: string): Change {
  if (!config.teams.some((t) => t.id === b.team)) throw new Error(`There is no team ${b.team}`);
  const path = buildsPath(slug);
  const base = specs.read(path);
  if (base !== undefined && !parseBuilds(base, path).value) throw new Error(`${path} is not valid; fix it first`);
  const entry: Build = { team: b.team, version: b.version.trim(), url: b.url.trim(), by: user, at, ...(b.fixes?.length ? { fixes: b.fixes } : {}) };
  // Added at the end as text, so the entries before it stay as they are.
  const next = `${base && !base.endsWith("\n") ? `${base}\n` : (base ?? "")}${stringify([entry], { lineWidth: 0 })}`;
  const check = parseBuilds(next, path);
  if (!check.value) throw new Error(check.issues.map((i) => i.message).join("; "));
  return { path, ...(base !== undefined ? { base } : {}), next };
}

export const readBuilds = (specs: FileSource, slug: string): Build[] => parseBuilds(specs.read(buildsPath(slug)) ?? "[]", buildsPath(slug)).value ?? [];
