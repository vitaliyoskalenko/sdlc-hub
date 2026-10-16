// An engine stage that runs in a team repository (steps 5 to 14, and fix), started from the site's console in the
// person's clone of that repository beside product-specs. The site sends the engine command as the step shows it;
// this checks it as hub_next would: the stage belongs to a step the hub hands this person now, in a repository of
// theirs. The hub's own plugin is not in team repositories, so the stage's start is recorded here.

import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { detectFeature, listFeatures, nextFor } from "@sdlc-hub/core";
import type { OpenProject } from "@sdlc-hub/git";
import type { Assistant, EngineRun } from "./console.ts";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The clone of a team repository beside product-specs, named like the repository (shop/web-admin → ../web-admin). */
export const cloneDir = (root: string, repo: string) => join(dirname(resolve(root)), basename(repo));

export interface TeamRunOptions {
  root: string;
  open: () => OpenProject;
  user: string;
  record?: (slug: string, e: { step: string; event: "started"; role: string; assistant: Assistant; at: string }) => void;
  now?: () => Date;
}

export function teamRun(o: TeamRunOptions): EngineRun {
  return (assistant, command) => {
    const opened = o.open();
    const project = opened.project;
    if (!project) return undefined;
    // /sdd:{stage} {slug} becomes a pattern for this assistant's engine command.
    const template = project.engine.invoke[assistant];
    const pattern = new RegExp(`^${escape(template).replace("\\{stage\\}", "([a-z0-9-]+)").replace("\\{slug\\}", "([a-z0-9][a-z0-9-]*)")}$`);
    const m = pattern.exec(command);
    if (!m) return undefined;
    const order = template.indexOf("{stage}") < template.indexOf("{slug}") ? [1, 2] : [2, 1];
    const stage = m[order[0]!]!;
    const slug = m[order[1]!]!;
    if (!listFeatures(opened.view.specs).includes(slug)) return { error: `There is no feature ${slug}` };
    const state = detectFeature(project, opened.view, slug);
    const person = project.roles.people.find((p) => p.user === o.user);
    const steps = [...Object.entries(project.engine.steps).filter(([, s]) => s.stages.includes(stage) || s.client_stages?.includes(stage)).map(([id]) => id), ...Object.entries(project.engine.returns ?? {}).filter(([, r]) => r.stage === stage).map(([id]) => id)];
    let why = `The hub does not hand ${stage} of ${slug} to you now`;
    for (const step of steps) {
      const plan = nextFor(project, state, o.user, step);
      if (plan.kind !== "run" || !plan.stages.includes(stage)) {
        if (plan.kind === "not-yours" || plan.kind === "waiting") why = `${step} of ${slug} is not yours to run now: ${plan.kind === "waiting" ? `it waits for ${plan.on.map((x) => x.step).join(", ")}` : `it belongs to ${plan.teams?.join(" and ") ?? plan.role}`}`;
        continue;
      }
      if (plan.where === "specs") return { error: `${step} runs in product-specs: use the hub's command for it` };
      const teamId = plan.where === "contract" ? state.contractTeam : person?.team;
      const team = project.config.teams.find((t) => t.id === teamId);
      if (!team) return { error: `${step} of ${slug} runs in a team repository, and you have no team in roles.yaml` };
      const cwd = cloneDir(opened.root, team.repo);
      if (!existsSync(join(cwd, ".git"))) return { error: `There is no clone of ${team.repo} at ${cwd}. Run your setup script again, or clone it there.` };
      if (!plan.running && o.record) {
        const role = project.flow.steps.find((x) => x.id === step)?.role ?? "dev";
        try {
          o.record(slug, { step, event: "started", role, assistant, at: (o.now ?? (() => new Date()))().toISOString().replace(/\.\d+Z$/, "Z") });
        } catch {
          /* the site shows the step as ready instead of running */
        }
      }
      return { cwd, slug, where: `${team.name}'s repository` };
    }
    return { error: why };
  };
}

/** Which team repositories have a clone beside product-specs. */
export function clonesOf(open: () => OpenProject): () => Record<string, boolean> {
  return () => {
    const opened = open();
    return Object.fromEntries((opened.project?.config.teams ?? []).map((t) => [t.id, existsSync(join(cloneDir(opened.root, t.repo), ".git"))]));
  };
}
