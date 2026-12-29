import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { gitlabDeployLines } from "../src/deploylines.ts";

const groups = [{ id: "qa-web", name: "Web", checks: ["web"], repo: "shop/qa-web" }, { id: "qa-api", name: "API", checks: ["backend"] }];
const dev = { id: "dev-2", url: "https://dev-2.example", kind: "dev" as const };

describe("the lines for a team's deploy job", () => {
  it("asks the hub first on a server that one feature holds", () => {
    const y = parse(gitlabDeployLines({ ...dev, hold: true }, groups));
    expect(Object.keys(y)).toEqual(["deploy-dev-2"]);
    expect(y["deploy-dev-2"]).toMatchObject({ extends: ".hub-server-check", variables: { HUB_SERVER: "dev-2" }, rules: [{ when: "manual", allow_failure: true }] });
  });
  it("starts the QA group's pipeline on the feature's branch after the deploy, and never holds up the team", () => {
    const y = parse(gitlabDeployLines({ ...dev, hold: true, tests: ["qa-web"] }, groups));
    expect(y["qa-web-on-dev-2"]).toEqual({
      stage: "deploy",
      needs: ["deploy-dev-2"],
      inherit: { variables: false },
      variables: { HUB_TEST_URL: "https://dev-2.example" },
      trigger: { project: "shop/qa-web", branch: "$CI_COMMIT_REF_NAME" },
      allow_failure: true,
      rules: [{ if: "$CI_COMMIT_BRANCH =~ /^feat\\//" }],
    });
  });
  it("on a shared server gives only the test job, and nothing for a group without a repository", () => {
    expect(Object.keys(parse(gitlabDeployLines({ ...dev, id: "staging", tests: ["qa-web", "qa-api"] }, groups)))).toEqual(["qa-web-on-staging"]);
  });
});
