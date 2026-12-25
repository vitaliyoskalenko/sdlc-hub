// hub fanout: brings the shared files of each feature to the repositories of its teams, as a merge request on the branch
// hub/fanout that the team lead merges. Two ways, one set of files (fanoutFiles in core):
// - GitLab: the hub-fanout job on main of product-specs pushes to each team repository with that team's token
//   (HUB_FANOUT_TOKEN_<TEAM>), and push options open the merge request.
// - GitHub: a workflow in each team repository reads product-specs with its deploy key, runs `hub fanout --into .`,
//   and opens the pull request with its own token.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { FANOUT_BRANCH, fanoutFiles, isBinaryPath, fanoutTokenVariable, limitFiles, loadLimits, loadProject, PROJECT_LIMITS, teamLimitsPath, type FileSource, type Limits, type Project } from "@sdlc-hub/core";
import { tokenEnv, type Line } from "@sdlc-hub/save";

const TITLE = "Shared files from product-specs (hub-fanout)";
export { fanoutTokenVariable };

/** The restrictions for the assistants in a team's repository: the project's and the team's own. None when nobody set any. */
export function teamLimits(specs: FileSource, project: Project, team: string): { limits: Limits; codex: boolean } | undefined {
  if (specs.read(PROJECT_LIMITS) === undefined && specs.read(teamLimitsPath(team)) === undefined) return undefined;
  const l = loadLimits(specs, [team]);
  // A file that does not load changes nothing: an empty list would lift every rule.
  if (l.issues.some((i) => i.level === "error")) return undefined;
  return { limits: { ...l.project, rules: [...l.project.rules, ...(l.teams[team] ?? [])] }, codex: project.config.assistants.includes("codex") };
}

/** Writes the files into a checkout and commits them on hub/fanout; false when the checkout already has them. */
export function writeFanout(dir: string, files: Record<string, string>, env: NodeJS.ProcessEnv, restrict?: ReturnType<typeof teamLimits>): boolean {
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git("checkout", "-q", "-B", FANOUT_BRANCH);
  const bytes = (p: string) => (isBinaryPath(p) ? Buffer.from(files[p]!, "base64") : Buffer.from(files[p]!));
  const has = (p: string) => existsSync(join(dir, p)) && readFileSync(join(dir, p)).equals(bytes(p));
  // The note says which commit the copies come from: it is written again only when one of them changed, else every
  // feature's note would change with each fan-out, and conflict on the branches that have it.
  const sameList = (p: string) => existsSync(join(dir, p)) && readFileSync(join(dir, p), "utf8").replace(/ at [0-9a-f]+, /, " ") === files[p]!.replace(/ at [0-9a-f]+, /, " ");
  const stays = (p: string) => p.endsWith("/_handoff.md") && sameList(p) && Object.keys(files).every((q) => q === p || !q.startsWith(p.slice(0, -"_handoff.md".length)) || has(q));
  for (const [p, text] of Object.entries(files)) {
    if (stays(p)) continue;
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    // A design snapshot comes as base64: written as its bytes.
    writeFileSync(join(dir, p), isBinaryPath(p) ? Buffer.from(text, "base64") : text);
  }
  // Only the copies: the team's own files in the same folders are not touched.
  if (Object.keys(files).length) git("add", "--", ...Object.keys(files));
  // The assistants' restrictions go into files the team also owns, so only the hub's rules in them change.
  if (restrict) {
    const { files: rules } = limitFiles((p) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p), "utf8") : undefined), restrict.limits, { codex: restrict.codex });
    for (const [p, text] of Object.entries(rules)) {
      if (text === null) git("rm", "-q", "--ignore-unmatch", "--", p);
      else {
        mkdirSync(dirname(join(dir, p)), { recursive: true });
        writeFileSync(join(dir, p), text);
        // A team may ignore .claude/: these are for everyone.
        git("add", "--force", "--", p);
      }
    }
  }
  if (spawnSync("git", ["diff", "--cached", "--quiet"], { cwd: dir, env }).status === 0) return false;
  git("commit", "-q", "-m", TITLE);
  return true;
}

const authorEnv = (env: NodeJS.ProcessEnv) => ({ ...env, GIT_TERMINAL_PROMPT: "0", GIT_AUTHOR_NAME: "hub-fanout", GIT_AUTHOR_EMAIL: "hub-fanout@localhost", GIT_COMMITTER_NAME: "hub-fanout", GIT_COMMITTER_EMAIL: "hub-fanout@localhost" });

