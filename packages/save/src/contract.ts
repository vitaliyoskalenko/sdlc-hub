// The contract merge request: the contract team's design, data model and contract, as pushed on feat/<slug> of its
// repository, copied into the feature's folder of product-specs, where the other teams and hub-fanout read them
// ("The contract team" in the specification). It completes the api step; the other teams' leads then sign it off.
// The files come from the remote's branch, never from the person's working copy: what everyone can read.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import type { Change, FileSource } from "@sdlc-hub/core";
import { Unchanged } from "./index.ts";
import { checkedSave, feature, isOutcome, type FeatureSaveInput, type SaveOutcome } from "./signoff.ts";
import { unpushedCommits } from "./push.ts";

/** The files of a feature folder the contract merge request carries, relative to the folder. */
export const CONTRACT_FILES = (rel: string): boolean => rel === "sad.md" || rel === "data-model.md" || rel.startsWith("contracts/");

export async function saveContract(i: FeatureSaveInput & { clone: string }): Promise<SaveOutcome> {
  const f = feature(i);
  if (isOutcome(f)) return f;
  const slug = f.slug;
  const team = f.state.contractTeam;
  if (!team) return { ok: false, code: "not-waiting", error: `No team of ${slug} publishes a contract` };
  const name = basename(i.clone);
  if (!existsSync(join(i.clone, ".git"))) return { ok: false, code: "failed", error: `There is no clone of ${name} on this machine beside product-specs: your setup script clones it` };
  const git = (...args: string[]) => spawnSync("git", ["-c", "core.quotePath=false", ...args], { cwd: i.clone, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, maxBuffer: 64 * 1024 * 1024 });
  const branch = `feat/${slug}`;
  const ref = `refs/remotes/origin/${branch}`;
  const fetched = git("fetch", "-q", "origin", `+refs/heads/${branch}:${ref}`);
  if (fetched.status !== 0) return { ok: false, code: "not-waiting", error: `${name} has no ${branch} on its remote yet: run the stage and push it first` };
  // The others review what the merge request carries: the clone's work that no remote has is not part of it.
  if ((unpushedCommits(i.clone, slug) ?? 0) > 0) return { ok: false, code: "not-waiting", error: `Your clone of ${name} has commits of ${branch} that are not pushed: push them first, so the contract is what everyone can read` };
  const sha = git("rev-parse", ref).stdout.trim();
  const dir = `docs/features/${slug}`;
  const paths = git("ls-tree", "-r", "--name-only", ref, "--", `${dir}/`).stdout.split("\n").filter((p) => p && CONTRACT_FILES(p.slice(dir.length + 1)));
  if (!paths.some((p) => p.startsWith(`${dir}/contracts/`))) return { ok: false, code: "not-waiting", error: `${branch} of ${name} has no contracts/ yet: run the api stage first` };
  const files = new Map(paths.map((p) => [p, git("show", `${ref}:${p}`).stdout]));
  if (i.saver.refresh().some((x) => x.state === "pending" && x.user === i.user && x.meta?.["kind"] === "contract" && x.meta?.["slug"] === slug))
    return { ok: false, code: "pending", error: `Your contract merge request for ${slug} is still waiting to merge` };

  return checkedSave(i.saver, i.user, {
    label: `contract-${slug}`,
    title: `Contract of ${slug} from ${team} (${sha.slice(0, 7)})`,
    meta: { kind: "contract", slug, team, sha },
    build: (main) => {
      const changes: Change[] = [];
      for (const [path, next] of files) {
        const base = main.read(path);
        if (base !== next) changes.push({ path, ...(base !== undefined ? { base } : {}), next });
      }
      // A contract file the team removed goes from product-specs too.
      for (const path of main.list(`${dir}/contracts`)) if (!files.has(path)) changes.push({ path, base: main.read(path)! });
      if (!changes.length) throw new Unchanged(`product-specs has this contract of ${slug} already`);
      return changes;
    },
    fallback: i.project,
  });
}

/**
 * How the contract on feat/<slug> of the team's remote differs from what product-specs has: the files to publish again,
 * and the clone's commits no remote has yet. For the contract team's developers, after the contract merge request.
 */
export function contractDrift(clone: string, slug: string, specs: FileSource): { files: string[]; ahead: number } | { error: string } {
  if (!existsSync(join(clone, ".git"))) return { error: `There is no clone of ${basename(clone)} on this machine` };
  const git = (...args: string[]) => spawnSync("git", ["-c", "core.quotePath=false", ...args], { cwd: clone, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
  const branch = `feat/${slug}`;
  const ref = `refs/remotes/origin/${branch}`;
  if (git("fetch", "-q", "origin", `+refs/heads/${branch}:${ref}`).status !== 0) return { files: [], ahead: 0 };
  const dir = `docs/features/${slug}`;
  const paths = git("ls-tree", "-r", "--name-only", ref, "--", `${dir}/`).stdout.split("\n").filter((p) => p && CONTRACT_FILES(p.slice(dir.length + 1)));
  const files = paths.filter((p) => specs.read(p) !== git("show", `${ref}:${p}`).stdout);
  // A contract file product-specs has that the team removed.
  for (const p of specs.list(`${dir}/contracts`)) if (!paths.includes(p)) files.push(p);
  return { files: files.map((p) => p.slice(dir.length + 1)), ahead: unpushedCommits(clone, slug) ?? 0 };
}
