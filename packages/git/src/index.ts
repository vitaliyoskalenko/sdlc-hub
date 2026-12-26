// Read-only access to product-specs and the team clones. Every git call is a fixed argument list, never a
// shell, and none of them changes a repository: ls-files, ls-tree, show, log, blame, rev-parse, rev-list.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { type Commit, type LineChange, contentHash, loadProject, type FileHistory, type FileSource, type Issue, type Project, type ProjectView, type Roles } from "@sdlc-hub/core";

const calls: Record<string, number> = {};
/** How many times each git subcommand ran since the last reset; for tests that keep the number of calls bounded. */
export const gitCalls = (): Record<string, number> => ({ ...calls });
export const resetGitCalls = (): void => {
  for (const k of Object.keys(calls)) delete calls[k];
};

/** Like git(), with the output as bytes: a batch of files that may hold binary ones (design snapshots). */
function gitBytes(cwd: string, args: string[], input?: string): Buffer | undefined {
  const sub = args.find((a) => !a.startsWith("-") && !a.includes("=")) ?? "";
  calls[sub] = (calls[sub] ?? 0) + 1;
  try {
    return execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd, input, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"], maxBuffer: 256 * 1024 * 1024 });
  } catch {
    return undefined;
  }
}

function git(cwd: string, args: string[], input?: string): string | undefined {
  const sub = args.find((a) => !a.startsWith("-") && !a.includes("=")) ?? "";
  calls[sub] = (calls[sub] ?? 0) + 1;
  try {
    return execFileSync("git", ["-c", "core.quotePath=false", ...args], {
      cwd,
      encoding: "utf8",
      input,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
      maxBuffer: 256 * 1024 * 1024,
    });
  } catch {
    return undefined;
  }
}

/** Turns a git author into a roles.yaml user: by e-mail local part, user name or display name. */
type Resolve = (name: string, email: string) => string;

function resolver(roles: Roles | undefined): Resolve {
  return (name, email) => {
    const local = email.replace(/[<>]/g, "").split("@")[0] ?? "";
    const p = roles?.people.find((x) => x.user === local || x.user === name || x.name === name);
    return p?.user ?? name;
  };
}

/**
 * The author of the last commit that touched each path, from one `git log --name-only` over the history of `ref`.
 * The log runs newest first, so the first time a path appears is its last change.
 */
function authorsOf(cwd: string, ref: string, who: Resolve): Map<string, string> {
  const out = git(cwd, ["log", "--name-only", "--no-renames", "--format=%x01%an%x00%ae", ref, "--"]) ?? "";
  const map = new Map<string, string>();
  let current = "";
  for (const line of out.split("\n")) {
    if (line.startsWith("\x01")) {
      const [name, email] = line.slice(1).split("\0");
      current = who(name ?? "", email ?? "");
    } else if (line && !map.has(line)) map.set(line, current);
  }
  return map;
}

const isoUtc = (s: string) => new Date(s).toISOString().replace(/\.\d+Z$/, "Z");

/** The commits of `ref` that changed any of these paths, newest first, from one `git log`. */
function commitsOf(cwd: string, ref: string, paths: string[], who: Resolve): Commit[] {
  if (!paths.length) return [];
  const out = git(cwd, ["log", "--no-merges", "--no-renames", "--name-only", "--full-diff", "--format=%x01%an%x00%ae%x00%cI%x00%s", ref, "--", ...paths]) ?? "";
  return out.split("\x01").filter(Boolean).map((rec) => {
    const [head, ...files] = rec.split("\n");
    const [name, email, at, subject] = head!.split("\0");
    return { at: isoUtc(at!), user: who(name ?? "", email ?? ""), subject: subject ?? "", files: files.filter(Boolean) };
  });
}

