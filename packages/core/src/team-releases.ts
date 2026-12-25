// Releases per team: docs/releases/<id>.yaml says what one team ships together (features and fixes), its version, the
// notes people read and how far the rollout is. Who releases a team is in config.yaml (released_by): Ops, the release
// manager, or the team's lead, as for the mobile apps. A feature named in a team release takes its rollout from the
// releases of all its teams; a feature in none keeps the rollout of its own release.yaml.

import { isMap, isSeq, parseDocument, stringify } from "yaml";
import type { Change } from "./access.ts";
import { parseBugFile, parseFeature, parseRelease, parseTeamRelease, type BugFile } from "./files.ts";
import type { Release, TeamRelease } from "./schema/feature.ts";
import type { Config, Flow, Person, Roles } from "./schema/project.ts";
import type { FileSource } from "./source.ts";

export type TeamReleaseEdit =
  | { kind: "create"; team: string; version: string; features: string[]; bugs: string[] }
  | { kind: "add"; features: string[]; bugs: string[] }
  | { kind: "take-out"; item: string }
  /** The notes and the version, as typed. */
  | { kind: "text"; notes?: string; version?: string }
  /** Sent to the store for review. */
  | { kind: "sent" }
  | { kind: "rollout"; stage: number }
  | { kind: "remove" };

export const teamReleasePath = (id: string) => `docs/releases/${id}.yaml`;
const PATH = /^docs\/releases\/([a-z0-9][a-z0-9-]*)\.yaml$/;
export const RELEASE_ID = /^[a-z0-9][a-z0-9-]*$/;
/** web and "v1.1.0 (12)" give web-v1-1-0-12: no dots, so the id is safe in an address. */
export const teamReleaseId = (team: string, version: string) => `${team}-${version.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")}`;

/** Ops releases a team unless Settings says its lead does; for the mobile apps the lead is the default. */
export function releasedBy(team: Config["teams"][number]): "ops" | "lead" {
  return team.released_by ?? (team.kind === "android" || team.kind === "ios" ? "lead" : "ops");
}

export function mayRelease(person: Person | undefined, config: Config, teamId: string): boolean {
  const t = config.teams.find((x) => x.id === teamId);
  if (!person || !t) return false;
  return person.roles.includes("admin") || (releasedBy(t) === "ops" ? person.roles.includes("ops") : !!person.lead && person.roles.includes("dev") && person.team === teamId);
}

/** Who releases a team, by name of the account. */
export const releasersOf = (config: Config, roles: Roles, team: string): string[] => {
  const t = config.teams.find((x) => x.id === team);
  return t ? roles.people.filter((p) => (releasedBy(t) === "ops" ? p.roles.includes("ops") : !!p.lead && p.roles.includes("dev") && p.team === team)).map((p) => p.user) : [];
};

export type ReleaseRow = TeamRelease & { id: string };

export function teamReleases(specs: FileSource): ReleaseRow[] {
  return specs.list("docs/releases").flatMap((p) => {
    const id = PATH.exec(p)?.[1];
    const r = id ? parseTeamRelease(specs.read(p) ?? "", p).value : undefined;
    return id && r ? [{ id, ...r }] : [];
  });
}

const DAY = 86_400_000;
/** When everyone has it, the watch starts; it ends after the flow's days. */
export const watchEndOf = (r: Pick<TeamRelease, "rollout">, flow: Flow): string | null =>
  r.rollout && r.rollout.stage >= 100 ? new Date(Date.parse(r.rollout.at) + flow.release.watch_days * DAY).toISOString().replace(/\.\d+Z$/, "Z") : null;

/** Where one feature is in each of its teams' releases; null when no team release names it. */
export function featureReleases(specs: FileSource, slug: string): { team: string; release?: ReleaseRow }[] | null {
  const mine = teamReleases(specs).filter((r) => r.features.includes(slug));
  if (!mine.length) return null;
  const teams = Object.keys(parseFeature(specs.read(`docs/features/${slug}/hub/feature.yaml`) ?? "", "feature.yaml").value?.teams ?? {});
  return [...new Set([...teams, ...mine.map((r) => r.team)])].map((team) => {
    const release = mine.find((r) => r.team === team);
    return { team, ...(release ? { release } : {}) };
  });
}

