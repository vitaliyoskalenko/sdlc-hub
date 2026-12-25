// The shared files a team builds from (the spec, the flows, the screens, the contract) reach its repository through
// hub-fanout's merge request. Until its lead merges it and the branch has them, the team builds on an older copy.

import type { FeatureDetail, Person, ProjectInfo, Summary } from "./api.ts";
import type { Action } from "./home.tsx";
import { hubCmd } from "./text.ts";
import { Cmd, hostFanoutUrl, listOf, teamName, useApp } from "./ui.tsx";

const request = (project: ProjectInfo) => (project.project.provider === "github" ? "pull request" : "merge request");
const some = (files: string[]) => (files.length > 3 ? `${files.slice(0, 2).join(", ")} and ${files.length - 2} more` : listOf(files));

/** The lead's action on Home, before the work the step asks for. */
export function sharedActions(me: Person, project: ProjectInfo, f: Summary): Action[] {
  return (f.sharedBehind ?? [])
    .filter((b) => b.lead === me.user)
    .map((b) => ({
      slug: f.slug,
      step: f.current,
      kind: "step" as const,
      tag: "Shared files",
      bad: true,
      title: `Bring the newest shared files of ${f.slug} to ${teamName(project, b.team)}`,
      text: `${some(b.files)} ${b.files.length === 1 ? "is" : "are"} newer in product-specs than on your team's branch. Merge hub-fanout's ${request(project)} first, then go on.`,
      brief: "Merge the newest shared files",
      why: `${teamName(project, b.team)} builds on older ones`,
    }));
}

/** On the step's panel and the task page, for the developers of that team. */
export function SharedFilesCard({ detail, step }: { detail: FeatureDetail; step: string }) {
  const { me, project, assistant } = useApp();
  const b = detail.state.current === step && me.roles.includes("dev") ? detail.state.sharedBehind?.find((x) => x.team === me.team) : undefined;
  const repo = project.teams.find((t) => t.id === b?.team)?.repo;
  if (!b || !repo) return null;
  const lead = b.lead === me.user;
  return (
    <div class="caution" id="shared-behind">
      <p>
        <b>Your team&#39;s branch has older shared files.</b> Newer in product-specs: {b.files.map((f, i) => [i ? ", " : "", <code key={f}>{f}</code>])}.
      </p>
      <p>
        1. {lead ? "Merge" : "Your lead merges"}{" "}
        <a href={hostFanoutUrl(project, repo)} target="_blank" rel="noopener noreferrer">
          Shared files from product-specs ↗
        </a>{" "}
        in {repo.split("/").pop()}, if it is still open. 2. Go on with the step: the assistant brings them to feat/{detail.state.slug} first. This note goes once the branch is pushed.
      </p>
      {lead && <Cmd text={hubCmd(assistant, "next", detail.state.slug)} />}
    </div>
  );
}
