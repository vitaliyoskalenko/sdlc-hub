// The hub command line. Phase 1a: `serve` on a product-specs checkout, and `demo` on a fixture repository.

import { consoleHandler } from "./console.ts";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, watch } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { gitIdentity, openProject, personOf, refSource, topLevel } from "@sdlc-hub/git";
import { startServer, type ReadinessHandler, type RunningServer, type ServerOptions } from "@sdlc-hub/server";
import { GitHub, GitLab } from "@sdlc-hub/host";
import { deployCheck, isSaveBranch, setupScript } from "@sdlc-hub/core";
import { baseTime, formatFindings, guardRepo, mergeRequestPeople, pullRequestPeople, recordRefusal } from "./guard.ts";
import { actionHandler } from "./actions.ts";
import { addDemoRemote, demoHost } from "./demo-host.ts";
import { localTests } from "@sdlc-hub/save";
import { collectUsage, noteContext } from "@sdlc-hub/usage";
import { sync } from "./sync.ts";
import { rekey } from "./rekey.ts";
import { upgrade } from "./upgrade.ts";
import { hubBehind } from "./hub-behind.ts";
import { fanoutInto, fanoutPush } from "./fanout.ts";
import { connectTeams } from "./connect-teams.ts";
import { membersOf } from "./members.ts";
import { checklistOf } from "./checklist.ts";
import { notify, notifyStateEdit } from "./notify.ts";
import { recheckGitHub, recheckGitLab } from "./recheck.ts";
import { uninstall } from "./uninstall.ts";
import { claudeHeadless } from "./headless.ts";
import { seedDemoUsage } from "./demo-usage.ts";
import { keyStore } from "@sdlc-hub/usage";
import { doctor, personSetup, print, remoteUrl } from "./person.ts";
import { applyFix, readiness, readinessLines, type Readiness } from "./readiness.ts";
import { clonesOf, teamRun } from "./team-run.ts";
import { report, reportTests } from "./report.ts";
import { createHubMcp, sessionContext, type ToolContext } from "@sdlc-hub/plugin";
import { createSaver, flushEvents, puller, queueEvent, staleText, tokenEnv, writeHubState } from "@sdlc-hub/save";
import { gitCredentials, setupHandler } from "./setup.ts";
import { hostFix, hostSaves } from "./host-saves.ts";
import { WEB_ASSETS } from "./web-assets.ts";

const HELP = `SDLC Hub

  hub init [--port <n>] [--no-open] [--no-keychain]
      Open the first-install site at http://127.0.0.1:4173/setup. Five screens, then Install.

  hub report --team <id> --specs-url <url> [--push] [--tests passed|failed]
      In a team repository's CI: publish the team's snapshot of each feature to hub-state,
      or with --tests the result of this pipeline, for the autotests gate.

  hub guard [--rules <ref>] [--server-url <url>]
      In the hub-guard job of a product-specs merge request: refuse changes outside the roles of the author
      and of everyone who pushed. The rules are read from --rules (main as fetched), never from the merge request.

  hub hook session-start|prompt|tool|stop
      Run by the assistant: session-start tells it who you are and what waits for you; prompt and tool note the
      feature and step a session works on; stop records the session's token usage on this machine.

  hub mcp [--assistant claude|codex|cursor]
      The MCP server the hub skills call, over stdio. The assistant starts it; you do not.

  hub setup --user <username> --roles <role ...> [--assistant claude|codex|cursor] [--release <hash>]
      Run by your setup script: confirms your roles on main and sets up this checkout and your assistant.

  hub test <slug> [--team <id>] [--server <name>]
      Runs your team's autotests (teams[].test in .hub/config.yaml) in your clone and records a local run.

  hub sync
      Pulls main and hub-state, publishes your usage encrypted, and on the admin's or the PM's machine the
      open totals. It also refreshes Claude Code's copy of the hub plugin.

  hub server-check <server> [--feature <slug>] [--specs <dir>]
      In a team's deploy job: stops it when another feature holds the server. The feature is the branch's
      (feat/<slug>) unless named.

  hub connect-teams
      Run by the admin after adding a team on Settings: opens the hub-report merge request in the new team's
      repository and sets up its fan-out. Uses HUB_SETUP_TOKEN, or the setup token in git's credential helper.

  hub upgrade
      Run by the admin from a newer hub (npx sdlc-hub@<version> upgrade) in their clone of product-specs: proposes
      hub/, the plugin and the assistants' files of that version as one merge request. .hub/ stays as it is.

  hub script --user <username> [--shell bash|powershell]
      Prints a person's setup script, as the Team page gives it. It carries no secret.

  hub uninstall
      Run by the admin: proposes the removal of hub/, .hub/ and the assistants' hub files as one merge request.
      The documents stay. It lists what install set up on the host, to lift by hand after the merge.

  hub usage rekey
      On the admin's or a PM's machine, after the PM, an admin or someone's key changed: encrypts every usage
      record in hub-state again to the person, the admins and the PMs that roles.yaml names now.

  hub doctor
      Checks Node.js, .hub/, who you are, the git host, your assistant with the hub's plugin and the engine, and
      the MCP servers of your role.

  hub tools [--assistant claude|codex|cursor] [--fix <check>] [--json]
      What your assistant has for the hub: the CLI and its sign-in, the hub's plugin, the engine and the MCP servers
      of your role. --fix runs the fix of one check (plugin, engine, mcp:<server>), as the site's Your guide does.

  hub serve [--port <n>] [--as <user>] [--open <path>] [--plugin-dir <dir>[,<dir>]] [--sync-every <minutes>]
      Serve the site for the product-specs checkout you are in.
      You are the person in .hub/roles.yaml that matches your git identity, or --as.
      main and hub-state are pulled when a page opens and every 2 minutes (--sync-every; 0 only when a page opens).

  hub demo [--as <user>] [--fixture <name>] [--port <n>] [--open]
      Write a fixture repository to a temporary folder and serve it in demo mode.
      --as picks the person (default iryna.s); the site lets you switch person and assistant.
      --open opens the site in the browser.
`;

