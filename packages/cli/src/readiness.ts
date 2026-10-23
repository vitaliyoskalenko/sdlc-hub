// Whether this person's assistant is ready for the hub, before the console starts it: the assistant's CLI and its
// sign-in, the hub's plugin, what the engine needs in that assistant (the adapter's `requires:`), and the MCP servers
// of the person's roles (config.yaml `mcp:`). Each check says what is wrong in a sentence and how to put it right: a
// command the person runs themself (installing the CLI, signing in), or a fix the hub runs on their word (adding a
// plugin or a server). The fixes are computed here from the project's files, never taken from a page.
//
// Read from the assistants' own CLIs, checked with Claude Code 2.1.301 and Cursor CLI 2026.10.14:
// `claude plugin list --json` lists a local-scope plugin with its projectPath; `claude mcp get <name>` exits 1 for a
// server it does not have and prints "Status: ! Needs authentication" for one not signed in to; `claude auth status`
// prints JSON with loggedIn; `cursor-agent status` prints "Not logged in". Cursor's CLI has no command that adds a
// server, so the hub adds it to ~/.cursor/mcp.json. Codex was not installed here: its commands are from its docs.

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { ASSISTANT_INFO, hubCommand, mcpAddCommand, mcpFor, mcpName, mcpSignIn, withCursorMcp, type AssistantId, type Person } from "@sdlc-hub/core";
import type { OpenProject } from "@sdlc-hub/git";
import { claudeSetupCommands, MARKETPLACE, PLUGIN } from "@sdlc-hub/plugin/files";
import { readSeen } from "@sdlc-hub/plugin/seen";
import { assistantEnv } from "./assistant-env.ts";


export type CheckKind = "assistant" | "signin" | "plugin" | "engine" | "mcp";

export interface ReadyCheck {
  /** assistant, signin, plugin, engine, or mcp:<server>. */
  id: string;
  kind: CheckKind;
  label: string;
  /** null: the hub cannot tell. */
  ok: boolean | null;
  text: string;
  /** What it stops when it is not ok: every console run, the engine's stages only, or nothing. */
  blocks: "all" | "stages" | "none";
  /** A fix the hub runs when the person asks (the label of its button). */
  fix?: string;
  /** A command the person runs themself, to copy. */
  copy?: string;
  /** For a server: what it is for, and the hub command that signs in to it in the person's assistant. */
  purpose?: string;
  connect?: string;
}

export interface Readiness {
  assistant: AssistantId;
  name: string;
  checks: ReadyCheck[];
  at: string;
}

export type AsyncRun = (cmd: string, args: string[], cwd: string, timeoutMs?: number) => Promise<{ status: number; out: string }>;

export const runAsync: AsyncRun = (cmd, args, cwd, timeoutMs = 20_000) =>
  new Promise((done) => {
    const child = execFile(cmd, args, { cwd, encoding: "utf8", timeout: timeoutMs, env: { ...assistantEnv(), GIT_TERMINAL_PROMPT: "0" }, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : 127) : 0;
      done({ status: code, out: `${stdout ?? ""}${stderr ?? ""}`.trim() });
    });
    // Nothing is typed in: a CLI that would wait for input gets its end at once.
    child.stdin?.end();
  });

export interface ReadinessOptions {
  root: string;
  open: OpenProject;
  person: Person;
  /** The assistant to check; the person's own by default. */
  assistant?: AssistantId;
  run?: AsyncRun;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  now?: () => Date;
  /** Plugin folders Claude Code in the console loads with --plugin-dir: a plugin there counts as installed. */
  pluginDirs?: string[];
}

/** The name in a plugin folder's .claude-plugin/plugin.json, if it is one. */
function pluginName(dir: string): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(dir, ".claude-plugin/plugin.json"), "utf8")) as { name?: string }).name;
  } catch {
    return undefined;
  }
}