/** Every text the files under a folder had on `ref`, oldest first: one `git log` and one `git cat-file --batch`. */
function versionsOf(cwd: string, ref: string, prefix: string, who: Resolve): { path: string; at: string; user: string; text: string }[] {
  const out = git(cwd, ["log", "--no-merges", "--no-renames", "--reverse", "--raw", "--no-abbrev", "--format=%x01%an%x00%ae%x00%cI", ref, "--", prefix]) ?? "";
  const rows = out.split("\x01").filter(Boolean).flatMap((rec) => {
    const [head, ...lines] = rec.split("\n");
    const [name, email, at] = head!.split("\0");
    return lines.flatMap((l) => {
      const m = /^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) [AM]\t(.+)$/.exec(l);
      return m ? [{ blob: m[1]!, path: m[2]!, at: isoUtc(at!), user: who(name ?? "", email ?? "") }] : [];
    });
  });
  if (!rows.length) return [];
  const blobs = [...new Set(rows.map((r) => r.blob))];
  const buf = gitBytes(cwd, ["cat-file", "--batch"], `${blobs.join("\n")}\n`);
  const texts = new Map<string, string>();
  for (let i = 0; buf && i < buf.length; ) {
    const nl = buf.indexOf(10, i);
    const m = nl < 0 ? null : /^([0-9a-f]+) blob (\d+)$/.exec(buf.subarray(i, nl).toString("utf8"));
    if (!m) break;
    texts.set(m[1]!, buf.subarray(nl + 1, nl + 1 + Number(m[2])).toString("utf8"));
    i = nl + 2 + Number(m[2]);
  }
  return rows.flatMap(({ blob, ...r }) => (texts.has(blob) ? [{ ...r, text: texts.get(blob)! }] : []));
}

/** The author of every line of one file at `ref`, from one `git blame --porcelain`. */
function lineAuthorsOf(cwd: string, ref: string, path: string, who: Resolve): string[] {
  const out = git(cwd, ["blame", "--porcelain", ref, "--", path]) ?? "";
  const byCommit = new Map<string, { name: string; email: string }>();
  const lines: string[] = [];
  let sha = "";
  let final = 0;
  for (const line of out.split("\n")) {
    const head = /^([0-9a-f]{40}) \d+ (\d+)/.exec(line);
    if (head) {
      sha = head[1]!;
      final = Number(head[2]);
      if (!byCommit.has(sha)) byCommit.set(sha, { name: "", email: "" });
    } else if (line.startsWith("author ")) byCommit.get(sha)!.name = line.slice(7);
    else if (line.startsWith("author-mail ")) byCommit.get(sha)!.email = line.slice(12);
    else if (line.startsWith("\t")) {
      const a = byCommit.get(sha)!;
      lines[final] = who(a.name, a.email);
    }
  }
  return lines;
}

/**
 * When each file under docs/features landed on the branch, along its first parents (a merged merge request counts at
 * its merge), from one `git log`; the text of a file at a time comes from `git show` only when it is asked for.
 */
export function historyOf(root: string, ref = "HEAD"): FileHistory {
  let landed: Map<string, { sha: string; at: string }[]> | undefined;
  const load = () => {
    if (landed) return landed;
    landed = new Map();
    const out = git(root, ["log", "--first-parent", "--diff-merges=first-parent", "--name-only", "--format=%x00%H %cI", ref, "--", "docs/features"]) ?? "";
    for (const rec of out.split("\0").filter((r) => r.trim())) {
      const [head, ...files] = rec.split("\n").filter(Boolean);
      const [sha, at] = head!.split(" ") as [string, string];
      const iso = new Date(at).toISOString();
      for (const f of files) landed.set(f, [...(landed.get(f) ?? []), { sha, at: iso }]);
    }
    return landed;
  };
  const shown = new Map<string, string | undefined>();
  return {
    changedAt(path) {
      let last: string | undefined;
      for (const [f, list] of load()) if ((f === path || f.startsWith(`${path}/`)) && list[0] && (!last || list[0].at > last)) last = list[0].at;
      return last;
    },
    firstAt: (path) => load().get(path)?.at(-1)?.at,
    readAt(path, at) {
      // The log is newest first: the first landing at or before the time holds the text then.
      const hit = load().get(path)?.find((x) => x.at <= at);
      if (!hit) return undefined;
      const key = `${hit.sha}:${path}`;
      if (!shown.has(key)) shown.set(key, git(root, ["show", key]));
      return shown.get(key);
    },
  };
}

const listUnder = (paths: string[], prefix: string) => (prefix === "" ? paths : paths.filter((p) => p.startsWith(`${prefix}/`)));

/** The checked-out files of a repository, as git sees them (ignored files left out). */
export function workingTreeSource(root: string, who: Resolve = (n) => n): FileSource {
  const base = resolve(root);
  let paths: string[] | undefined;
  let known: Set<string> | undefined;
  const all = () => (paths ??= (git(base, ["ls-files", "-co", "--exclude-standard", "-z"]) ?? "").split("\0").filter(Boolean).sort());
  let authors: Map<string, string> | undefined;
  return {
    read(path) {
      const full = resolve(base, path);
      known ??= new Set(all());
      if (!full.startsWith(base + sep) || !known.has(path)) return undefined;
      try {
        return readFileSync(full, "utf8");
      } catch {
        return undefined;
      }
    },
    bytes(path) {
      const full = resolve(base, path);
      known ??= new Set(all());
      if (!full.startsWith(base + sep) || !known.has(path)) return undefined;
      try {
        return readFileSync(full);
      } catch {
        return undefined;
      }
    },
    list: (prefix) => listUnder(all(), prefix),
    author(path) {
      authors ??= authorsOf(base, "HEAD", who);
      return authors.get(path);
    },
    history: historyOf(base),
    commits: (paths) => commitsOf(base, "HEAD", paths, who),
    versions: (prefix) => versionsOf(base, "HEAD", prefix, who),
  };
}