/** GitLab, from the product-specs pipeline: one merge request per team repository that has a token. */
export function fanoutPush(o: { specs: FileSource; sha: string; serverUrl: string; env: NodeJS.ProcessEnv; tokenUser?: string }): { ok: boolean; lines: Line[] } {
  const lines: Line[] = [];
  const project = loadProject(o.specs).value;
  if (!project) return { ok: false, lines: [{ ok: false, text: ".hub/ does not load on main" }] };
  for (const t of project.config.teams) {
    const files = fanoutFiles(o.specs, project.config, t.id, o.sha.slice(0, 12));
    const restrict = teamLimits(o.specs, project, t.id);
    if (!Object.keys(files).length && !restrict) {
      lines.push({ ok: true, text: `${t.id}: no feature names this team yet`, blocking: false });
      continue;
    }
    const token = o.env[fanoutTokenVariable(t.id)];
    if (!token) {
      lines.push({ ok: false, text: `${t.id}: ${fanoutTokenVariable(t.id)} is not set; run setup again`, blocking: false });
      continue;
    }
    const env = authorEnv(tokenEnv(token, o.env, o.tokenUser));
    const url = `${o.serverUrl.replace(/\/+$/, "")}/${t.repo}.git`;
    const dir = mkdtempSync(join(tmpdir(), "hub-fanout-"));
    try {
      const head = /ref: refs\/heads\/(\S+)\s+HEAD/.exec(execFileSync("git", ["ls-remote", "--symref", url, "HEAD"], { env, encoding: "utf8" }))?.[1] ?? "main";
      execFileSync("git", ["init", "-q"], { cwd: dir, env });
      execFileSync("git", ["fetch", "-q", "--depth", "1", url, head], { cwd: dir, env });
      execFileSync("git", ["checkout", "-q", "FETCH_HEAD"], { cwd: dir, env });
      if (!writeFanout(dir, files, env, restrict)) {
        lines.push({ ok: true, text: `${t.id}: ${t.repo} has the shared files already`, blocking: false });
        continue;
      }
      // An open merge request with the same files already: nothing to push.
      const open = /^([0-9a-f]+)\s/.exec(execFileSync("git", ["ls-remote", url, `refs/heads/${FANOUT_BRANCH}`], { env, encoding: "utf8" }))?.[1];
      if (open) {
        execFileSync("git", ["fetch", "-q", "--depth", "1", url, FANOUT_BRANCH], { cwd: dir, env });
        const tree = (ref: string) => execFileSync("git", ["rev-parse", `${ref}^{tree}`], { cwd: dir, env, encoding: "utf8" }).trim();
        if (tree("HEAD") === tree("FETCH_HEAD")) {
          lines.push({ ok: true, text: `${t.id}: the merge request on ${FANOUT_BRANCH} in ${t.repo} has these files already`, blocking: false });
          continue;
        }
      }
      // The branch starts from the team's default branch each time; an open merge request follows it.
      const options = ["merge_request.create", `merge_request.target=${head}`, "merge_request.remove_source_branch", `merge_request.title=${TITLE}`].flatMap((x) => ["-o", x]);
      execFileSync("git", ["push", "-q", "--force", ...options, url, `HEAD:refs/heads/${FANOUT_BRANCH}`], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] });
      lines.push({ ok: true, text: `${t.id}: proposed the shared files to ${t.repo} on ${FANOUT_BRANCH}; the team lead merges it` });
    } catch (e) {
      lines.push({ ok: false, text: `${t.id}: ${(e as Error).message.split("\n")[0]}`, blocking: false });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return { ok: lines.every((l) => l.ok || l.blocking === false), lines };
}

/** GitHub, from a team repository's workflow: write the team's files into this checkout, on hub/fanout. */
export function fanoutInto(o: { specs: FileSource; sha: string; team: string; dir: string; env: NodeJS.ProcessEnv }): { changed: boolean; files: number } {
  const project = loadProject(o.specs).value;
  if (!project) throw new Error(".hub/ does not load on main of product-specs");
  if (!project.config.teams.some((t) => t.id === o.team)) throw new Error(`config.yaml has no team ${o.team}`);
  const files = fanoutFiles(o.specs, project.config, o.team, o.sha.slice(0, 12));
  const restrict = teamLimits(o.specs, project, o.team);
  if ((!Object.keys(files).length && !restrict) || !existsSync(join(o.dir, ".git"))) return { changed: false, files: 0 };
  return { changed: writeFanout(o.dir, files, authorEnv(o.env), restrict), files: Object.keys(files).length };
}