function flags(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=");
      out[k!] = v ?? (argv[i + 1] && !argv[i + 1]!.startsWith("--") ? argv[++i]! : "true");
    }
  }
  return out;
}

/** The built web app: next to the bundle once vendored, or in packages/web/dist during development. */
function webRoot(): string | undefined {
  const here = dirname(fileURLToPath(import.meta.url));
  for (const p of [join(here, "web"), resolve(here, "../../web/dist"), resolve(here, "../../../packages/web/dist")]) if (existsSync(join(p, "index.html"))) return p;
  return undefined;
}

async function listen(open: ServerOptions["open"], user: string, port: number, demo: boolean, extra: Partial<ServerOptions> = {}): Promise<RunningServer> {
  const opts: ServerOptions = { open, user, demo, ...(WEB_ASSETS ? { assets: WEB_ASSETS } : { webRoot: webRoot() }), port, ...extra };
  try {
    return await startServer(opts);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EADDRINUSE") throw e;
    console.log(`Port ${port} is busy; using a free one.`);
    return startServer({ ...opts, port: 0 });
  }
}

/** Re-read the files when they change, and tell every open page. */
function watchFiles(dirs: string[], server: RunningServer) {
  let timer: NodeJS.Timeout | undefined;
  for (const dir of dirs)
    try {
      watch(dir, { recursive: true }, (_e, file) => {
        if (file && /(^|[\\/])\.git[\\/]objects([\\/]|$)/.test(String(file))) return;
        clearTimeout(timer);
        timer = setTimeout(() => server.notify(), 300);
      });
    } catch {
      console.log(`Not watching ${dir}: changes there show after a reload.`);
    }
}

async function serve(f: Record<string, string>) {
  const root = topLevel(process.cwd());
  if (!root) throw new Error("Run hub serve inside the product-specs checkout.");
  const first = openProject(root);
  if (!first.project) {
    for (const i of first.issues) console.error(`${i.file}${i.line ? `:${i.line}` : ""}: ${i.message}`);
    throw new Error(".hub/ does not load; fix the files above.");
  }
  const user = f["as"] ?? personOf(root, first.project.roles);
  if (!user) throw new Error("Your git identity matches nobody in .hub/roles.yaml. Ask the admin to add you, or pass --as <user>.");
  // Saves need a remote to push to; without one the site stays read only and says why.
  let hasRemote = true;
  try {
    execFileSync("git", ["remote", "get-url", "origin"], { cwd: root, stdio: "ignore" });
  } catch {
    hasRemote = false;
  }
  // What others merged reaches this checkout without a hub sync: when a page opens, and every few minutes.
  const every = Number(f["sync-every"] ?? 2);
  if (!Number.isFinite(every) || every < 0) throw new Error("--sync-every takes minutes: 0 or more");
  const pulls = hasRemote ? puller(root) : undefined;
  // A save that waits to merge moves on with a newer main also while nobody looks at the page.
  const moveSaves = () => {
    const config = openProject(root).project?.config;
    if (!config || hubBehind(root)) return;
    const s = createSaver({ root, identity: gitIdentity(root), ...hostSaves(config) });
    if (s.list().some((x) => x.state === "pending")) s.refresh();
  };
  // Headless validation starts the person's own Claude Code, read-only; only when the admin turned it on.
  const actions = hasRemote ? actionHandler({ root, runTests: testsHere(root), ...(pulls ? { pull: (p) => pulls.pull(p), stale: () => pulls.stale() } : {}), identity: () => gitIdentity(root), headless: claudeHeadless(), hubBehind: () => hubBehind(root), members: membersOf(first.project.config), checklist: checklistOf(first.project.config), fix: (repo) => hostFix(first.project!.config, repo), ...hostSaves(first.project.config) }) : undefined;
  // Fixes that merged send their bugs to retest, also while nobody looks at the page.
  if (pulls && every > 0) setInterval(() => void pulls.pull().then(moveSaves).then(() => actions?.settle()).catch(() => undefined), every * 60_000).unref();
  // The per-person costs the admin and the PM may see are decrypted with this machine's usage key.
  const usageKey = () => {
    try {
      return keyStore(remoteUrl(root)).load();
    } catch {
      return undefined;
    }
  };
  // The console starts the person's own assistant with the command they clicked, in this checkout.
  // --plugin-dir: Claude Code in the console loads these plugin folders, for a machine without the hub's plugin installed.
  // A stage of a team repository runs in the person's clone of it, when the hub hands it to them.
  const pluginDirs = f["plugin-dir"] ? f["plugin-dir"].split(",").map((d) => resolve(d)) : undefined;
  const console_ = consoleHandler({
    root,
    assistants: () => first.project!.config.assistants,
    engineRun: teamRun({ root, open: () => openProject(root), user, record: eventRecorder(root) }),
    clones: clonesOf(() => openProject(root)),
    ...(pluginDirs ? { claudePluginDirs: pluginDirs } : {}),
  });
  // Readiness of the person's assistant, for the console's buttons and Your guide: it counts the --plugin-dir folders.
  const ready = readinessHandler(root, undefined, pluginDirs);
  const server = await listen(() => openProject(root), user, Number(f["port"] ?? 4173), false, { ...(actions ? { actions } : {}), usageKey, console: console_, readiness: ready });
  watchFiles([root], server);
  console.log(`SDLC Hub · ${first.project.config.project.name} · ${user}\nServing http://127.0.0.1:${server.port} (this machine only)\nCtrl+C stops the server.`);
  stopWithSessions(console_, () => process.exit(0));
  // --open /guide: the setup script ends on Your guide.
  if (f["open"]) openBrowser(`http://127.0.0.1:${server.port}${f["open"] === "true" ? "/" : f["open"].startsWith("/") ? f["open"] : `/${f["open"]}`}`);
}