/** A program on PATH, as the shell would find it. */
export function findBin(bins: string[], env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): string | undefined {
  const exts = platform === "win32" ? (env["PATHEXT"] ?? ".EXE;.CMD;.BAT").split(";") : [""];
  for (const bin of bins)
    for (const dir of (env["PATH"] ?? "").split(delimiter).filter(Boolean))
      for (const ext of exts) {
        for (const p of [join(dir, bin + ext.toLowerCase()), join(dir, bin + ext)]) if (existsSync(p)) return p;
      }
  return undefined;
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return p;
  }
};

interface ClaudePlugin {
  id: string;
  enabled?: boolean;
  scope?: string;
  projectPath?: string;
}

/** The skill folders Codex and Cursor read, in the checkout and in the person's home. */
const skillDirs = (root: string, home: string) => [".agents/skills", ".cursor/skills", ".codex/skills"].flatMap((d) => [join(root, d), join(home, d)]);

export async function readiness(o: ReadinessOptions): Promise<Readiness> {
  const env = o.env ?? process.env;
  const platform = o.platform ?? process.platform;
  const home = o.home ?? homedir();
  const run = o.run ?? runAsync;
  const project = o.open.project!;
  const assistant = o.assistant ?? (o.person.assistant as AssistantId | undefined) ?? "claude";
  const info = ASSISTANT_INFO[assistant];
  const at = (o.now ?? (() => new Date()))().toISOString();
  const checks: ReadyCheck[] = [];
  const done = (): Readiness => ({ assistant, name: info.name, checks, at });

  const bin = findBin(info.bins, env, platform);
  if (!bin) {
    checks.push({ id: "assistant", kind: "assistant", label: info.name, ok: false, blocks: "all", text: `${info.name} is not installed on this machine (${info.bins.join(" or ")} is not on PATH). Install it, then check again.`, copy: platform === "win32" ? info.install.ps : info.install.bash });
    return done();
  }
  // The version, the sign-in and Claude Code's plugins, asked at once.
  const asked = Promise.all([
    run(bin, ["--version"], o.root, 10_000),
    run(bin, assistant === "claude" ? ["auth", "status"] : assistant === "cursor" ? ["status"] : ["login", "status"], o.root, 10_000),
    assistant === "claude" ? run(bin, ["plugin", "list", "--json"], o.root, 20_000) : Promise.resolve(undefined),
  ]);
  const [v, auth, pluginList] = await asked;
  const version = v.out.split("\n")[0]?.trim();
  checks.push({ id: "assistant", kind: "assistant", label: info.name, ok: true, blocks: "all", text: `${info.name}${version ? ` ${version}` : ""}` });

  // Signed in to the assistant itself. It asks on its own when it starts, so this never stops the console.
  if (assistant === "claude") {
    const r = auth;
    let logged: boolean | null = null;
    try {
      logged = (JSON.parse(r.out) as { loggedIn?: boolean }).loggedIn === true;
    } catch {
      /* an older Claude Code: it asks when it starts */
    }
    checks.push({ id: "signin", kind: "signin", label: "Signed in", ok: logged, blocks: "none", text: logged ? "You are signed in to Claude Code" : logged === false ? "You are not signed in to Claude Code: it asks when it starts, or sign in now" : "Claude Code did not say whether you are signed in", ...(logged ? {} : { copy: "claude auth login" }) });
  } else if (assistant === "cursor") {
    const r = auth;
    const out = /not logged in/i.test(r.out);
    checks.push({ id: "signin", kind: "signin", label: "Signed in", ok: r.status === 0 && !out, blocks: "none", text: out || r.status !== 0 ? "You are not signed in to Cursor" : "You are signed in to Cursor", ...(out || r.status !== 0 ? { copy: "cursor-agent login" } : {}) });
  } else {
    const r = auth;
    checks.push({ id: "signin", kind: "signin", label: "Signed in", ok: r.status === 0, blocks: "none", text: r.status === 0 ? "You are signed in to Codex" : "You are not signed in to Codex", ...(r.status === 0 ? {} : { copy: "codex login" }) });
  }

  // Claude Code's plugins, for this checkout: a local-scope one counts only for its own project.
  let plugins: ClaudePlugin[] | undefined;
  if (pluginList) {
    try {
      plugins = JSON.parse(pluginList.out) as ClaudePlugin[];
    } catch {
      plugins = undefined;
    }
  }
  const here = real(o.root);
  const loaded = new Set((o.pluginDirs ?? []).map(pluginName).filter((n): n is string => !!n));
  const hasPlugin = (id: string): boolean | null => {
    // A plugin id is name@marketplace; one loaded with --plugin-dir has no marketplace.
    if (loaded.has(id.split("@")[0]!)) return true;
    if (!plugins) return null;
    return plugins.some((p) => p.id === id && p.enabled !== false && (p.scope === "user" || !p.projectPath || real(p.projectPath) === here));
  };

  if (assistant === "claude") {
    const has = hasPlugin(`${PLUGIN}@${MARKETPLACE}`);
    checks.push({ id: "plugin", kind: "plugin", label: "The hub's commands", ok: has, blocks: "all", text: has ? "Claude Code has the hub's plugin in this checkout" : has === false ? "Claude Code does not have the hub's plugin in this checkout, so /hub: commands are unknown to it" : "Could not read Claude Code's plugins", ...(has ? {} : { fix: "Install the hub's plugin" }) });
  } else {
    const config = assistant === "codex" ? ".codex/config.toml" : ".cursor/mcp.json";
    const ok = existsSync(join(o.root, config)) && existsSync(join(o.root, ".agents/skills/hub-next/SKILL.md"));
    checks.push({ id: "plugin", kind: "plugin", label: "The hub's commands", ok, blocks: "all", text: ok ? `${info.name} reads the hub's commands and MCP server from this checkout` : `The hub's files for ${info.name} are missing (${config}, .agents/skills): ask the admin to turn ${info.name} on in Settings` });
  }

  // What the engine needs in this assistant: its stage commands fail without it.
  const need = project.engine.requires?.[assistant];
  if (need) {
    const [kind, what] = [need.check.slice(0, need.check.indexOf(":")), need.check.slice(need.check.indexOf(":") + 1)];
    const ok =
      kind === "plugin" ? hasPlugin(what) : kind === "skill" ? skillDirs(o.root, home).some((d) => existsSync(join(d, what, "SKILL.md"))) : existsSync(join(o.root, what));
    const label = `${project.engine.source} ${project.engine.version}`;
    checks.push({
      id: "engine",
      kind: "engine",
      label,
      ok,
      blocks: "stages",
      text: ok ? `${info.name} has ${label}, the engine of every stage` : ok === false ? `${info.name} does not have ${label} (${need.check}), so the stages cannot run` : `Could not tell whether ${info.name} has ${label}`,
      ...(ok ? {} : need.install ? { fix: `Install ${project.engine.id}` } : need.hint ? { copy: need.hint } : {}),
    });
  }

  // The MCP servers of the person's roles, read side by side: Claude Code checks each server as it answers.
  const seen = readSeen(o.root)[assistant] ?? {};
  const servers = await Promise.all(mcpFor(project.config, o.person).map(async ([id, s]): Promise<ReadyCheck> => {
    const name = mcpName(id);
    const base = { id: `mcp:${id}`, kind: "mcp" as const, label: name, blocks: "none" as const, ...(s.purpose ? { purpose: s.purpose } : {}), connect: hubCommand(assistant, "connect", id) };
    let has: boolean | null;
    let signed: boolean | null = null;
    if (assistant === "claude") {
      const r = await run(bin, ["mcp", "get", id], o.root, 20_000);
      has = r.status === 0;
      if (has) signed = /needs authentication|failed/i.test(r.out) ? false : /connected/i.test(r.out) ? true : null;
    } else if (assistant === "codex") {
      const toml = [join(home, ".codex/config.toml"), join(o.root, ".codex/config.toml")].map((f) => (existsSync(f) ? readFileSync(f, "utf8") : "")).join("\n");
      has = new RegExp(`^\\[mcp_servers\\.(${id}|"${id}")\\]`, "m").test(toml);
    } else {
      has = [join(home, ".cursor/mcp.json"), join(o.root, ".cursor/mcp.json")].some((f) => {
        try {
          return existsSync(f) && !!(JSON.parse(readFileSync(f, "utf8")) as { mcpServers?: Record<string, unknown> }).mcpServers?.[id];
        } catch {
          return false;
        }
      });
    }
    if (signed === null && has && seen[id]) signed = seen[id]!.ok;
    if (!has) return { ...base, ok: false, text: `${name} is not added to ${info.name}`, fix: `Add ${name}` };
    if (signed === false) return { ...base, ok: false, text: `${name} is added, and waits for you to sign in`, copy: mcpSignIn(assistant, id) };
    return { ...base, ok: signed, text: signed ? `${name} works in ${info.name}` : `${name} is added; sign in to it from ${info.name} if it asks` };
  }));
  checks.push(...servers);
  return done();
}

