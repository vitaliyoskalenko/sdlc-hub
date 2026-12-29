// How a save opens its request on the project's host. GitLab takes push options, so the saver's defaults do. GitHub
// has none: after the push the saver opens the pull request and sets it to merge itself through the API, with the
// person's own token from git's credential helper (the one their HTTPS clone uses, or `gh auth setup-git`).

import { execFileSync } from "node:child_process";
import type { Config } from "@sdlc-hub/core";
import { GitHub, HostError } from "@sdlc-hub/host";
import { githubApi, githubWeb } from "@sdlc-hub/install";
import { gitlabFixOptions, gitlabPushOptions, type FixInput, type Save, type SaverOptions } from "@sdlc-hub/save";

/** The token git would use for a host, or undefined; never prompts. */
export function credentialFill(web: string): string | undefined {
  try {
    const u = new URL(web);
    const out = execFileSync("git", ["credential", "fill"], {
      input: `protocol=${u.protocol.replace(":", "")}\nhost=${u.host}\n\n`,
      encoding: "utf8",
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" },
      stdio: ["pipe", "pipe", "ignore"],
    });
    return /^password=(.+)$/m.exec(out)?.[1];
  } catch {
    return undefined;
  }
}

export interface HostSaveOptions {
  fill?: (web: string) => string | undefined;
  fetcher?: typeof fetch;
}

/** GitHub with the person's own token, the one git uses. */
function githubClient(config: Config, o: HostSaveOptions): GitHub {
  const web = githubWeb(config.git.host);
  const token = (o.fill ?? credentialFill)(web);
  if (!token) throw new Error(`git has no token for ${new URL(web).host}. Sign in with \`gh auth login\` and \`gh auth setup-git\`, or clone over HTTPS with a credential helper`);
  return new GitHub(token, githubApi(web), o.fetcher);
}

/** Opens the pull request of a branch; one that is open already is used as it is. */
const openPull = (gh: GitHub, owner: string, name: string, branch: string, target: string, title: string, body: string) =>
  gh.createPull(owner, name, branch, target, title, body).catch(async (e: unknown) => {
    const open = e instanceof HostError && e.status === 422 ? (await gh.openPulls(owner, name, branch))[0] : undefined;
    if (!open) throw e;
    return open;
  });

/** How a developer's fix opens its request in the repository of their team. */
export function hostFix(config: Config, repo: string, o: HostSaveOptions = {}): Pick<FixInput, "pushOptions" | "propose"> {
  if (config.git.provider !== "github") return { pushOptions: gitlabFixOptions };
  const cut = repo.lastIndexOf("/");
  const [owner, name] = [cut < 0 ? config.git.namespace : repo.slice(0, cut), repo.slice(cut + 1)];
  return {
    pushOptions: () => [],
    async propose({ branch, title, target, merge }) {
      const gh = githubClient(config, o);
      const pr = await openPull(gh, owner, name, branch, target, title, "Sent from SDLC Hub.");
      // A repository that does not allow auto-merge keeps the pull request open: a person merges it.
      if (merge) await gh.autoMerge(pr).catch(() => undefined);
      return { iid: pr.number, url: pr.html_url };
    },
  };
}

export function hostSaves(config: Config, o: HostSaveOptions = {}): Pick<SaverOptions, "pushOptions" | "propose" | "close" | "nudge"> {
  // Without auto-merge (git.auto_merge: false) a request waits for someone to merge it.
  const autoMerge = config.git.auto_merge !== false;
  if (config.git.provider !== "github") return autoMerge ? {} : { pushOptions: (title, target) => gitlabPushOptions(title, target, false) };
  const client = () => githubClient(config, o);
  return {
    pushOptions: () => [],
    // Auto-merge on GitHub was slow or stuck at times: merge once the required check allows it.
    ...(autoMerge
      ? {
          async nudge(save: Save) {
            const gh = client();
            const pr = await gh.pull(config.git.namespace, config.git.repo, save.mr!.iid);
            if (pr.state === "open" && !pr.merged) await gh.mergePull(config.git.namespace, config.git.repo, save.mr!.iid);
          },
        }
      : {}),
    // GitHub leaves a pull request open when its branch is deleted.
    async close(save) {
      if (save.mr?.iid) await client().closePull(config.git.namespace, config.git.repo, save.mr.iid);
    },
    async propose({ branch, title, target }) {
      const gh = client();
      const body = autoMerge ? "Saved from SDLC Hub. It merges itself when hub-guard passes." : "Saved from SDLC Hub. Merge it when hub-guard has run.";
      // A retried request that had reached GitHub finds its pull request already open.
      const pr = await openPull(gh, config.git.namespace, config.git.repo, branch, target, title, body);
      if (autoMerge) await gh.autoMerge(pr);
      return { iid: pr.number, url: pr.html_url };
    },
  };
}
