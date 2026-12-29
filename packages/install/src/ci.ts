// The hub-report job that the install proposes to each team repository, and the edit that includes it.

import { isMap, isScalar, isSeq, parseDocument, YAMLSeq } from "yaml";

export const HUB_REPORT_FILE = "ci/hub-report.gitlab-ci.yml";

/**
 * The image of the hub's jobs: the official Node image has git in it, so a job starts without downloading anything
 * once the runner has the image. An admin who puts the smaller node:22-alpine here still gets git, on each run.
 */
export const JOB_IMAGE = "node:22";
const NEEDS_GIT = "command -v git >/dev/null || apk add --no-cache git >/dev/null";

/**
 * The hub job publishes the team's snapshot of each feature, and the pipeline's result, to hub-state of
 * product-specs. One hub job runs per pipeline:
 * - When the team has CI of its own (stage .post), hub-tests-passed or hub-tests-failed runs at the end, the one that
 *   matches the result of the team's jobs.
 * - When it has none (stage test), hub-report is the whole pipeline: GitLab needs a job outside .post, and a pipeline
 *   with no tests counts as passed.
 * The hub code comes from product-specs itself, at main. HUB_STATE_TOKEN (a masked group variable) is the only
 * credential; it goes to git through its environment, never on a command line. HUB_GIT_URL overrides the server
 * address for runners that reach GitLab under another name. The hub's job may fail without turning the pipeline red.
 */
export function hubReportJob(opts: { specs: string; team: string; stage: string; /** The repository is a QA group's: only its test results are published. */ qa?: boolean }): string {
  const run = 'node /tmp/hub-specs/hub/cli.js report --team "$HUB_TEAM" --specs-url "$HUB_GIT_BASE/$HUB_SPECS.git" --push' + (opts.qa ? " --qa" : "");
  const job = (name: string, stage: string, when: string, result: string) => `${name}:
  extends: .sdlc-hub
  stage: ${stage}
  rules:
    - if: $HUB_STATE_TOKEN
      when: ${when}
  script:
    - ${run} --tests ${result}
`;
  const jobs =
    opts.stage === ".post"
      ? `# One of these runs at the end of every pipeline; the autotests gate reads the latest of every team repository.
${job("hub-tests-passed", ".post", "on_success", "passed")}
${job("hub-tests-failed", ".post", "on_failure", "failed")}`
      : `# This repository has no CI of its own: this job is its pipeline, and a pipeline with no tests counts as passed.
${job("hub-report", opts.stage, "always", "passed")}`;
  return `# Added by SDLC Hub. Publishes this team's tasks, tracker, review verdict, merge request and the result of each
# pipeline for each feature to the hub-state branch of ${opts.specs}. It changes nothing in this repository.
.sdlc-hub:
  image: ${JOB_IMAGE}
  allow_failure: true
  variables:
    HUB_SPECS: "${opts.specs}"
    HUB_TEAM: "${opts.team}"
    # Enough history to date the last change of each feature's tasks.json; without it the hub dates them otherwise.
    GIT_DEPTH: "200"
  # One literal block: a line such as "Authorization: Basic" would otherwise be read as a YAML key.
  before_script:
    - |
      ${NEEDS_GIT}
      export HUB_GIT_BASE="\${HUB_GIT_URL:-$CI_SERVER_URL}"
      export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.extraHeader GIT_CONFIG_VALUE_0="Authorization: Basic $(printf 'hub-report:%s' "$HUB_STATE_TOKEN" | base64 | tr -d '\\n')"
      git clone --quiet --depth 1 --branch main "$HUB_GIT_BASE/$HUB_SPECS.git" /tmp/hub-specs

# For a deploy job of this team: it stops when another feature holds the server (Settings, Servers). The deploy job
# extends it, sets HUB_SERVER, and starts its script with: !reference [.hub-server-check, script]
.hub-server-check:
  extends: .sdlc-hub
  allow_failure: false
  script:
    - node /tmp/hub-specs/hub/cli.js server-check "$HUB_SERVER"

${jobs}`;
}

/** Top-level keys of .gitlab-ci.yml that are not jobs. */
const CI_KEYWORDS = new Set(["include", "stages", "variables", "default", "workflow", "image", "services", "cache", "before_script", "after_script"]);

/**
 * The layout of the hub job: .post when the repository has CI jobs of its own, test when it has none (a file that
 * only includes the hub, or sets up stages and defaults, has none). It is worked out again on every install run, so
 * a team that adds tests later gets the end-of-pipeline jobs through a merge request. A QA group's repository always
 * reports after its tests: with none, GitLab makes no pipeline, and nothing counts as passed.
 */
export function reportStage(existingCi: string | null, qa = false): ".post" | "test" {
  if (qa) return ".post";
  if (!existingCi?.trim()) return "test";
  let doc: unknown;
  try {
    doc = parseDocument(existingCi).toJS();
  } catch {
    return ".post";
  }
  if (!doc || typeof doc !== "object") return "test";
  return Object.keys(doc).some((k) => !CI_KEYWORDS.has(k) && !k.startsWith(".")) ? ".post" : "test";
}