/** Runs the fix of one check, as readiness computed it; never a command from elsewhere. */
export async function applyFix(o: ReadinessOptions, id: string): Promise<{ ok: boolean; text: string }> {
  const r = await readiness(o);
  const check = r.checks.find((c) => c.id === id);
  if (!check) return { ok: false, text: `There is no check ${id}` };
  if (check.ok) return { ok: true, text: `${check.label}: nothing to fix` };
  if (!check.fix) return { ok: false, text: check.copy ? `Run this yourself: ${check.copy}` : `${check.label} has no fix the hub can run` };
  const run = o.run ?? runAsync;
  const project = o.open.project!;
  const commands: string[][] = [];
  if (check.kind === "plugin") commands.push(...claudeSetupCommands(o.root));
  else if (check.kind === "engine") commands.push(project.engine.requires![r.assistant]!.install!);
  else if (check.kind === "mcp") {
    const sid = id.slice("mcp:".length);
    const server = project.config.mcp![sid]!;
    const add = mcpAddCommand(r.assistant, sid, server);
    if (add) commands.push(add);
    else {
      const file = join(o.home ?? homedir(), ".cursor/mcp.json");
      try {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, withCursorMcp(existsSync(file) ? readFileSync(file, "utf8") : null, sid, server));
      } catch (e) {
        return { ok: false, text: `Could not add ${check.label} to ${file}: ${(e as Error).message}` };
      }
      return { ok: true, text: `Added ${check.label} to ${file}. Sign in: ${mcpSignIn(r.assistant, sid)}` };
    }
  }
  const bin = findBin(ASSISTANT_INFO[r.assistant].bins, o.env ?? process.env, o.platform ?? process.platform) ?? ASSISTANT_INFO[r.assistant].bins[0]!;
  for (const [cmd, ...args] of commands) {
    const x = await run(cmd === ASSISTANT_INFO[r.assistant].bins[0] ? bin : cmd!, args, o.root, 120_000);
    if (x.status !== 0) return { ok: false, text: `${[cmd, ...args].join(" ")} failed: ${x.out.split("\n").at(-1) ?? ""}` };
  }
  return { ok: true, text: check.kind === "mcp" ? `Added ${check.label}. Sign in: ${mcpSignIn(r.assistant, id.slice(4))}` : `Done: ${check.fix}` };
}

/** Readiness as lines for hub doctor and hub tools, the hub's plugin left to doctor's own line. */
export const readinessLines = (r: Readiness) =>
  r.checks
    .filter((c) => c.kind !== "plugin")
    .map((c) => ({ ok: c.ok === true, blocking: c.kind === "assistant", text: `${c.text}${c.ok ? "" : c.fix ? ` (fix: node hub/cli.js tools --fix ${c.id})` : c.copy ? `: ${c.copy}` : ""}` }));
