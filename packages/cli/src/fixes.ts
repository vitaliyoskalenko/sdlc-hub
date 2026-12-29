// The fixes a developer sent from the site: kept beside the saves, in the git directory of the product-specs checkout.
// When the team's main has a fix, its bugs go to retest in the name of the person who sent it.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { detectFeature } from "@sdlc-hub/core";
import { openProject } from "@sdlc-hub/git";
import { fixMerged, saveBugEdit, teamCloneDir, type Save, type Saver } from "@sdlc-hub/save";

export interface SentFix {
  slug: string;
  team: string;
  user: string;
  bugs: string[];
  title: string;
  sha: string;
  at: string;
  /** It merges by itself when the tests pass; otherwise a person merges it. */
  merge: boolean;
  mr?: { iid: number; url: string };
  /** pending: the team's main does not have it yet. */
  state: "pending" | "merged";
}

export const toFix = (status: string) => status === "open" || status === "fixing";

export function fixStore(root: string) {
  const common = resolve(root, execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim());
  const file = join(common, "sdlc-hub", "fixes.json");
  const list = (): SentFix[] => {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as SentFix[];
    } catch {
      return [];
    }
  };
  const write = (fixes: SentFix[]) => {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(fixes, null, 2) + "\n");
    renameSync(`${file}.tmp`, file);
  };
  const same = (a: SentFix, b: Pick<SentFix, "slug" | "team" | "user">) => a.slug === b.slug && a.team === b.team && a.user === b.user;
  return {
    list,
    find: (k: Pick<SentFix, "slug" | "team" | "user">) => list().find((x) => same(x, k)),
    /** The newest fix of a person in a feature replaces the one before it: they share the branch and its request. */
    put: (f: SentFix) => write([f, ...list().filter((x) => !same(x, f))]),
  };
}

/**
 * Looks at the fixes still on their way; for each one the team's main has by now, saves its bugs as retest. A bug that
 * someone moved on meanwhile is left as it is. Answers with the saves it made.
 */
export async function settleFixes(o: { root: string; saver: (user: string) => Saver; at: () => string; user?: string; pull?: () => Promise<unknown> }): Promise<Save[]> {
  const store = fixStore(o.root);
  const saves: Save[] = [];
  for (const f of store.list().filter((x) => x.state === "pending" && (!o.user || x.user === o.user))) {
    const repo = openProject(o.root).project?.config.teams.find((t) => t.id === f.team)?.repo;
    if (!repo || !(await fixMerged(teamCloneDir(o.root, repo), f.sha))) continue;
    await o.pull?.();
    const opened = openProject(o.root);
    const project = opened.project;
    if (!project) continue;
    const state = (slug: string) => detectFeature(project, opened.view, slug);
    let settled = true;
    for (const id of f.bugs) {
      if (!state(f.slug)?.bugs.some((b) => b.id === id && toFix(b.status))) continue;
      const r = await saveBugEdit({ saver: o.saver(f.user), project, state, local: opened.view.specs, user: f.user, slug: f.slug, at: o.at(), id, edit: { status: "retest" } });
      if (r.ok) saves.push(r.save);
      // The bug has a change that waits to merge, or the host went away: the next look tries again.
      else if (r.code === "pending" || r.code === "failed") settled = false;
    }
    if (settled) store.put({ ...f, state: "merged" });
  }
  return saves;
}
