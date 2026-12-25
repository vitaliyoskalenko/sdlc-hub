// Pushing a feature's branch of a team repository from the person's own clone, when they ask for it: the result of a
// stage reaches the others only once the team's pipeline publishes it. Only feat/<slug>, never with force, and only
// what the person clicked or confirmed: the clone is their working copy.

import { execFile, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

/** The person's clone of a team repository: beside product-specs, named like the repository. */
export const teamCloneDir = (root: string, repo: string): string => join(dirname(resolve(root)), basename(repo));

const git = (dir: string, ...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });

/** Commits of feat/<slug> in the clone that no remote has; undefined when there is no such branch. */
export function unpushedCommits(dir: string, slug: string): number | undefined {
  if (!existsSync(join(dir, ".git"))) return undefined;
  const ref = `refs/heads/feat/${slug}`;
  if (git(dir, "rev-parse", "--verify", "-q", ref).status !== 0) return undefined;
  return Number(git(dir, "rev-list", "--count", ref, "--not", "--remotes").stdout.trim() || "0");
}

export type PushResult = { ok: true; text: string; commits: number } | { ok: false; error: string };

/** Pushes feat/<slug> of the clone to origin and sets it as the branch's upstream. */
export function pushFeatureBranch(dir: string, slug: string): Promise<PushResult> {
  const name = basename(dir);
  const branch = `feat/${slug}`;
  const ahead = unpushedCommits(dir, slug);
  if (ahead === undefined) return Promise.resolve({ ok: false, error: existsSync(join(dir, ".git")) ? `Your clone of ${name} has no branch ${branch}: the stage commits on it` : `There is no clone of ${name} beside product-specs` });
  if (ahead === 0) return Promise.resolve({ ok: false, error: `Nothing to push: the remote of ${name} has every commit of ${branch} already` });
  return new Promise((done) =>
    execFile("git", ["push", "-u", "origin", `refs/heads/${branch}:refs/heads/${branch}`], { cwd: dir, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 120_000 }, (e, _out, err) =>
      done(
        e && /non-fast-forward|fetch first|\[rejected\]/i.test(err)
          ? { ok: false, error: `${branch} of ${name} has newer commits from someone else, so yours were not pushed. Bring them in first: hub_update_branch in the assistant does it, or git pull in your clone. Then push again.` }
          : e
          ? { ok: false, error: `The push of ${branch} failed: ${(err || e.message).trim().split("\n").at(-1)}` }
          : { ok: true, commits: ahead, text: `Pushed ${ahead} commit${ahead === 1 ? "" : "s"} of ${branch} to ${name}. The team's pipeline publishes it in a minute or two; then everyone sees the step as it is, and its gate can be signed.` },
      ),
    ),
  );
}