/** Adds `include: - local: <file>` to a .gitlab-ci.yml, once, keeping its comments and the rest. */
export function withInclude(existing: string | null, file = HUB_REPORT_FILE): string {
  if (!existing?.trim()) return `include:\n  - local: ${file}\n`;
  const doc = parseDocument(existing);
  if (!isMap(doc.contents)) throw new Error(".gitlab-ci.yml is not a mapping; add the include by hand");
  const has = (node: unknown): boolean =>
    (isScalar(node) && node.value === file) || (isMap(node) && node.get("local") === file) || (isSeq(node) && node.items.some(has));
  const inc = doc.get("include", true);
  if (has(inc)) return existing;
  // No include yet: add it above the rest, so the team's file stays exactly as it was.
  if (inc === undefined) return `include:\n  - local: ${file}\n${existing}`;
  const item = doc.createNode({ local: file });
  if (isSeq(inc)) inc.items.push(item);
  else {
    const seq = new YAMLSeq();
    seq.items.push(inc, item);
    doc.set("include", seq);
  }
  return doc.toString();
}

export const HUB_CI_PROJECT = "hub-ci";
export const HUB_CI_FILE = "ci/product-specs.yml";

/**
 * The CI configuration of product-specs. It lives in the hub-ci project, which only the admin changes, and
 * product-specs points its "CI/CD configuration file" setting at it, so a merge request cannot remove the guard.
 * The checkout is the merge request's branch, which is only data: the hub code comes from main, as fetched.
 */
export function hubGuardCi(): string {
  return `# Written by SDLC Hub. product-specs runs this file instead of a .gitlab-ci.yml of its own, so a merge request
# cannot change or remove the guard. Change it only by a merge request to the admin.
workflow:
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH

hub-guard:
  image: ${JOB_IMAGE}
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
  variables:
    GIT_DEPTH: "0"
  # HUB_GUARD_TOKEN (a masked project variable, read_api) lets the guard ask GitLab who opened the merge request
  # and who pushed to it. When it refuses a save from the site (a hub/<user>/... branch), it records the reason in
  # hub-state and deletes the branch with HUB_STATE_TOKEN. HUB_GIT_URL overrides the server address for runners
  # that reach GitLab under another name.
  script:
    - |
      ${NEEDS_GIT}
      git fetch --quiet origin "$CI_MERGE_REQUEST_TARGET_BRANCH_NAME"
      mkdir -p /tmp/hub && git show FETCH_HEAD:hub/cli.js > /tmp/hub/cli.mjs
      node /tmp/hub/cli.mjs guard --rules FETCH_HEAD

# On main, after .hub/ changed: open merge requests run hub-guard again under the new rules. HUB_RECHECK_TOKEN (api)
# is a protected variable, so only pipelines on main see it; merge request pipelines never do.
hub-recheck:
  image: ${JOB_IMAGE}
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH && $CI_PIPELINE_SOURCE != "schedule"
      changes: [".hub/**/*"]
  allow_failure: true
  script:
    - node hub/cli.js recheck --server-url "\${HUB_GIT_URL:-$CI_SERVER_URL}"

# On main: the shared files of each feature go to the repositories of its teams, as a merge request on hub/fanout
# that the team lead merges. Each team's token is the masked variable HUB_FANOUT_TOKEN_<TEAM>.
hub-fanout:
  image: ${JOB_IMAGE}
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  allow_failure: true
  script:
    - |
      ${NEEDS_GIT}
      node hub/cli.js fanout --server-url "\${HUB_GIT_URL:-$CI_SERVER_URL}"

# On main, and in a pipeline schedule when the project has one: what changed since the last run goes to the team's
# messenger, when Settings names one. Its webhook address is a protected, masked variable (HUB_SLACK_WEBHOOK,
# HUB_DISCORD_WEBHOOK or HUB_ROCKETCHAT_WEBHOOK). One run at a time, on main as it is now, so nothing is said twice.
hub-notify:
  image: ${JOB_IMAGE}
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
  allow_failure: true
  resource_group: hub-notify
  variables:
    GIT_DEPTH: "0"
  script:
    - |
      grep -q '^notify:' .hub/config.yaml || { echo "No messenger is chosen on Settings"; exit 0; }
      ${NEEDS_GIT}
      git fetch --quiet origin "+refs/heads/$CI_DEFAULT_BRANCH:refs/remotes/origin/$CI_DEFAULT_BRANCH" "+refs/heads/hub-state:refs/remotes/origin/hub-state"
      git checkout --quiet --detach "origin/$CI_DEFAULT_BRANCH"
      node hub/cli.js notify --server-url "\${HUB_GIT_URL:-$CI_SERVER_URL}"
`;
}