async function demo(f: Record<string, string>) {
  const { fixtures, materialize } = await import("@sdlc-hub/fixtures");
  const name = f["fixture"] ?? "demo";
  const fixture = fixtures[name];
  if (!fixture) throw new Error(`No fixture "${name}". Choose one of: ${Object.keys(fixtures).join(", ")}`);
  // Demo folders left by a run that was killed without a signal are removed after a day.
  for (const old of readdirSync(tmpdir()).filter((n) => n.startsWith("sdlc-hub-demo-")))
    try {
      if (Date.now() - statSync(join(tmpdir(), old)).mtimeMs > 86_400_000) rmSync(join(tmpdir(), old), { recursive: true, force: true });
    } catch {
      /* another run may be removing it */
    }
  const dir = mkdtempSync(join(tmpdir(), "sdlc-hub-demo-"));
  const { root } = materialize(fixture, dir);
  const user = f["as"] ?? "iryna.s";
  const opened = openProject(root, { now: fixture.now });
  if (!opened.project?.roles.people.some((p) => p.user === user))
    console.log(`Note: ${user} is not in roles.yaml of this fixture; the site will ask who you are.`);
  // Saves go to a bare remote next to the checkout; a stand-in for the git host runs hub-guard and merges.
  const remote = addDemoRemote(root);
  let server: RunningServer | undefined;
  const host = demoHost({ root, remote, onSettled: () => server?.notify() });
  // The demo's clock starts at the fixture's time and moves on, so saves and what the site reads agree.
  const started = Date.now();
  const clock = () => new Date(Date.parse(fixture.now) + (Date.now() - started));
  const actions = actionHandler({
    root,
    runTests: testsHere(root),
    identity: (u) => ({ name: opened.project?.roles.people.find((p) => p.user === u)?.name ?? u, email: `${u}@example.com` }),
    pushOptions: () => [],
    fix: () => ({ pushOptions: () => [] }),
    now: clock,
    afterPush: host.afterPush,
    // The demo's host, as the checklist would read it: one token close to its end.
    checklist: async () => ({
      items: [
        { ok: true, text: "main of product-specs takes no pushes: every change is a merge request" },
        { ok: true, text: '"Pipelines must succeed" is on' },
        { ok: false, text: "HUB_FANOUT_TOKEN_IOS expires on 2026-10-30, in 21 days: renew it. Without it, iOS gets no shared files." },
      ],
    }),
    // The demo's group: everyone in roles.yaml but sofiia.h, so the Team page shows the warning.
    members: async () => ({ users: (openProject(root).project?.roles.people ?? []).map((p) => p.user).filter((u) => u !== "sofiia.h") }),
  });
  // The demo project has a month of made-up usage, encrypted with a key made now, for the Costs screen.
  const usageKey = name === "demo" ? await seedDemoUsage(root, remote, fixture.now) : undefined;
  // In the demo the console runs the assistant in the demo's folder: a place to try it, nothing more.
  const console_ = consoleHandler({ root, assistants: () => opened.project?.config.assistants ?? ["claude"], engineRun: teamRun({ root, open: () => openProject(root, { now: clock().toISOString() }), user }), clones: clonesOf(() => openProject(root)) });
  server = await listen(() => openProject(root, { now: clock().toISOString() }), user, Number(f["port"] ?? 4173), true, { actions, ...(usageKey ? { usageKey: () => usageKey } : {}), console: console_, readiness: readinessHandler(root, () => clock().toISOString()) });
  watchFiles([dir], server);
  const people = opened.project?.roles.people.map((p) => `${p.user} (${p.roles.join(", ")})`).join(", ") ?? "";
  console.log(
    `SDLC Hub demo · fixture "${name}" · written to ${root}\n` +
      `Open http://127.0.0.1:${server.port}/?as=${encodeURIComponent(user)}\n` +
      `People: ${people}\n` +
      `Switch person with the "view as" control, or start again with --as <user>. Ctrl+C stops the demo and deletes the folder.`,
  );
  if (f["open"]) openBrowser(`http://127.0.0.1:${server.port}/?as=${encodeURIComponent(user)}`);
  const stop = () => {
    rmSync(dir, { recursive: true, force: true });
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  process.on("SIGHUP", stop);
}

/** Opens a page in the default browser, with an argument list, never a shell. */
function openBrowser(url: string) {
  const [cmd, args] = process.platform === "darwin" ? ["open", [url]] : process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : ["xdg-open", [url]];
  execFile(cmd as string, args as string[], () => undefined);
}

async function init(f: Record<string, string>) {
  // --no-keychain keeps a pasted token in memory only (tests, shared machines).
  const credentials = f["no-keychain"] !== undefined ? { save: () => false } : gitCredentials;
  const handler = setupHandler({ hubBundle: () => readFileSync(fileURLToPath(import.meta.url), "utf8"), credentials });
  const server = await listen(() => ({ root: "", view: null as never, issues: [] }), "", Number(f["port"] ?? 4173), false, { setup: handler });
  const url = `http://127.0.0.1:${server.port}/setup`;
  console.log(`SDLC Hub\n✓ Setup is open at ${url}\n  Leave this window open. Ctrl+C stops the setup.`);
  if (f["no-open"] === undefined) openBrowser(url);
}

async function reportCommand(f: Record<string, string>) {
  if (!f["team"] || !f["specs-url"]) throw new Error("Give --team <id> and --specs-url <url>");
  if (f["tests"] !== undefined && f["tests"] !== "passed" && f["tests"] !== "failed") throw new Error("--tests is passed or failed");
  // A QA group's repository has no features of its own: only its result is news.
  if (f["qa"] === undefined) {
    const r = report({ team: f["team"], cwd: process.cwd(), specsUrl: f["specs-url"], push: f["push"] !== undefined, env: process.env, now: new Date().toISOString().replace(/\.\d+Z$/, "Z") });
    console.log(`hub-report: ${r.slugs.length ? r.slugs.join(", ") : (r.why ?? "no features in docs/features")}${r.pushed ? " · published to hub-state" : f["push"] !== undefined ? " · nothing changed" : ""}`);
    if (f["push"] === undefined) console.log(JSON.stringify(r.snapshots, null, 2));
  }
  // The pipeline's result too, for the autotests gate: the hub job at the end of the pipeline passes --tests.
  if (f["tests"] === "passed" || f["tests"] === "failed") {
    const features = resolve(dirname(fileURLToPath(import.meta.url)), "../docs/features");
    const known = existsSync(features) ? readdirSync(features) : undefined;
    const t = reportTests({ team: f["team"], qa: f["qa"] !== undefined, ...(known ? { known } : {}), cwd: process.cwd(), specsUrl: f["specs-url"], result: f["tests"], env: process.env, now: new Date().toISOString().replace(/\.\d+Z$/, "Z") });
    console.log(`hub-report: pipeline ${f["tests"]} · ${t.slugs.length ? t.slugs.join(", ") : "not a feature's branch, so no feature's test run"}`);
  }
}

async function guardCommand(f: Record<string, string>) {
  if (f["github"] !== undefined) return guardGitHub(f);
  const env = process.env;
  const base = env["CI_MERGE_REQUEST_DIFF_BASE_SHA"];
  const token = env["HUB_GUARD_TOKEN"];
  const server = f["server-url"] ?? env["HUB_GIT_URL"] ?? env["CI_SERVER_URL"];
  if (!base || !token || !server) throw new Error("hub guard runs in a merge request pipeline of product-specs, with HUB_GUARD_TOKEN set");
  const cwd = process.cwd();
  const { author, pushers } = await mergeRequestPeople(new GitLab(server, token), env, baseTime(cwd, base));
  const r = guardRepo({ cwd, baseSha: base, rulesRef: f["rules"] ?? base, author, pushers });
  console.log(formatFindings(r, author, pushers));
  if (r.ok) return;
  // A save from the site: tell the person's site why, and close the merge request by deleting its branch.
  const branch = env["CI_MERGE_REQUEST_SOURCE_BRANCH_NAME"] ?? "";
  const stateToken = env["HUB_STATE_TOKEN"];
  if (isSaveBranch(branch) && stateToken) {
    try {
      const sha = env["CI_COMMIT_SHA"] ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
      const at = new Date().toISOString().replace(/\.\d+Z$/, "Z");
      recordRefusal({ url: `${server.replace(/\/+$/, "")}/${env["CI_PROJECT_PATH"]}.git`, token: stateToken, branch, mr: Number(env["CI_MERGE_REQUEST_IID"]), author, sha, at, findings: r.findings, ...(r.advisory ? { advisory: true } : {}) });
      console.log(r.advisory ? "hub-guard: recorded the warnings in hub-state" : `hub-guard: recorded the refusal in hub-state and deleted ${branch}, which closes the merge request`);
    } catch (e) {
      console.log(`hub-guard: could not record the ${r.advisory ? "warnings" : "refusal"}: ${(e as Error).message}`);
    }
  }
  if (!r.advisory) process.exit(1);
}

/** The plugin's view of the product-specs checkout the assistant works in. */
/** Records a stage event: queued on this machine, pushed to hub-state at once when the host answers, else at hub sync. */
function eventRecorder(root: string) {
  return (slug: string, e: Parameters<NonNullable<ToolContext["record"]>>[1]) => {
    queueEvent(root, { slug, ...e });
    try {
      const id = gitIdentity(root);
      flushEvents(root, { url: remoteUrl(root), author: { name: id.name || "hub", email: id.email || "hub@localhost" } });
    } catch {
      /* queued */
    }
  };
}

/**
 * Ctrl+C with a console session still open: the sessions end with the server, so the first press says so and a
 * second within five seconds stops it.
 */
function stopWithSessions(c: ReturnType<typeof consoleHandler>, stop: () => void) {
  let armed = 0;
  process.on("SIGINT", () => {
    const live = c.list().filter((s) => s.status === "running" || s.status === "waiting");
    if (!live.length || Date.now() - armed < 5000) return stop();
    armed = Date.now();
    console.log(`\n${live.length} console session${live.length === 1 ? " is" : "s are"} still open (${live.map((s) => s.command).join(", ")}). They end with the server: press Ctrl+C again within 5 seconds to stop.`);
  });
}

/** The readiness of this person's assistant, for the site: cached for a minute, as the checks take a few seconds. */
function readinessHandler(root: string, now?: () => string, pluginDirs?: string[]): ReadinessHandler {
  let cache: { at: number; key: string; value: Promise<Readiness> } | undefined;
  const opts = (user: string, assistant?: string) => {
    const open = openProject(root, now ? { now: now() } : {});
    const person = open.project?.roles.people.find((p) => p.user === user);
    if (!person) return undefined;
    return { root, open, person, ...(pluginDirs ? { pluginDirs } : {}), ...(assistant === "claude" || assistant === "codex" || assistant === "cursor" ? { assistant: assistant as "claude" | "codex" | "cursor" } : {}) };
  };
  return {
    async get(user, assistant, fresh) {
      const o = opts(user, assistant);
      if (!o) return { error: `${user} is not in roles.yaml` };
      const key = `${user} ${o.assistant ?? ""}`;
      if (!cache || fresh || cache.key !== key || Date.now() - cache.at > 60_000) cache = { at: Date.now(), key, value: readiness(o) };
      return cache.value;
    },
    async fix(user, id, assistant) {
      const o = opts(user, assistant);
      if (!o) return { ok: false, text: `${user} is not in roles.yaml` };
      cache = undefined;
      return applyFix(o, id);
    },
  };
}

function pluginContext(f: Record<string, string>): ToolContext {
  // The assistant starts the hub in the project, or passes the project folder in CLAUDE_PROJECT_DIR.
  const root = topLevel(process.env["CLAUDE_PROJECT_DIR"] ?? process.cwd());
  if (!root) throw new Error("The hub plugin runs inside the product-specs checkout.");
  const assistant = f["assistant"] === "codex" || f["assistant"] === "cursor" ? f["assistant"] : "claude";
  // A checkout without a remote (a demo, a first look) has nothing newer to take.
  const pulls = spawnSync("git", ["remote", "get-url", "origin"], { cwd: root }).status === 0 ? puller(root) : undefined;
  return {
    open: () => openProject(root),
    user: () => personOf(root, openProject(root).project?.roles),
    assistant,
    ...(pulls ? { refresh: async () => staleText(await pulls.pull(), "This answer") } : {}),
    record: eventRecorder(root),
    // The person's assistant and its tools, as hub tools reads them.
    tools: async (server) => {
      const open = openProject(root);
      const person = open.project?.roles.people.find((p) => p.user === personOf(root, open.project?.roles));
      if (!person) return "Nobody in roles.yaml matches this checkout: run your setup script again.";
      const r = await readiness({ root, open, person, assistant });
      return r.checks
        .filter((c) => !server || c.id === `mcp:${server}`)
        .map((c) => `${c.ok ? "✓" : c.ok === null ? "?" : "✗"} [${c.id}] ${c.label}: ${c.text}${c.ok ? "" : c.fix ? ` (fix: hub_tools_fix ${c.id})` : c.copy ? ` (${c.copy})` : ""}${c.purpose ? `. For: ${c.purpose}` : ""}`)
        .join("\n");
    },
    fixTool: async (id) => {
      const open = openProject(root);
      const person = open.project?.roles.people.find((p) => p.user === personOf(root, open.project?.roles));
      return person ? applyFix({ root, open, person, assistant }, id) : { ok: false, text: "Nobody in roles.yaml matches this checkout" };
    },
    saver: () => createSaver({ root, identity: gitIdentity(root), ...(() => {
      const config = openProject(root).project?.config;
      return config ? hostSaves(config) : {};
    })() }),
    now: () => new Date(),
  };
}

async function mcp(f: Record<string, string>) {
  const { StdioServerTransport } = await import("@modelcontextprotocol/server/stdio");
  await createHubMcp(pluginContext(f)).connect(new StdioServerTransport());
}

/** A hook of the assistant. session-start prints what the new session should know; it never fails the session. */
/**
 * The assistant's hooks. They never fail the session: a problem is swallowed. Each assistant wants its own answer:
 * Claude Code and Codex take plain text at session start, Cursor JSON; Codex's Stop must print nothing.
 */
/** Tells the local server that a console session works or waits; nothing when the session did not start there. */
async function consoleSignal(state: "working" | "waiting", conversation?: string) {
  const id = process.env["HUB_CONSOLE"], token = process.env["HUB_CONSOLE_TOKEN"], url = process.env["HUB_CONSOLE_URL"];
  if (!id || !token || !url?.startsWith("http://127.0.0.1:")) return;
  try {
    // With the assistant's id of the conversation, so Continue on the site picks this one.
    await fetch(`${url}/api/console/${id}/signal`, { method: "POST", headers: { "content-type": "application/json", "x-hub-console-token": token }, body: JSON.stringify({ state, ...(conversation ? { conversation } : {}) }), signal: AbortSignal.timeout(1500) });
  } catch {
    /* the server went away; the console guesses from the output instead */
  }
}

async function hook(f: Record<string, string>, event: string | undefined) {
  const assistant = f["assistant"] === "codex" || f["assistant"] === "cursor" ? f["assistant"] : "claude";
  if (event === "session-start") {
    let text: string;
    try {
      text = sessionContext(pluginContext(f));
    } catch (e) {
      text = `SDLC Hub: ${(e as Error).message}`;
    }
    console.log(assistant === "cursor" ? JSON.stringify({ additional_context: text }) : text);
    return;
  }
  let payload: Record<string, unknown> = {};
  try {
    payload = JSON.parse(await stdinText()) as Record<string, unknown>;
  } catch {
    /* no payload: the hook still signals the console */
  }
  // Started from the site's console: say exactly when the assistant waits for the person and when it works again.
  if (event === "prompt" || event === "stop" || event === "notify") {
    const conv = payload["session_id"] ?? payload["conversation_id"];
    await consoleSignal(event === "prompt" ? "working" : "waiting", typeof conv === "string" ? conv : undefined);
  }
  try {
    const roots = payload["workspace_roots"];
    const where = process.env["CLAUDE_PROJECT_DIR"] ?? process.env["CURSOR_PROJECT_DIR"] ?? (Array.isArray(roots) && typeof roots[0] === "string" ? roots[0] : String(payload["cwd"] ?? process.cwd()));
    const root = topLevel(where);
    if (root) {
      const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim();
      const store = { dir: join(resolve(root, common), "sdlc-hub", "usage") };
      const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
      // What the session works on: a typed hub command, or a hub tool.
      if (event === "prompt" || event === "tool") noteContext(store, payload, now);
      // What it used: the session's data since the last stop, kept on this machine until hub sync. Cursor keeps none.
      if (event === "stop" && assistant !== "cursor") {
        const opened = openProject(root);
        const person = opened.project?.roles.people.find((p) => p.user === personOf(root, opened.project?.roles));
        const steps = opened.project?.flow.steps ?? [];
        if (person) await collectUsage({ store, payload, person: { roles: person.roles, ...(person.team ? { team: person.team } : {}) }, roleOfStep: (id) => steps.find((x) => x.id === id)?.role, assistant, now });
      }
    }
  } catch {
    /* a hook never stops the assistant */
  }
  // Cursor's prompt hook answers whether the prompt goes on.
  if (event === "prompt" && assistant === "cursor") console.log(JSON.stringify({ continue: true }));
}

/** hub guard --github: in the hub-guard workflow (pull_request_target), on the pull request checked out as data. */
async function guardGitHub(f: Record<string, string>) {
  const env = process.env;
  const token = env["GITHUB_TOKEN"];
  if (!token || !env["GITHUB_EVENT_PATH"]) throw new Error("hub guard --github runs in the hub-guard workflow, with GITHUB_TOKEN set");
  const cwd = process.cwd();
  const rules = f["rules"] ?? "refs/remotes/origin/main";
  const event = JSON.parse(readFileSync(env["GITHUB_EVENT_PATH"], "utf8")) as Parameters<typeof pullRequestPeople>[2];
  const gh = new GitHub(token, env["GITHUB_API_URL"] ?? "https://api.github.com");
  const { author, pushers, branch, number } = await pullRequestPeople(gh, env, event);
  // Where the pull request leaves the target branch: its changes are judged from there.
  const base = execFileSync("git", ["merge-base", "HEAD", rules], { cwd, encoding: "utf8" }).trim();
  const r = guardRepo({ cwd, baseSha: base, rulesRef: rules, author, pushers });
  console.log(formatFindings(r, author, pushers));
  if (r.ok) return;
  // A save from the site: tell the person's site why, and close the pull request by deleting its branch.
  if (isSaveBranch(branch)) {
    try {
      const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
      const at = new Date().toISOString().replace(/\.\d+Z$/, "Z");
      recordRefusal({ url: `${env["GITHUB_SERVER_URL"] ?? "https://github.com"}/${env["GITHUB_REPOSITORY"]}.git`, token, tokenUser: "x-access-token", branch, mr: number, author, sha, at, findings: r.findings, ...(r.advisory ? { advisory: true } : {}) });
      // Unlike GitLab, GitHub leaves the pull request open when its branch goes.
      if (!r.advisory) await gh.closePull(...(env["GITHUB_REPOSITORY"]!.split("/") as [string, string]), number);
      console.log(r.advisory ? "hub-guard: recorded the warnings in hub-state" : `hub-guard: recorded the refusal in hub-state, deleted ${branch} and closed the pull request`);
    } catch (e) {
      console.log(`hub-guard: could not record the ${r.advisory ? "warnings" : "refusal"}: ${(e as Error).message}`);
    }
  }
  if (!r.advisory) process.exit(1);
}

async function stdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * hub fanout. In product-specs CI on GitLab: a merge request with the shared files in each team repository. With
 * --team <id> --specs <product-specs clone> --into <dir>, in a team repository's workflow on GitHub: the files on the
 * branch hub/fanout of that checkout, for the workflow to open the pull request.
 */
async function fanoutCommand(f: Record<string, string>) {
  if (f["into"] !== undefined) {
    const specsDir = f["specs"];
    if (!specsDir || !f["team"]) throw new Error("hub fanout --team <id> --specs <product-specs clone> --into <dir>");
    const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: specsDir, encoding: "utf8" }).trim();
    const r = fanoutInto({ specs: refSource(specsDir, "HEAD"), sha, team: f["team"], dir: f["into"] || ".", env: process.env });
    console.log(r.changed ? `hub-fanout: ${r.files} shared files on hub/fanout\nFANOUT_CHANGED=1` : "hub-fanout: nothing new for this team");
    return;
  }
  const server = f["server-url"] ?? process.env["CI_SERVER_URL"];
  if (!server) throw new Error("hub fanout runs in the product-specs pipeline on main (CI_SERVER_URL), or with --into in a team repository");
  const cwd = process.cwd();
  const sha = process.env["CI_COMMIT_SHA"] ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
  const r = fanoutPush({ specs: refSource(cwd, "HEAD"), sha, serverUrl: server, env: process.env });
  console.log(print(r.lines));
  if (!r.ok) process.exit(1);
}

