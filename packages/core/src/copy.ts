// The one-way copy of a feature's tasks and bugs to the project's tracker (Jira or TaskMe). /hub:copy gives the
// assistant this list; it writes the copies through the tracker's MCP server, under the person's own sign-in. The
// files stay the source of truth: nothing is ever read back from a copy.

import type { FeatureState, Project } from "./detect.ts";

export interface CopyItem {
  kind: "task" | "bug";
  /** Finds the copy again, so copying twice makes no second one. A bug's has no team: a bug can change teams. */
  key: string;
  title: string;
  details: string;
  /** Over in the hub: a task that is done, a bug that is closed or rejected. */
  done: boolean;
  /** The name of who has the task; the team's lead while nobody else does. Bugs belong to a team. */
  owner?: string;
  priority?: "high" | "medium" | "low";
  /** The bug's file, or the feature's folder for a task, on the git host. */
  url: string;
}

/** What the copies carry as their source. */
export const COPY_SOURCE = "sdlc-hub";

export function copyItems(project: Pick<Project, "config" | "roles">, s: FeatureState): CopyItem[] {
  const { git, tracker } = project.config;
  const host = /^https?:\/\//.test(git.host) ? git.host.replace(/\/+$/, "") : `https://${git.host}`;
  const page = (kind: "tree" | "blob", path: string) => `${host}/${git.namespace}/${git.repo}/${git.provider === "github" ? "" : "-/"}${kind}/main/${path}`;
  const folder = `docs/features/${s.slug}`;
  const feature = `Feature: ${s.title ?? s.slug} (${s.slug})`;
  const foot = "Copied from SDLC Hub, one way: change it in the hub, not here.";
  const out: CopyItem[] = [];
  if (tracker.mirror_tasks)
    for (const t of s.teams) {
      // Teams often have tasks with the same number and title, and a tracker shows them in one list.
      const team = project.config.teams.find((x) => x.id === t.id)?.name ?? t.id;
      const lead = project.roles.people.find((p) => p.team === t.id && p.lead)?.user;
      for (const task of t.snapshot?.tasks ?? []) {
        const status = t.snapshot?.tracker?.find((r) => r.id === task.id)?.status ?? "todo";
        const user = s.owners.find((o) => o.team === t.id && o.task === task.id)?.owner ?? lead;
        const owner = project.roles.people.find((p) => p.user === user)?.name;
        out.push({
          kind: "task",
          key: `${s.slug}/${t.id}/${task.id}`,
          title: `${team} · ${task.id} ${task.title}`,
          details: [feature, `Team: ${t.id}`, `Status in the hub: ${status.replace("_", " ")}`, ...(task.acs.length ? [`Criteria: ${task.acs.join(", ")}`] : []), ...(task.deps.length ? [`After: ${task.deps.join(", ")}`] : []), ...(task.dod ? [`Done when: ${task.dod}`] : []), "", foot].join("\n"),
          done: status === "done",
          ...(owner ? { owner } : {}),
          url: page("tree", folder),
        });
      }
    }
  if (tracker.mirror_bugs)
    for (const b of s.bugs)
      out.push({
        kind: "bug",
        key: `${s.slug}/bugs/${b.id}`,
        title: `${b.id} ${b.title}`,
        details: [feature, `Team: ${b.team}`, `Severity: ${b.severity}`, `Status in the hub: ${b.status}`, ...(b.reason ? [`Why: ${b.reason}`] : []), ...(b.ac ? [`Criterion: ${b.ac}`] : []), "", foot].join("\n"),
        done: b.status === "closed" || b.status === "rejected",
        priority: b.severity === "critical" ? "high" : b.severity,
        url: page("blob", `${folder}/hub/bugs/${b.id}.md`),
      });
  return out;
}