/** The files of a branch or other ref, without checking it out. `author("<path>#L<n>")` names one line. */
export function refSource(root: string, ref: string, who: Resolve = (n) => n): FileSource {
  let paths: string[] | undefined;
  const all = () => (paths ??= (git(root, ["ls-tree", "-r", "--name-only", "-z", ref]) ?? "").split("\0").filter(Boolean).sort());
  let texts: Map<string, string> | undefined;
  const blobs = new Map<string, Buffer>();
  let authors: Map<string, string> | undefined;
  const lineAuthors = new Map<string, string[]>();
  /** Every file of the ref in one `git cat-file --batch`: hub-state holds small machine records. */
  const load = (): Map<string, string> => {
    if (texts) return texts;
    texts = new Map();
    const names = all();
    if (!names.length) return texts;
    // As bytes: sizes are in bytes, and a binary file decoded as text would shift every file after it.
    const buf = gitBytes(root, ["cat-file", "--batch"], names.map((p) => `${ref}:${p}`).join("\n") + "\n");
    if (buf === undefined) return texts;
    let at = 0;
    for (const name of names) {
      const nl = buf.indexOf(10, at);
      if (nl < 0) break;
      const header = buf.subarray(at, nl).toString("utf8");
      at = nl + 1;
      const m = /^[0-9a-f]+ blob (\d+)$/.exec(header);
      if (!m) continue; // "missing"
      const size = Number(m[1]);
      const blob = buf.subarray(at, at + size);
      blobs.set(name, blob);
      texts.set(name, blob.toString("utf8"));
      at += size + 1;
    }
    return texts;
  };
  return {
    read: (path) => load().get(path),
    bytes: (path) => (load(), blobs.get(path)),
    list: (prefix) => listUnder(all(), prefix),
    author(key) {
      const m = /^(.*)#L(\d+)$/.exec(key);
      if (m) {
        if (!lineAuthors.has(m[1]!)) lineAuthors.set(m[1]!, lineAuthorsOf(root, ref, m[1]!, who));
        return lineAuthors.get(m[1]!)![Number(m[2])];
      }
      authors ??= authorsOf(root, ref, who);
      return authors.get(key);
    },
    commits: (paths) => commitsOf(root, ref, paths, who),
    versions: (prefix) => versionsOf(root, ref, prefix, who),
  };
}

/**
 * The version of a document a sign-off approved: the commit on HEAD where the file had that content hash, the files of
 * a folder that changed since, and any file as it was then. Undefined when no commit has that content.
 */
export function signedVersion(root: string, path: string, hash: string, folder: string): { changed: string[]; bytes(path: string): Buffer | undefined; lines(path: string): LineChange[] } | undefined {
  const commits = (git(root, ["log", "--format=%H", "HEAD", "--", path]) ?? "").split("\n").filter(Boolean);
  const commit = commits.find((c) => {
    const text = git(root, ["show", `${c}:${path}`]);
    return text !== undefined && contentHash(text) === hash;
  });
  if (!commit) return undefined;
  return {
    changed: (git(root, ["diff", "--name-only", "-z", commit, "HEAD", "--", folder]) ?? "").split("\0").filter(Boolean).sort(),
    bytes: (p) => gitBytes(root, ["show", `${commit}:${p}`]),
    lines: (p) => changedLines(git(root, ["diff", "-U0", "--no-color", "--no-ext-diff", commit, "HEAD", "--", p]) ?? ""),
  };
}

/** The changed places of a one-file diff made without context lines. */
function changedLines(diff: string): LineChange[] {
  const out: { was: string[]; now: string[] }[] = [];
  for (const l of diff.split("\n")) {
    if (l.startsWith("@@")) out.push({ was: [], now: [] });
    else if (out.length && l.startsWith("-")) out.at(-1)!.was.push(l.slice(1));
    else if (out.length && l.startsWith("+")) out.at(-1)!.now.push(l.slice(1));
  }
  return out.map((h) => ({ was: h.was.join("\n").trim(), now: h.now.join("\n").trim() })).filter((h) => h.was || h.now);
}