/** hub recheck: in the pipeline (or workflow) on main after .hub/ changed, open merge requests run hub-guard again. */
async function recheckCommand(f: Record<string, string>) {
  const env = process.env;
  if (f["github"] !== undefined) {
    const [owner, repo] = (env["GITHUB_REPOSITORY"] ?? "").split("/");
    if (!env["GITHUB_TOKEN"] || !owner || !repo) throw new Error("hub recheck --github runs in the hub-recheck workflow, with GITHUB_TOKEN set");
    const r = await recheckGitHub({ gh: new GitHub(env["GITHUB_TOKEN"], env["GITHUB_API_URL"] ?? "https://api.github.com"), owner, repo });
    console.log(print(r.lines));
    return;
  }
  const token = env["HUB_RECHECK_TOKEN"];
  const server = f["server-url"] ?? env["HUB_GIT_URL"] ?? env["CI_SERVER_URL"];
  if (!token || !server || !env["CI_PROJECT_ID"]) throw new Error("hub recheck runs in the pipeline on main of product-specs, with HUB_RECHECK_TOKEN set");
  const r = await recheckGitLab({ gl: new GitLab(server, token), project: env["CI_PROJECT_ID"], target: env["CI_DEFAULT_BRANCH"] ?? "main" });
  console.log(print(r.lines));
}

