// A small edit of one file on a feature's branch of a team repository, saved from the site in the person's name:
// settling an open item of the team's sad.md. The team repository has no hub-guard; its branch feat/<slug> is where the
// team's stage results go, and the host's own permissions decide who may push. The edit never touches the person's
// working copy: it is made in the hub's own worktree of their clone, on the remote's newest feat/<slug>, and pushed
// without force. If the branch moved meanwhile, the edit is made again on the newer text, once.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

export type TeamEditResult = { ok: true; sha: string; text: string } | { ok: false; error: string };

export interface TeamEdit {
  /** The person's clone of the team repository. */
  clone: string;
  slug: string;
  /** The file, relative to the repository's root. */
  path: string;
  /** The new text from the current one; it throws with a reason the person reads. */
  edit: (text: string) => string;
  message: string;
  identity: { name: string; email: string };
  now?: () => Date;
}

export function editTeamFile(o: TeamEdit): TeamEditResult {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
  const git = (cwd: string, ...args: string[]) => spawnSync("git", ["-c", "core.quotePath=false", ...args], { cwd, env, encoding: "utf8", timeout: 120_000 });
  const name = basename(o.clone);
  const branch = `feat/${o.slug}`;
  const remoteRef = `refs/remotes/origin/${branch}`;
  if (!existsSync(join(o.clone, ".git"))) return { ok: false, error: `There is no clone of ${name} on this machine beside product-specs: your setup script clones it` };
  const common = git(o.clone, "rev-parse", "--git-common-dir").stdout.trim();
  const worktree = join(isAbsolute(common) ? common : resolve(o.clone, common), "sdlc-hub", "team-edit");

  for (let attempt = 0; attempt < 2; attempt++) {
    const fetched = git(o.clone, "fetch", "-q", "origin", `+refs/heads/${branch}:${remoteRef}`);
    if (fetched.status !== 0) return { ok: false, error: `Could not fetch ${branch} of ${name}: ${(fetched.stderr || "").trim().split("\n").at(-1)}` };
    // The hub's own worktree, detached at the remote's branch and clean; the person's clone is left as it is.
    if (!existsSync(join(worktree, ".git"))) {
      git(o.clone, "worktree", "prune");
      rmSync(worktree, { recursive: true, force: true });
      mkdirSync(dirname(worktree), { recursive: true });
      const added = git(o.clone, "worktree", "add", "-q", "--detach", "-f", worktree, remoteRef);
      if (added.status !== 0) return { ok: false, error: `Could not prepare ${name}: ${added.stderr.trim().split("\n").at(-1)}` };
    }
    git(worktree, "checkout", "-q", "-f", "--detach", remoteRef);
    git(worktree, "clean", "-fdq");
    const file = join(worktree, o.path);
    if (!existsSync(file)) return { ok: false, error: `${branch} of ${name} has no ${o.path}` };
    let next: string;
    try {
      next = o.edit(readFileSync(file, "utf8"));
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
    writeFileSync(file, next);
    const at = (o.now?.() ?? new Date()).toISOString();
    const id = { ...env, GIT_AUTHOR_NAME: o.identity.name, GIT_AUTHOR_EMAIL: o.identity.email, GIT_COMMITTER_NAME: o.identity.name, GIT_COMMITTER_EMAIL: o.identity.email, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at };
    git(worktree, "add", "--", o.path);
    const committed = spawnSync("git", ["commit", "-q", "-m", o.message], { cwd: worktree, env: id, encoding: "utf8" });
    if (committed.status !== 0) return { ok: false, error: `Nothing to commit in ${o.path}: ${(committed.stdout + committed.stderr).trim().split("\n").at(-1)}` };
    const sha = git(worktree, "rev-parse", "HEAD").stdout.trim();
    const pushed = git(o.clone, "push", "-q", "origin", `${sha}:refs/heads/${branch}`);
    if (pushed.status === 0) {
      git(o.clone, "fetch", "-q", "origin", `+refs/heads/${branch}:${remoteRef}`);
      return { ok: true, sha, text: `Pushed to ${branch} of ${name}. The team's pipeline publishes it in a minute or two; then it is settled on every site.` };
    }
    // Someone pushed to the branch meanwhile: make the edit again on their newer text, once.
    if (!/non-fast-forward|fetch first|rejected/i.test(pushed.stderr)) return { ok: false, error: `The push to ${branch} of ${name} failed: ${pushed.stderr.trim().split("\n").at(-1)}` };
  }
  return { ok: false, error: `${branch} of ${name} keeps moving: try again in a minute` };
}
