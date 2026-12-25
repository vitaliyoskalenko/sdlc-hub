// The admin runs setup's steps again from config.yaml, as after an upgrade that changed the hub's jobs, and the leads
// merge what it opens in their repositories. A QA group's repository is made first when it is missing.
//   node --experimental-transform-types --no-warnings e2e/cycle/again.ts

import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseConfig, parseRoles } from "@sdlc-hub/core";
import { answersOf, install } from "@sdlc-hub/install";
import { as, GROUP, projectId, REPO_ROOT, secrets, settle, URL_, wait } from "./lib.ts";

const admin = as("nazar.t");
const specs = projectId("product-specs");
const config = parseConfig((await admin.file(specs, ".hub/config.yaml", "main"))!, "config").value!;

const api = async (method: string, path: string, body?: object) => {
  const r = await fetch(`${URL_}/api/v4${path}`, { method, headers: { "PRIVATE-TOKEN": secrets.rootToken, "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return r.status === 404 || r.status === 204 ? undefined : ((await r.json()) as { id: number });
};
const people = parseRoles((await admin.file(specs, ".hub/roles.yaml", "main"))!, "roles").value!.people;
const leads: Record<string, string> = Object.fromEntries(config.teams.map((t) => [t.repo.slice(GROUP.length + 1), people.find((p) => p.team === t.id && p.lead)!.user]));
for (const g of config.qa ?? []) {
  if (!g.repo) continue;
  const repo = g.repo.slice(GROUP.length + 1);
  leads[repo] = "iryna.s";
  if (secrets.cycle.projects[repo]) continue;
  const group = (await api("GET", `/groups/${GROUP}`))!;
  const p = (await api("GET", `/projects/${encodeURIComponent(g.repo)}`)) ?? (await api("POST", "/projects", { name: repo, path: repo, namespace_id: group.id, visibility: "private", initialize_with_readme: true, default_branch: "main" }))!;
  // Its people merge into it, as in the teams' repositories.
  await api("DELETE", `/projects/${p.id}/protected_branches/main`);
  await api("POST", `/projects/${p.id}/protected_branches`, { name: "main", push_access_level: 40, merge_access_level: 30 });
  secrets.cycle.projects[repo] = p.id;
  writeFileSync(join(homedir(), ".sdlc-hub-test/gitlab.json"), `${JSON.stringify(secrets, null, 2)}\n`, { mode: 0o600 });
  console.log(`${g.repo}: made for ${g.name}`);
}

const r = await install(answersOf(config), admin, { hubBundle: readFileSync(join(REPO_ROOT, "packages/cli/dist/cli.mjs"), "utf8") });
for (const s of r.steps) console.log(`${s.state === "fail" ? "✗" : "✓"} ${s.state}: ${s.text}`);
for (const l of r.left) console.log(`  next: ${l}`);
const pending = (await admin.openMergeRequests(specs, "sdlc-hub/install"))[0];
if (pending) console.log(`install merge request: ${(await settle(admin, specs, pending.iid)).state}`);
for (const [repo, lead] of Object.entries(leads)) {
  const gl = as(lead);
  const mr = (await gl.openMergeRequests(projectId(repo), "sdlc-hub/hub-report"))[0];
  if (!mr) continue;
  await gl.autoMerge(projectId(repo), mr.iid, wait);
  console.log(`${repo}: hub-report !${mr.iid} ${(await settle(gl, projectId(repo), mr.iid)).state}, by ${lead}`);
}