/** hub notify: in the pipeline (or workflow) on main, what changed since the last run goes to the team's messenger. */
async function notifyCommand(f: Record<string, string>) {
  const env = process.env;
  const github = f["github"] !== undefined;
  const token = github ? env["GITHUB_TOKEN"] : env["HUB_STATE_TOKEN"];
  const server = github ? (env["GITHUB_SERVER_URL"] ?? "https://github.com") : (f["server-url"] ?? env["HUB_GIT_URL"] ?? env["CI_SERVER_URL"]);
  const repo = github ? env["GITHUB_REPOSITORY"] : env["CI_PROJECT_PATH"];
  if (!token || !server || !repo) throw new Error(`hub notify runs in the pipeline on main of product-specs, with ${github ? "GITHUB_TOKEN" : "HUB_STATE_TOKEN"} set`);
  const opened = openProject(process.cwd());
  if (!opened.project) throw new Error(".hub/ does not load");
  const r = await notify({
    project: opened.project,
    view: opened.view,
    env,
    write: (state) => void writeHubState({ url: `${server.replace(/\/+$/, "")}/${repo}.git`, env: tokenEnv(token, env, github ? "x-access-token" : "oauth2"), message: "hub-notify: what the messenger was told", edit: notifyStateEdit(state) }),
  });
  console.log(print(r.lines));
  if (!r.ok) process.exit(1);
}