/** release.yaml of a feature, with the rollout, versions and watch of the team releases that name it. */
export function withTeamReleases<T extends Release>(specs: FileSource, flow: Flow, slug: string, own: T): T {
  const parts = featureReleases(specs, slug);
  if (!parts) return own;
  const { rollout: _r, watch: _w, versions: _v, ...rest } = own;
  const stages = parts.map((p) => p.release?.rollout?.stage ?? 0);
  const at = parts.flatMap((p) => p.release?.rollout?.at ?? []).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1);
  const stage = Math.min(...stages);
  return {
    ...rest,
    versions: Object.fromEntries(parts.flatMap((p) => (p.release ? [[p.team, p.release.version]] : []))),
    // The feature is out only when every team is: one team at 100% is progress, not a release.
    ...(at ? { rollout: { stage, at } } : {}),
    ...(at && stage >= 100 ? { watch: { started: at, days: flow.release.watch_days } } : {}),
  } as unknown as T;
}

const bugsOf = (specs: FileSource, slug: string): BugFile[] => specs.list(`docs/features/${slug}/hub/bugs`).flatMap((p) => (p.endsWith(".md") ? (parseBugFile(specs.read(p) ?? "", p).value ?? []) : []));
const goOf = (specs: FileSource, slug: string) => parseRelease(specs.read(`docs/features/${slug}/hub/release.yaml`) ?? "{}", "release.yaml").value?.go?.value === "go";
const featureOf = (specs: FileSource, slug: string) => parseFeature(specs.read(`docs/features/${slug}/hub/feature.yaml`) ?? "", "feature.yaml").value;

export interface ReleaseItem {
  /** The slug of a feature, or slug/BUG-0001 of a fix. */
  id: string;
  title: string;
  /** The feature a fix belongs to. */
  feature?: string;
  /** A feature with the PM's go, a bug that QA closed. */
  ready: boolean;
}

export function itemOf(specs: FileSource, id: string): ReleaseItem | undefined {
  const [slug, bug] = id.split("/") as [string, string?];
  if (!bug) {
    const f = featureOf(specs, slug);
    return f ? { id, title: f.title, ready: goOf(specs, slug) } : undefined;
  }
  const b = bugsOf(specs, slug).find((x) => x.front.id === bug)?.front;
  return b ? { id, title: b.title, feature: featureOf(specs, slug)?.title ?? slug, ready: b.status === "closed" } : undefined;
}

/**
 * What a team can put in a release: its features from staging on that are in none, and the bugs of a feature that is
 * out already (another fix goes out with its feature). `atStaging` names the features that came that far.
 */
export function releasable(specs: FileSource, team: string, features: { slug: string; atStaging: boolean; released: boolean }[]): ReleaseItem[] {
  const all = teamReleases(specs);
  const taken = new Set(all.filter((r) => r.team === team).flatMap((r) => [...r.features, ...r.bugs]));
  return features.flatMap(({ slug, atStaging, released }) => {
    const f = featureOf(specs, slug);
    if (!f?.teams || !(team in f.teams)) return [];
    const own = parseRelease(specs.read(`docs/features/${slug}/hub/release.yaml`) ?? "{}", "release.yaml").value;
    const outAt = all.find((r) => r.team === team && r.features.includes(slug))?.rollout?.at ?? (own?.rollout?.stage ? (own.rollout.at ?? own.watch?.started) : undefined);
    const out = released || !!outAt;
    const ids = [
      ...(!out && atStaging && !taken.has(slug) ? [slug] : []),
      ...(out ? bugsOf(specs, slug).filter((b) => b.front.team === team && b.front.status === "closed" && !!b.front.found_at && !!outAt && Date.parse(b.front.found_at) > Date.parse(outAt)).map((b) => `${slug}/${b.front.id}`) : []),
    ];
    return ids.filter((id) => !taken.has(id)).flatMap((id) => itemOf(specs, id) ?? []);
  });
}

