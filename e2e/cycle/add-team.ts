// A client team joins the test project: its lead as a GitLab user with a token, its repository with a stub app whose
// CI passes, its lines in config.yaml and roles.yaml. Then again.ts connects the repository, and setup.ts its lead.
//   node --experimental-transform-types --no-warnings e2e/cycle/add-team.ts <android|ios> <user>

import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { as, GROUP, NAMES, projectId, secrets, settle, URL_ } from "./lib.ts";

const [team, user] = process.argv.slice(2);
if ((team !== "android" && team !== "ios") || !user || !NAMES[user]) throw new Error("add-team.ts <android|ios> <user of lib.ts NAMES>");
const name = team === "ios" ? "iOS" : "Android";
const repo = `${team}-app`;

async function call<T>(method: string, path: string, body?: object): Promise<T | undefined> {
  const r = await fetch(`${URL_}/api/v4${path}`, { method, headers: { "PRIVATE-TOKEN": secrets.rootToken, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (r.status === 404 || r.status === 204) return undefined;
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return (await r.json()) as T;
}
type Id = { id: number };
const save = () => writeFileSync(join(homedir(), ".sdlc-hub-test/gitlab.json"), `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });

const person =
  (await call<Id[]>("GET", `/users?username=${user}`))![0] ??
  (await call<Id>("POST", "/users", { username: user, name: NAMES[user], email: `${user}@example.com`, password: `Pw-${randomBytes(12).toString("hex")}`, skip_confirmation: true }))!;
const group = (await call<Id>("GET", `/groups/${GROUP}`))!;
if (!(await call("GET", `/groups/${group.id}/members/${person.id}`))) await call("POST", `/groups/${group.id}/members`, { user_id: person.id, access_level: 30 });
if (!secrets.cycle.people[user]) {
  const t = await call<{ token: string }>("POST", `/users/${person.id}/personal_access_tokens`, { name: "SDLC Hub cycle", scopes: ["api"], expires_at: new Date(Date.now() + 200 * 86400000).toISOString().slice(0, 10) });
  secrets.cycle.people[user] = t!.token;
  save();
}
let p = await call<Id>("GET", `/projects/${encodeURIComponent(`${GROUP}/${repo}`)}`);
if (!p) {
  p = (await call<Id>("POST", "/projects", { name: repo, path: repo, namespace_id: group.id, visibility: "private" }))!;
  const [file, code] = team === "ios" ? ["Sources/OrderView.swift", 'struct OrderView {\n    let id: String\n    var title: String { "Order \\(id)" }\n}\n'] : ["app/src/main/kotlin/OrderScreen.kt", 'class OrderScreen(private val id: String) {\n    fun title() = "Order $id"\n}\n'];
  await call("POST", `/projects/${p.id}/repository/commits`, {
    branch: "main",
    commit_message: "The app as it is before the feature",
    author_name: NAMES["nazar.t"],
    author_email: "nazar.t@example.com",
    actions: [
      { action: "create", file_path: "README.md", content: `# ${repo}\n\nA stub of the ${name} app, for the test cycle. CI checks only that its sources are there.\n` },
      // No Xcode or Android SDK on the test runner: the stub's CI looks for the sources instead of building them.
      { action: "create", file_path: ".gitlab-ci.yml", content: `stages: [test]\n\ntest:\n  stage: test\n  image: node:22-alpine\n  script:\n    - test -s ${file}\n` },
      { action: "create", file_path: file, content: code },
    ],
  });
}
if (!(await call("GET", `/projects/${p.id}/members/${person.id}`))) await call("POST", `/projects/${p.id}/members`, { user_id: person.id, access_level: 40 });
secrets.cycle.projects[repo] = p.id;
save();

const admin = as("nazar.t");
const specs = projectId("product-specs");
const config = (await admin.file(specs, ".hub/config.yaml", "main"))!;
const roles = (await admin.file(specs, ".hub/roles.yaml", "main"))!;
if (!config.includes(`id: ${team}\n`)) {
  const mr = await admin.propose(specs, {
    target: "main",
    branch: `admin-team-${team}`,
    title: `The ${name} team joins`,
    description: "",
    actions: [
      { action: "update", file_path: ".hub/config.yaml", content: config.replace(/\ntracker:/, `\n  - id: ${team}\n    name: ${name}\n    repo: ${GROUP}/${repo}\n    kind: ${team}\ntracker:`) },
      { action: "update", file_path: ".hub/roles.yaml", content: `${roles.trimEnd()}\n  - { user: ${user}, name: ${NAMES[user]}, role: dev, team: ${team}, lead: true }\n` },
    ],
  });
  console.log(`${name}: !${mr.iid} ${(await settle(admin, specs, mr.iid)).state}`);
}
console.log(`${name}: ${GROUP}/${repo}, led by ${user}`);