/**
 * hub server-check <server> [--feature <slug>]: at the start of a team's deploy job, beside a clone of product-specs. It
 * stops the job when another feature holds the server. The feature is the branch's (feat/<slug>) unless named.
 */
async function serverCheckCommand(f: Record<string, string>, server: string | undefined) {
  if (!server || server.startsWith("--")) throw new Error("hub server-check <server> [--feature <slug>] [--specs <product-specs clone>]");
  const root = f["specs"] ?? resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const opened = openProject(root);
  if (!opened.project) throw new Error(`.hub/ does not load in ${root}`);
  const env = process.env;
  const branch = env["CI_COMMIT_REF_NAME"] ?? env["GITHUB_HEAD_REF"]?.trim() ?? "";
  const feature = f["feature"] ?? /^feat\/([a-z0-9][a-z0-9-]*)$/.exec(branch || (env["GITHUB_REF_NAME"] ?? ""))?.[1];
  const r = deployCheck(opened.view.specs, opened.project.config, server, feature);
  console.log(`${r.ok ? "\u2713" : "\u2717"} ${r.text}`);
  if (!r.ok) process.exit(1);
}

/** hub connect-teams: the team steps of install, for a team the admin added on Settings. */
async function connectTeamsCommand() {
  const root = topLevel(process.cwd());
  if (!root) throw new Error("Run hub connect-teams in your clone of product-specs.");
  const r = await connectTeams({ root });
  console.log(print(r.lines));
  if (!r.ok) process.exit(1);
}