/** The first notes of a release, from its list. People then change every word. */
export function notesFrom(specs: FileSource, r: { features: string[]; bugs: string[] }): string {
  const line = (id: string) => itemOf(specs, id)?.title ?? id;
  return [...r.features.map((f) => `New: ${line(f)}`), ...(r.bugs.length ? ["Fixed:", ...r.bugs.map((b) => `• ${line(b)}`)] : [])].join("\n");
}

/** Why a change of a release may not be made, beyond who may touch the file; undefined when it may. */
function problemOf(specs: FileSource, config: Config, id: string, was: TeamRelease | undefined, next: TeamRelease | undefined): string | undefined {
  const before = was?.rollout?.stage ?? 0;
  if (!next) return was?.rollout ? "A release that went out stays as a record" : undefined;
  if (!config.teams.some((t) => t.id === next.team)) return `config.yaml has no team ${next.team}`;
  if (was && was.team !== next.team) return "A release stays its team's";
  const items = [...next.features, ...next.bugs];
  if (new Set(items).size !== items.length) return "Something is in the list twice";
  const had = new Set(was ? [...was.features, ...was.bugs] : []);
  if (was?.rollout && (items.length !== had.size || items.some((x) => !had.has(x)))) return "It is already going out: what is in it stays";
  for (const x of items.filter((x) => !had.has(x))) {
    if (!itemOf(specs, x)) return `There is no ${x}`;
    if (!x.includes("/") && parseRelease(specs.read(`docs/features/${x}/hub/release.yaml`) ?? "{}", "release.yaml").value?.rollout?.stage) return `${x} went out by itself already`;
    const other = teamReleases(specs).find((r) => r.id !== id && r.team === next.team && [...r.features, ...r.bugs].includes(x));
    if (other) return `${x} is in ${other.id} already`;
  }
  if (was?.rollout && !next.rollout) return "The rollout stays on record: set it to 0% to roll back";
  if ((next.rollout?.stage ?? 0) > before) {
    if (!items.length) return "Nothing is in this release yet";
    const wait = items.map((x) => itemOf(specs, x)).filter((x) => x && !x.ready);
    if (wait.length) return `Not ready: ${wait.map((x) => `${x!.title} (${x!.feature ? "QA closes the bug" : "the PM's go"})`).join("; ")}`;
  }
  return undefined;
}