function hubStateRef(root: string): string | undefined {
  for (const ref of ["refs/remotes/origin/hub-state", "refs/heads/hub-state"])
    if (git(root, ["rev-parse", "--verify", "--quiet", ref]) !== undefined) return ref;
  return undefined;
}

/** The git identity configured for a repository, to find the person in roles.yaml. */
export function gitIdentity(root: string): { name: string; email: string } {
  return { name: (git(root, ["config", "user.name"]) ?? "").trim(), email: (git(root, ["config", "user.email"]) ?? "").trim() };
}

/** The person `hub setup` recorded for this checkout (git config hub.user), if any. */
export function hubUser(root: string): string | undefined {
  return git(root, ["config", "--get", "hub.user"])?.trim() || undefined;
}

/** Who this checkout belongs to: the person hub setup recorded, else the one whose git identity matches. */
export function personOf(root: string, roles: Roles | undefined): string | undefined {
  const recorded = hubUser(root);
  if (recorded && roles?.people.some((p) => p.user === recorded)) return recorded;
  return userFor(roles, gitIdentity(root));
}

/** The roles.yaml user for a git identity, or undefined. */
export function userFor(roles: Roles | undefined, id: { name: string; email: string }): string | undefined {
  const local = id.email.split("@")[0] ?? "";
  return roles?.people.find((p) => p.user === local || p.user === id.name || p.name === id.name)?.user;
}

/** The top of the git working tree that contains `dir`. */
export function topLevel(dir: string): string | undefined {
  return git(dir, ["rev-parse", "--show-toplevel"])?.trim() || undefined;
}

export interface OpenProject {
  root: string;
  view: ProjectView;
  /** Present when .hub/ loads without errors. */
  project?: Project;
  issues: Issue[];
}

export interface OpenOptions {
  /** The current time; the clock by default. */
  now?: string;
}

/**
 * Opens product-specs at `root`: main from the working tree, hub-state from origin/hub-state or the local branch,
 * and each team repository from a clone beside product-specs, named like the repository (shop/web-admin → ../web-admin).
 */
export function openProject(root: string, opts: OpenOptions = {}): OpenProject {
  const plain = workingTreeSource(root);
  const loaded = loadProject(plain);
  const who = resolver(loaded.value?.roles);
  const specs = workingTreeSource(root, who);
  const ref = hubStateRef(root);
  const clones = new Map<string, FileSource | null>();
  const cloneDir = (team: string) => {
    const repo = loaded.value?.config.teams.find((t) => t.id === team)?.repo;
    const dir = repo ? join(dirname(resolve(root)), basename(repo)) : undefined;
    return dir && existsSync(join(dir, ".git")) ? dir : undefined;
  };
  const view: ProjectView = {
    specs,
    hubState: ref ? refSource(root, ref, who) : null,
    teamClone(team) {
      if (!clones.has(team)) {
        const repo = loaded.value?.config.teams.find((t) => t.id === team)?.repo;
        const dir = repo ? join(dirname(resolve(root)), basename(repo)) : undefined;
        clones.set(team, dir && existsSync(join(dir, ".git")) ? workingTreeSource(dir, who) : null);
      }
      return clones.get(team) ?? null;
    },
    teamCloneAhead(team, slug) {
      // The clone is on feat/<slug> and has commits of it no remote has.
      const dir = cloneDir(team);
      if (!dir || git(dir, ["rev-parse", "--abbrev-ref", "HEAD"])?.trim() !== `feat/${slug}`) return false;
      return Number(git(dir, ["rev-list", "--count", "HEAD", "--not", "--remotes"])?.trim() || "0") > 0;
    },
    teamClonePushed(team, slug) {
      const dir = cloneDir(team);
      if (!dir || git(dir, ["rev-parse", "--abbrev-ref", "HEAD"])?.trim() !== `feat/${slug}`) return false;
      return git(dir, ["rev-parse", "--verify", "-q", `refs/remotes/origin/feat/${slug}`]) !== undefined && Number(git(dir, ["rev-list", "--count", "HEAD", "--not", "--remotes"])?.trim() || "0") === 0;
    },
    signedVersion: (path, hash, folder) => signedVersion(root, path, hash, folder),
    savedText: (path) => git(root, ["show", `refs/remotes/origin/main:${path}`]),
    now: opts.now ?? new Date().toISOString(),
  };
  return { root, view, ...(loaded.value ? { project: loaded.value } : {}), issues: loaded.issues };
}