/** hub script --user <u> [--shell bash|powershell]: a person's setup script, as the Team page gives it. */
async function scriptCommand(f: Record<string, string>) {
  const root = topLevel(process.cwd());
  if (!root) throw new Error("Run hub script in your clone of product-specs.");
  const opened = openProject(root);
  if (!opened.project) throw new Error(".hub/ does not load");
  const person = opened.project.roles.people.find((p) => p.user === f["user"]);
  if (!person) throw new Error(`hub script --user <username>: ${f["user"] ? `${f["user"]} is not in roles.yaml` : "name the person"}`);
  const shell = f["shell"] === "powershell" ? "powershell" : "bash";
  const hub = opened.view.specs.read("hub/cli.js");
  const release = hub === undefined ? "none" : createHash("sha256").update(hub).digest("hex").slice(0, 12);
  const by = personOf(root, opened.project.roles) ?? "admin";
  process.stdout.write(setupScript({ config: opened.project.config, person, shell, release, date: new Date().toISOString().slice(0, 10), by }));
}

/** hub uninstall: the admin removes the hub from product-specs; the documents stay. */
async function uninstallCommand() {
  const root = topLevel(process.cwd());
  if (!root) throw new Error("Run hub uninstall in your clone of product-specs.");
  const r = await uninstall({ root });
  console.log(print(r.lines));
  if (!r.ok) process.exit(1);
}

/** hub upgrade: the admin proposes this hub's files for product-specs, as one merge request. */
async function upgradeCommand() {
  const root = topLevel(process.cwd());
  if (!root) throw new Error("Run hub upgrade in your clone of product-specs.");
  const r = await upgrade({ root, bundle: readFileSync(fileURLToPath(import.meta.url), "utf8") });
  console.log(print(r.lines));
  if (!r.ok) process.exit(1);
}

/** hub usage rekey: encrypt every usage record again to the readers roles.yaml names now. */
async function usageCommand(sub: string | undefined) {
  if (sub !== "rekey") throw new Error("hub usage rekey: encrypt the usage records again, after a PM or an admin changed");
  const root = topLevel(process.cwd());
  if (!root) throw new Error("Run hub usage rekey in your clone of product-specs.");
  const r = await rekey({ root });
  console.log(print(r.lines));
  if (!r.ok) process.exit(1);
}

