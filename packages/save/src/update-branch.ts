// Bringing a person's feat/<slug> of a team repository up to date before a stage: what their teammates pushed to the
// branch, then main, where hub-fanout puts the shared files. It works in the person's own clone, because the stage runs
// there: it moves the clone to that branch, or starts it, only with nothing uncommitted, and never pushes. Two conflicts have one right answer and
// are settled here: a shared file (main has the newer copy of product-specs) and tasks/tracker.md (a row per task). Any
// other conflict is the person's: the merge is undone and the files are named.

import { spawnSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { mergeTracker } from "@sdlc-hub/core";

export type UpdateResult = { ok: true; text: string; merged: string[]; settled: string[] } | { ok: false; error: string; conflicts?: string[] };

export function updateFeatureBranch(dir: string, slug: string): UpdateResult {
  const name = basename(dir);
  const branch = `feat/${slug}`;
  const git = (...args: string[]) => spawnSync("git", ["-c", "core.quotePath=false", ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" }, timeout: 120_000, maxBuffer: 64 * 1024 * 1024 });
  const last = (s: string) => s.trim().split("\n").at(-1) ?? "";
  const has = (ref: string) => git("rev-parse", "--verify", "-q", ref).status === 0;

  if (!existsSync(join(dir, ".git"))) return { ok: false, error: `There is no clone of ${name} beside product-specs` };
  const on = git("symbolic-ref", "--short", "-q", "HEAD").stdout.trim();
  if (!on) return { ok: false, error: `Your clone of ${name} is on no branch: go back to one first (git switch main)` };
  if (has("MERGE_HEAD")) return { ok: false, error: `Your clone of ${name} is in the middle of a merge: finish it or undo it (git merge --abort) first` };
  if (git("status", "--porcelain", "--untracked-files=no").stdout.trim()) return { ok: false, error: `Your clone of ${name} has uncommitted changes${on === branch ? "" : ` on ${on}`}: commit them first, then call this again` };
  const fetched = git("fetch", "-q", "origin");
  if (fetched.status !== 0) return { ok: false, error: `Could not fetch ${name}: ${last(fetched.stderr)}` };

  const main = git("symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD").stdout.trim() || "origin/main";
  if (!has(`refs/remotes/${main}`)) return { ok: false, error: `The remote of ${name} has no ${main.replace(/^origin\//, "")}` };
  // With nothing uncommitted, moving to the feature's branch loses nothing; a new feature has none yet.
  let moved = "";
  if (on !== branch) {
    const known = has(`refs/heads/${branch}`) || has(`refs/remotes/origin/${branch}`);
    const s = known ? git("switch", "-q", branch) : git("switch", "-q", "--no-track", "-c", branch, main);
    if (s.status !== 0) return { ok: false, error: `Could not move ${name} from ${on} to ${branch}: ${last(s.stderr)}` };
    moved = known ? `Moved your clone of ${name} from ${on} to ${branch}. ` : `Started ${branch} in your clone of ${name} from main (it was on ${on}). `;
  }
  const feature = `docs/features/${slug}`;
  // Each feature's note lists its shared files, one "- `path`" a line, as main has them. Every feature's, not only this
  // one's: a fan-out brings them all, and another feature's copy conflicts on this branch too.
  const notes = git("ls-tree", "-r", "--name-only", main, "--", "docs/features").stdout.split("\n").filter((p) => /^docs\/features\/[^/]+\/_handoff\.md$/.test(p));
  const shared = new Set(notes.flatMap((note) => [note, ...[...git("show", `${main}:${note}`).stdout.matchAll(/^- `([^`]+)`$/gm)].map((m) => note.replace("_handoff.md", m[1]!))]));
  const stage = (n: 1 | 2 | 3, path: string) => {
    const r = git("show", `:${n}:${path}`);
    return r.status === 0 ? r.stdout : undefined;
  };
  /** Settles one conflicting file; false when it is the person's to decide. */
  const settle = (path: string): boolean => {
    if (shared.has(path) && git("cat-file", "-e", `${main}:${path}`).status === 0) return git("checkout", main, "--", path).status === 0;
    if (path !== `${feature}/tasks/tracker.md`) return false;
    const [base, ours, theirs] = [stage(1, path), stage(2, path), stage(3, path)];
    const next = base !== undefined && ours !== undefined && theirs !== undefined ? mergeTracker(base, ours, theirs) : undefined;
    if (next === undefined) return false;
    writeFileSync(join(dir, path), next);
    return git("add", "--", path).status === 0;
  };

  const merged: string[] = [];
  const settled: string[] = [];
  for (const ref of [`origin/${branch}`, main]) {
    if (!has(`refs/remotes/${ref}`) || git("merge-base", "--is-ancestor", ref, "HEAD").status === 0) continue;
    const m = git("merge", "--no-edit", ref);
    if (m.status !== 0) {
      const conflicts = git("diff", "--name-only", "--diff-filter=U").stdout.split("\n").filter(Boolean);
      const left = conflicts.filter((p) => !settle(p));
      const commit = conflicts.length && !left.length ? git("commit", "-q", "--no-edit") : undefined;
      if (commit?.status !== 0) {
        if (has("MERGE_HEAD")) git("merge", "--abort");
        const kept = merged.length ? ` ${merged.join(" and ")} is merged already.` : "";
        if (!left.length) return { ok: false, error: `Could not merge ${ref} into ${branch} of ${name}: ${last(commit ? commit.stderr : m.stderr || m.stdout)}.${kept}` };
        return { ok: false, conflicts: left, error: `${ref} and your ${branch} of ${name} changed the same lines in ${left.join(", ")}. The merge was undone, so nothing is half done.${kept} The person decides which lines stay: merge ${ref} by hand (git merge ${ref}), then go on.` };
      }
      settled.push(...conflicts);
    }
    merged.push(ref);
  }
  const about = settled.length ? ` Settled on the way: ${[...new Set(settled)].map((p) => (shared.has(p) ? `${p} (main's copy, the newer one from product-specs)` : `${p} (both sides' rows)`)).join(", ")}.` : "";
  return { ok: true, merged, settled: [...new Set(settled)], text: moved + (merged.length ? `Merged ${merged.join(" and ")} into ${branch} of ${name}.${about} It is only in your clone until you push.` : `${branch} of ${name} has everything from its remote and from main already.`) };
}
