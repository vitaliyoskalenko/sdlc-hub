// The lines a team adds to its .gitlab-ci.yml for one server: the hub's check before the deploy, and QA's tests after it.
// Checked on GitLab 19.4: the trigger job runs as the developer who deploys, on QA's branch of the same name, with no
// stored token; it waits for the manual deploy, and neither it nor a missing branch turns the team's pipeline red.

import type { QaGroup, ServerInfo } from "./api.ts";

const FEATURE_BRANCH = "$CI_COMMIT_BRANCH =~ /^feat\\//";

// One job, not a check job and a deploy job that needs it: a manual check job that must pass holds up the pipeline, so
// the hub never hears that the tests passed, and one that may fail no longer stops the deploy.
const deployJob = (id: string) => `deploy-${id}:
  extends: .hub-server-check
  stage: deploy
  variables: { HUB_SERVER: ${id} }
  script:
    - !reference [.hub-server-check, script]
    - ./your-deploy.sh
  rules:
    - if: ${FEATURE_BRANCH}
      when: manual
      allow_failure: true`;

const testJob = (s: Pick<ServerInfo, "id" | "url">, g: QaGroup) => `${g.id}-on-${s.id}:
  stage: deploy
  needs: [deploy-${s.id}] # the name of your deploy job
  inherit: { variables: false }
  variables: { HUB_TEST_URL: ${JSON.stringify(s.url)} }
  trigger: { project: ${g.repo}, branch: $CI_COMMIT_REF_NAME }
  allow_failure: true
  rules:
    - if: ${FEATURE_BRANCH}`;

export function gitlabDeployLines(s: Pick<ServerInfo, "id" | "url" | "hold" | "tests">, groups: QaGroup[]): string {
  const tests = (s.tests ?? []).flatMap((id) => groups.filter((g) => g.id === id && g.repo));
  return [...(s.hold ? [deployJob(s.id)] : []), ...tests.map((g) => testJob(s, g))].join("\n\n");
}