async function syncCommand() {
  const root = topLevel(process.cwd());
  if (!root) throw new Error("Run hub sync in your clone of product-specs.");
  const r = await sync({ root });
  console.log(print(r.lines));
  if (r.again) process.exit(spawnSync(process.execPath, [join(root, "hub/cli.js"), "sync"], { cwd: root, stdio: "inherit", env: { ...process.env, HUB_SYNC_AGAIN: "1" } }).status ?? 1);
  if (!r.ok) process.exit(1);
}

async function setupCommand(f: Record<string, string>) {
  const root = topLevel(process.cwd());
  if (!root) throw new Error("Run hub setup in your clone of product-specs; the setup script does this for you.");
  if (!f["user"] || !f["roles"]) throw new Error("Give --user <username> and --roles <role ...>; the setup script does this for you.");
  const r = await personSetup({ root, user: f["user"], roles: f["roles"].split(/[ ,]+/).filter(Boolean), assistant: f["assistant"] ?? "claude", ...(f["release"] ? { release: f["release"] } : {}) });
  console.log(print(r.lines));
  if (!r.ok) process.exit(1);
}

async function doctorCommand() {
  const root = topLevel(process.cwd());
  if (!root) throw new Error("Run hub doctor in your clone of product-specs.");
  const r = doctor(root);
  // The assistant, the engine and the MCP servers of the person's roles, from the assistant's own CLI.
  const opened = openProject(root);
  const person = opened.project?.roles.people.find((p) => p.user === personOf(root, opened.project?.roles));
  if (person) r.lines.push(...readinessLines(await readiness({ root, open: opened, person })));
  console.log(print(r.lines));
  if (!r.lines.every((l) => l.ok || l.blocking === false)) process.exit(1);
}

async function toolsCommand(f: Record<string, string>) {
  const root = topLevel(process.cwd());
  if (!root) throw new Error("Run hub tools in your clone of product-specs.");
  const opened = openProject(root);
  const person = opened.project?.roles.people.find((p) => p.user === personOf(root, opened.project?.roles));
  if (!person) throw new Error("Nobody in roles.yaml matches this checkout: run your setup script again.");
  const a = f["assistant"];
  const o = { root, open: opened, person, ...(a === "claude" || a === "codex" || a === "cursor" ? { assistant: a as "claude" | "codex" | "cursor" } : {}) };
  if (f["fix"]) {
    const r = await applyFix(o, f["fix"]);
    console.log(`${r.ok ? "✓" : "✗"} ${r.text}`);
    if (!r.ok) process.exit(1);
    return;
  }
  const r = await readiness(o);
  console.log(f["json"] ? JSON.stringify(r, null, 2) : print(r.checks.map((c) => ({ ok: c.ok === true, blocking: c.blocks === "all", text: `${c.label}: ${c.text}${c.ok ? "" : c.fix ? ` (fix: node hub/cli.js tools --fix ${c.id})` : c.copy ? ` (${c.copy})` : ""}` }))));
}

/** The site's "Run on this computer": `hub test` in a process of its own, so that the site goes on answering. */
function testsHere(root: string) {
  return (o: { slug: string; team: string; server?: string }) =>
    new Promise<{ ok: boolean; text: string }>((done) => {
      const args = [...process.execArgv, fileURLToPath(import.meta.url), "test", o.slug, "--team", o.team, ...(o.server ? ["--server", o.server] : [])];
      const child = execFile(process.execPath, args, { cwd: root, timeout: 30 * 60_000, maxBuffer: 64 * 1024 * 1024 }, (e, out, err) => {
        // The end of the output: the tests' own last lines, then what the hub recorded.
        const text = `${out}\n${err}`.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").trim().split("\n").slice(-40).join("\n");
        done({ ok: !e && !/^\S* *\S+: failed/m.test(text), text: text || (e ? "The tests did not start" : "Done") });
      });
      child.stdin?.end();
    });
}

async function testCommand(f: Record<string, string>, slug: string | undefined) {
  const root = topLevel(process.cwd());
  if (!root) throw new Error("Run hub test in your clone of product-specs.");
  if (!slug || slug.startsWith("--")) throw new Error("Name the feature: hub test <slug> [--team <id>] [--server <name>]");
  const r = localTests({ root, slug, ...(f["team"] ? { team: f["team"] } : {}), ...(f["server"] ? { server: f["server"] } : {}) });
  console.log(print(r.lines));
  if (!r.ok) process.exit(1);
}

const [command, ...rest] = process.argv.slice(2);
const run = command === "serve" ? serve : command === "demo" ? demo : command === "init" ? init : command === "report" ? reportCommand : command === "guard" ? guardCommand : command === "mcp" ? mcp : command === "setup" ? setupCommand : command === "sync" ? syncCommand : command === "usage" ? () => usageCommand(rest[0]) : command === "upgrade" ? upgradeCommand : command === "fanout" ? fanoutCommand : command === "connect-teams" ? connectTeamsCommand : command === "recheck" ? recheckCommand : command === "notify" ? notifyCommand : command === "server-check" ? (f: Record<string, string>) => serverCheckCommand(f, rest[0]) : command === "uninstall" ? uninstallCommand : command === "script" ? scriptCommand : command === "test" ? (f: Record<string, string>) => testCommand(f, rest[0]) : command === "doctor" ? doctorCommand : command === "tools" ? toolsCommand : command === "hook" ? (f: Record<string, string>) => hook(flags(rest.slice(1)), rest[0]) : undefined;
if (!run) {
  console.log(HELP);
  process.exit(command && command !== "help" && command !== "--help" ? 1 : 0);
}
run!(flags(rest)).catch((e) => {
  console.error(String(e instanceof Error ? e.message : e));
  process.exit(1);
});
