// Sending the fix of a bug from the site: the developer's changes on feat/<slug> of their own clone are committed,
// pushed, and proposed to the team's main as a merge request, when they click it. Only the files they chose, never with
// force. The merge request merges by the team's own rules: its pipeline, and its approvals where it has them.

import { execFile, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";

export interface FixState {
  repo: string;
  /** Changed files of the clone that are not committed; a new one git does not know yet. */
  files: { path: string; isNew: boolean }[];
  /** Subjects of the commits the team's main does not have, newest first. */
  commits: string[];
  /** Why nothing can be sent from this clone now. */
  why?: string;
}

export interface FixInput {
  clone: string;
  slug: string;
  /** One line: the commit's message and the merge request's title. */
  message: string;
  files: string[];
  /** Merge by itself when the tests pass; otherwise a person merges it. */
  merge: boolean;
  identity: { name: string; email: string };
  pushOptions?: (title: string, target: string, merge: boolean) => string[];
  /** Opens the request after the push, where push options cannot (GitHub). */
  propose?: (p: { branch: string; title: string; target: string; merge: boolean }) => Promise<{ iid: number; url: string }>;
}

export type FixResult = { ok: true; sha: string; mr?: { iid: number; url: string } } | { ok: false; error: string };

const TARGET = "main";
const MAIN = `refs/remotes/origin/${TARGET}`;
/** Files the operating system leaves in folders: never part of a fix. */
const JUNK = /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/;

const env = { ...process.env, GIT_TERMINAL_PROMPT: "0" };
const git = (dir: string, ...args: string[]) => spawnSync("git", ["-c", "core.quotePath=false", ...args], { cwd: dir, encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
/** For what may take long (the network, a commit hook): the site goes on answering. */
const gitAsync = (dir: string, args: string[], extra: NodeJS.ProcessEnv = {}) =>
  new Promise<{ ok: boolean; err: string }>((done) =>
    execFile("git", args, { cwd: dir, env: { ...env, ...extra }, timeout: 180_000, maxBuffer: 64 * 1024 * 1024 }, (e, out, err) => done({ ok: !e, err: e ? (err || out || e.message).trim() : err })),
  );
const lastLine = (s: string) => s.split("\n").filter(Boolean).at(-1) ?? "";

/** Opens the merge request on GitLab, or updates the open one of the branch. The feature's branch stays after it. */
export function gitlabFixOptions(title: string, target: string, merge: boolean): string[] {
  return ["merge_request.create", `merge_request.target=${target}`, ...(merge ? ["merge_request.merge_when_pipeline_succeeds"] : []), `merge_request.title=${title}`].flatMap((o) => ["-o", o]);
}

/** Whether main has everything of a commit: as an ancestor, or squashed, when merging it would change nothing. */
function inMain(dir: string, sha: string): boolean {
  if (git(dir, "merge-base", "--is-ancestor", sha, MAIN).status === 0) return true;
  const merged = git(dir, "merge-tree", "--write-tree", MAIN, sha);
  return merged.status === 0 && merged.stdout.split("\n")[0] === git(dir, "rev-parse", `${MAIN}^{tree}`).stdout.trim();
}

function changed(dir: string): FixState["files"] {
  const out = git(dir, "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all").stdout;
  return out
    .split("\0")
    .filter(Boolean)
    .map((l) => ({ path: l.slice(3), isNew: l.startsWith("??") }))
    .filter((f) => !JUNK.test(f.path));
}

/** What there is to send; it looks at the remote first, and offline goes by what this clone last saw. */
export async function fixState(clone: string, slug: string): Promise<FixState> {
  const repo = basename(clone);
  const none = (why: string): FixState => ({ repo, files: [], commits: [], why });
  if (!existsSync(join(clone, ".git"))) return none(`There is no copy of ${repo} on this computer beside product-specs. Your setup script clones it.`);
  const branch = `feat/${slug}`;
  const on = git(clone, "branch", "--show-current").stdout.trim();
  if (on !== branch) return none(`Your copy of ${repo} is on ${on || "no branch"}. Switch it to ${branch} first.`);
  await gitAsync(clone, ["fetch", "-q", "origin", `+refs/heads/${TARGET}:${MAIN}`]);
  const commits = inMain(clone, "HEAD") ? [] : git(clone, "log", "--no-merges", "--format=%s", `${MAIN}..HEAD`).stdout.split("\n").filter(Boolean);
  return { repo, files: changed(clone), commits };
}

export async function sendFix(i: FixInput): Promise<FixResult> {
  const fail = (error: string): FixResult => ({ ok: false, error });
  const message = i.message.trim();
  if (!message || /[\r\n]/.test(message) || message.length > 200) return fail("Say in one line what you fixed");
  const now = await fixState(i.clone, i.slug);
  if (now.why) return fail(now.why);
  const { repo } = now;
  const stray = i.files.find((f) => !now.files.some((x) => x.path === f));
  if (stray) return fail(`${stray} is not a changed file of ${repo}. Open the dialog again to see the newest list.`);
  if (!i.files.length && !now.commits.length) return fail(now.files.length ? "Choose at least one file" : `Nothing to send yet: change the code in ${repo} first`);

  // Before anything is committed: what would refuse the push or the merge.
  const branch = `feat/${i.slug}`;
  const remote = `refs/remotes/origin/${branch}`;
  // No such branch on the remote, after a merge that deleted it: the push makes it again.
  const listed = await gitAsync(i.clone, ["ls-remote", "--exit-code", "--heads", "origin", TARGET]);
  if (!listed.ok) return fail(`The git host did not answer, so nothing was sent: ${lastLine(listed.err)}`);
  const there = (await gitAsync(i.clone, ["fetch", "-q", "origin", `+refs/heads/${branch}:${remote}`])).ok;
  if (there && git(i.clone, "merge-base", "--is-ancestor", remote, "HEAD").status !== 0)
    return fail(`${branch} of ${repo} has newer commits from someone else. Bring them in first: git pull in your copy, or ask your assistant to update the branch.`);
  if (git(i.clone, "merge-tree", "--write-tree", MAIN, "HEAD").status === 1) return fail(`${branch} conflicts with ${TARGET} of ${repo}. Merge ${TARGET} into your branch and settle the conflict first.`);

  const id = { GIT_AUTHOR_NAME: i.identity.name, GIT_AUTHOR_EMAIL: i.identity.email, GIT_COMMITTER_NAME: i.identity.name, GIT_COMMITTER_EMAIL: i.identity.email };
  if (i.files.length) {
    git(i.clone, "add", "-A", "--", ...i.files.map((f) => `:(literal)${f}`));
    // Only these files, whatever else the person has staged.
    const done = await gitAsync(i.clone, ["commit", "-q", "-m", message, "--only", "--", ...i.files.map((f) => `:(literal)${f}`)], id);
    if (!done.ok) return fail(`The commit in ${repo} failed: ${lastLine(done.err)}`);
  } else if (!i.propose && there && git(i.clone, "rev-parse", remote).stdout === git(i.clone, "rev-parse", "HEAD").stdout) {
    // GitLab opens a merge request only with a push that brings something, and all of the fix is pushed.
    const done = await gitAsync(i.clone, ["commit", "-q", "--allow-empty", "--only", "-m", message], id);
    if (!done.ok) return fail(`The commit in ${repo} failed: ${lastLine(done.err)}`);
  }
  const sha = git(i.clone, "rev-parse", "HEAD").stdout.trim();
  const pushed = await gitAsync(i.clone, ["push", "-u", ...(i.pushOptions ?? gitlabFixOptions)(message, TARGET, i.merge), "origin", `refs/heads/${branch}:refs/heads/${branch}`]);
  if (!pushed.ok) return fail(`The fix is committed in your copy, but the push failed: ${lastLine(pushed.err)}`);
  if (i.propose)
    try {
      return { ok: true, sha, mr: await i.propose({ branch, title: message, target: TARGET, merge: i.merge }) };
    } catch (e) {
      return fail(`The fix is pushed, but no pull request opened: ${(e as Error).message}`);
    }
  const link = /(https?:\/\/\S+\/-\/merge_requests\/(\d+))/.exec(pushed.err);
  return { ok: true, sha, ...(link ? { mr: { iid: Number(link[2]), url: link[1]! } } : {}) };
}

/** The short name of the commit feat/<slug> has on the remote, as this clone last saw it. */
export function pushedHead(clone: string, slug: string): string | undefined {
  if (!existsSync(join(clone, ".git"))) return undefined;
  return git(clone, "rev-parse", "--verify", "-q", `refs/remotes/origin/feat/${slug}`).stdout.trim().slice(0, 7) || undefined;
}

/** Whether the team's main has the fix now; false while the host does not answer. */
export async function fixMerged(clone: string, sha: string): Promise<boolean> {
  if (!existsSync(join(clone, ".git"))) return false;
  await gitAsync(clone, ["fetch", "-q", "origin", `+refs/heads/${TARGET}:${MAIN}`]);
  return inMain(clone, sha);
}
