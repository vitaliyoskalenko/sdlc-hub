// Brings the person's checkout to main of the remote, as far as git allows without losing anything of theirs. The
// site reads the working tree, so a change that merged on the host shows only once the checkout has it. hub sync does
// this; the local server does it when one of the person's saves merges, every few minutes, and when a page opens.

import { execFile, spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

export type CatchUp =
  | { result: "current" }
  /** kept: changes of the person's own stayed in the checkout. */
  | { result: "moved"; kept: boolean }
  | { result: "other-branch"; branch: string }
  /** The newer main changes files the person changed too; nothing moved. */
  | { result: "own-changes" }
  | { result: "failed"; detail: string };

const git = (root: string, args: string[]) => spawnSync("git", ["-c", "core.quotePath=false", ...args], { cwd: root, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });

/**
 * A stage's files, saved through a merge request, stay in the checkout until main has them. Each file whose content
 * main now has goes back to the last commit, so main can move on; any other change of the person's own stays.
 */
function dropMerged(root: string, mainRef: string) {
  const parts = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]).stdout.split("\0").filter(Boolean);
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i]!.slice(0, 2);
    const path = parts[i]!.slice(3);
    if (/R|C/.test(code)) {
      i++;
      continue;
    }
    const local = existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : undefined;
    const merged = git(root, ["show", `${mainRef}:${path}`]);
    const onMain = merged.status === 0 ? merged.stdout : undefined;
    if (local !== onMain) continue;
    if (code === "??") rmSync(join(root, path));
    else git(root, ["checkout", "-q", "HEAD", "--", path]);
  }
}

/** Fast-forwards the checkout's main to the remote's, as last fetched. Fetches nothing. */
export function catchUpMain(root: string, remote = "origin", target = "main"): CatchUp {
  const mainRef = `refs/remotes/${remote}/${target}`;
  const branch = git(root, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout.trim();
  if (branch !== target) return { result: "other-branch", branch };
  if (git(root, ["merge-base", "--is-ancestor", mainRef, "HEAD"]).status === 0) return { result: "current" };
  dropMerged(root, mainRef);
  const dirty = git(root, ["status", "--porcelain"]).stdout.trim() !== "";
  // Git moves main on over changes of the person's own only when the newer main leaves those files alone.
  const ff = git(root, ["merge", "-q", "--ff-only", mainRef]);
  if (ff.status === 0) return { result: "moved", kept: dirty };
  const out = `${ff.stdout}${ff.stderr}`.trim();
  if (/would be overwritten/.test(out)) return { result: "own-changes" };
  return { result: "failed", detail: out.split("\n").at(-1) ?? "" };
}

/** Fetches main and hub-state without blocking the server, then catches the checkout up. */
export function pullMain(root: string, remote = "origin", target = "main"): Promise<CatchUp | { result: "offline"; detail: string }> {
  const refs = [`+refs/heads/${target}:refs/remotes/${remote}/${target}`, `+refs/heads/hub-state:refs/remotes/${remote}/hub-state`];
  const fetched = () =>
    new Promise<string | undefined>((done) =>
      execFile("git", ["fetch", "-q", remote, ...refs], { cwd: root, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, timeout: 60_000 }, (e, _out, err) => done(e ? (err || e.message).trim() : undefined)),
    );
  return fetched()
    // hub sync, or the assistant, fetched at the same moment: the host is there, so once more.
    .then((e) => (e && /cannot lock ref|unable to update local ref/.test(e) ? fetched() : e))
    .then((e) => (e ? { result: "offline" as const, detail: e.split("\n").at(-1) ?? "" } : catchUpMain(root, remote, target)));
}

/** What a person reads when the checkout could not follow main; what names the thing they are reading. */
export function staleText(r: Awaited<ReturnType<typeof pullMain>>, what = "This page"): string | undefined {
  const old = `${what} may be old: `;
  if (r.result === "offline") return `${old}the git host did not answer. Check your network, then your git sign-in.`;
  if (r.result === "own-changes") return `${old}you changed files that have a newer version. Save or undo your changes, then run hub sync.`;
  if (r.result === "other-branch") return `${old}your checkout is on ${r.branch}, not on main.`;
  if (r.result === "failed") return `${old}your checkout could not take the newer main. Run hub sync to see why.`;
  return undefined;
}

/**
 * One pull at a time, and none sooner than gapMs after the last one: a page opened twice, or the timer and a page at
 * once, fetch once. A fresh pull always fetches: something was just published from here, and a fetch that already runs
 * may have started before it.
 */
export function puller(root: string, gapMs = 10_000, now: () => number = Date.now) {
  let running: ReturnType<typeof pullMain> | undefined;
  let last: { at: number; r: Awaited<ReturnType<typeof pullMain>> } | undefined;
  return {
    /** Why the page may show an older main, after the last try; undefined when it is up to date. */
    stale: () => (last ? staleText(last.r) : undefined),
    pull(o: { fresh?: boolean } = {}): ReturnType<typeof pullMain> {
      if (running) return o.fresh ? running.then(() => this.pull(o)) : running;
      if (!o.fresh && last && now() - last.at < gapMs) return Promise.resolve(last.r);
      running = pullMain(root).then((r) => {
        last = { at: now(), r };
        running = undefined;
        return r;
      });
      return running;
    },
  };
}