export function teamReleaseChange(specs: FileSource, config: Config, roles: Roles, id: string | null, edit: TeamReleaseEdit, user: string, at: string): Change {
  const person = roles.people.find((p) => p.user === user);
  const refuse = (team: string) => {
    if (!mayRelease(person, config, team)) throw new Error(`${team} is released by ${releasersOf(config, roles, team).join(" or ") || "Ops"}`);
  };
  const finish = (path: string, rid: string, base: string | undefined, next: string): Change => {
    const r = parseTeamRelease(next, path);
    if (!r.value) throw new Error(r.issues.map((i) => i.message).join("; "));
    const why = problemOf(specs, config, rid, base === undefined ? undefined : parseTeamRelease(base, path).value, r.value);
    if (why) throw new Error(why);
    return { path, ...(base !== undefined ? { base } : {}), next };
  };
  if (edit.kind === "create") {
    refuse(edit.team);
    const rid = teamReleaseId(edit.team, edit.version);
    if (!/[a-z0-9]/i.test(edit.version) || !RELEASE_ID.test(rid)) throw new Error("Write the version, such as v1.2.0");
    const path = teamReleasePath(rid);
    if (specs.read(path) !== undefined) throw new Error(`${edit.team} has a release ${edit.version.trim()} already`);
    const r: TeamRelease = { schema_version: 1, team: edit.team, version: edit.version.trim(), created: { by: user, at }, features: edit.features, bugs: edit.bugs, notes: notesFrom(specs, edit) };
    return finish(path, rid, undefined, stringify(r, { lineWidth: 0 }));
  }
  const path = teamReleasePath(id ?? "");
  const base = id && RELEASE_ID.test(id) ? specs.read(path) : undefined;
  const was = base === undefined ? undefined : parseTeamRelease(base, path).value;
  if (base === undefined || !was) throw new Error(`There is no release ${id ?? ""} that loads`);
  refuse(was.team);
  if (edit.kind === "remove") {
    const why = problemOf(specs, config, id!, was, undefined);
    if (why) throw new Error(why);
    return { path, base };
  }
  const doc = parseDocument(base);
  switch (edit.kind) {
    case "add": {
      const features = [...was.features, ...edit.features.filter((x) => !was.features.includes(x))];
      const bugs = [...was.bugs, ...edit.bugs.filter((x) => !was.bugs.includes(x))];
      // Its lines go to the end of the notes, and the words people wrote stay.
      const added = notesFrom(specs, { features: features.slice(was.features.length), bugs: bugs.slice(was.bugs.length) });
      doc.set("features", doc.createNode(features));
      doc.set("bugs", doc.createNode(bugs));
      if (added) doc.set("notes", [was.notes.trimEnd(), was.bugs.length ? added.replace(/^Fixed:\n/m, "") : added].filter(Boolean).join("\n"));
      break;
    }
    case "take-out": {
      if (![...was.features, ...was.bugs].includes(edit.item)) throw new Error(`${edit.item} is not in this release`);
      doc.set("features", doc.createNode(was.features.filter((x) => x !== edit.item)));
      doc.set("bugs", doc.createNode(was.bugs.filter((x) => x !== edit.item)));
      // Its line goes too when nobody changed it.
      const title = itemOf(specs, edit.item)?.title;
      let lines = was.notes.split("\n").filter((l) => l !== `New: ${title}` && l !== `• ${title}`);
      if (!lines.some((l) => l.startsWith("•"))) lines = lines.filter((l) => l !== "Fixed:");
      doc.set("notes", lines.join("\n"));
      break;
    }
    case "text":
      if (edit.notes !== undefined) doc.set("notes", edit.notes.replace(/\r\n/g, "\n").trimEnd());
      if (edit.version !== undefined) doc.set("version", edit.version.trim());
      break;
    case "sent":
      doc.set("sent", at);
      break;
    case "rollout":
      if (!Number.isFinite(edit.stage) || edit.stage < 0 || edit.stage > 100) throw new Error("The rollout stage is 0 to 100 percent");
      doc.set("rollout", doc.createNode({ stage: edit.stage, at, by: user }));
      break;
  }
  for (const k of ["features", "bugs"]) {
    const n = doc.get(k);
    if (isSeq(n)) n.flow = false;
  }
  const ro = doc.get("rollout");
  if (isMap(ro)) ro.flow = true;
  const next = doc.toString({ lineWidth: 0 });
  if (next === base) throw new Error("Nothing to change");
  return finish(path, id!, base, next);
}

/** What hub-guard says of a change of a team release: whose it is, and that nothing goes out unready. */
export function teamReleaseFinding(change: Change, author: string, config: Config, roles: Roles, main: FileSource, byRole: boolean): string | undefined {
  const id = PATH.exec(change.path)?.[1];
  if (!id) return change.path.startsWith("docs/releases/") && change.path.endsWith(".yaml") ? "Name the file <team>-<version>.yaml, in lower case" : undefined;
  const was = change.base === undefined ? undefined : parseTeamRelease(change.base, change.path).value;
  const next = change.next === undefined ? undefined : parseTeamRelease(change.next, change.path).value;
  if (change.next !== undefined && !next) return undefined; // invalidFiles says why
  const person = roles.people.find((p) => p.user === author);
  for (const team of new Set([was?.team, next?.team]))
    if (byRole && team && config.teams.some((t) => t.id === team) && !mayRelease(person, config, team)) return `${team} is released by ${releasersOf(config, roles, team).join(" or ") || "Ops"}; ${author} is not`;
  if (next?.rollout && next.rollout.stage !== was?.rollout?.stage && next.rollout.by !== author) return `The rollout names the merge request author (${author}), not ${next.rollout.by}`;
  return problemOf(main, config, id, was, next);
}
