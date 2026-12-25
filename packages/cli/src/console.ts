// The console: the person's own assistant (Claude Code, Codex or Cursor CLI), started from the site with the command
// they clicked, in the product-specs checkout, interactively, as if they had typed it. On macOS and Linux it runs in a
// pseudo-terminal that Python's standard pty module opens, so the hub stays one file without native modules; the page
// shows it with xterm.js. On Windows, and where there is no python3, it opens in the system's own terminal instead.
// Only the hub's own commands start it, or an engine stage the hub hands this person in their clone of a team
// repository (engineRun says which), and a session lives as long as the server, whether a page shows it or not.

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { StringDecoder } from "node:string_decoder";
import { ASSISTANT_INFO } from "@sdlc-hub/core";
import type { ConsoleHandler, ConsoleSession } from "@sdlc-hub/server";
import { assistantEnv } from "./assistant-env.ts";


export type Assistant = "claude" | "codex" | "cursor";

/**
 * The assistant's programs and how it writes the hub's commands; how it continues its last conversation in a folder,
 * and one it names (the id its hooks send).
 */
const ASSISTANT: Record<Assistant, { bins: string[]; name: string; prefix: string; resume: string[]; resumeId: (id: string) => string[] }> = {
  claude: { bins: ASSISTANT_INFO.claude.bins, name: "Claude Code", prefix: "/hub:", resume: ["--continue"], resumeId: (id) => ["--resume", id] },
  codex: { bins: ASSISTANT_INFO.codex.bins, name: "Codex", prefix: "$hub-", resume: ["resume", "--last"], resumeId: (id) => ["resume", id] },
  cursor: { bins: ASSISTANT_INFO.cursor.bins, name: "Cursor CLI", prefix: "/hub-", resume: ["--continue"], resumeId: (id) => ["--resume", id] },
};

/** The hub's commands, with their arguments: a slug, a step id, nothing typed in by hand (no "<reason>"). */
const VERBS = new Set(["start", "status", "next", "run", "new", "validate", "signoff", "return", "bug", "cases", "verify", "test", "decide", "release", "sync", "doctor", "connect", "adopt", "copy"]);

/** The feature a hub command is about, for the way back to it once the session ends. */
export function commandSlug(command: string): string | undefined {
  const [verb, ...args] = command.replace(/^(\/hub:|\$hub-|\/hub-)/, "").split(" ");
  if (!verb || !args.length) return undefined;
  // run, signoff, return: the step, then the slug; the others name the slug first.
  return ["run", "signoff", "return"].includes(verb) ? args[1] : ["next", "new", "validate", "bug", "cases", "verify", "test", "decide", "release", "status", "copy"].includes(verb) ? args[0] : undefined;
}

/** An engine stage the hub hands this person, in their clone of a team repository; or why not. */
export type EngineRun = (assistant: Assistant, command: string) => { cwd: string; slug: string; where: string } | { error: string } | undefined;
const ARGS = /^[a-z0-9][a-z0-9 -]*$/;

/** Whether a command is one of the hub's for this assistant, and fit to run as it is. */
export function consoleCommand(assistant: Assistant, command: string): string | undefined {
  const a = ASSISTANT[assistant];
  if (!command.startsWith(a.prefix)) return undefined;
  const [verb, ...rest] = command.slice(a.prefix.length).split(" ");
  if (!verb || !VERBS.has(verb)) return undefined;
  const args = rest.join(" ");
  return args === "" || ARGS.test(args) ? command : undefined;
}

/**
 * A pseudo-terminal relay in Python's standard library: argv is the size and the program; stdin goes to the terminal,
 * the terminal to stdout, and fd 3 takes "r <cols> <rows>" lines to resize it (the program gets SIGWINCH). When the
 * server goes away, its end of stdin closes and the program is hung up.
 */
const PTY = `import os,sys,pty,fcntl,termios,struct,select,signal
c,r=int(sys.argv[1]),int(sys.argv[2])
pid,fd=pty.fork()
if pid==0:
    os.execvp(sys.argv[3],sys.argv[3:])
def size(c,r):
    fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack("HHHH",r,c,0,0))
size(c,r)
buf=b""
watch=[fd,0,3]
while True:
    try:
        ready,_,_=select.select(watch,[],[])
    except InterruptedError:
        continue
    if fd in ready:
        try:
            d=os.read(fd,65536)
        except OSError:
            d=b""
        if not d:
            break
        os.write(1,d)
    if 0 in ready:
        d=os.read(0,65536)
        if d:
            os.write(fd,d)
        else:
            # The server went away: hang up, as a terminal window that closes does.
            os.kill(pid,signal.SIGHUP)
            watch.remove(0)
    if 3 in ready:
        d=os.read(3,4096)
        if not d:
            watch.remove(3)
        buf+=d
        while b"\\n" in buf:
            l,buf=buf.split(b"\\n",1)
            p=l.split()
            if len(p)==3 and p[0]==b"r":
                size(int(p[1]),int(p[2]))
_,s=os.waitpid(pid,0)
sys.exit(os.waitstatus_to_exitcode(s) if hasattr(os,"waitstatus_to_exitcode") else s>>8)
`;

/** The first of these programs on PATH. */
const firstOnPath = (bins: string[], env: NodeJS.ProcessEnv) => bins.map((b) => onPath(b, env)).find(Boolean);

/** A program on PATH, as the shell would find it. */
function onPath(bin: string, env: NodeJS.ProcessEnv): string | undefined {
  const exts = process.platform === "win32" ? (env["PATHEXT"] ?? ".EXE;.CMD;.BAT").split(";") : [""];
  for (const dir of (env["PATH"] ?? "").split(delimiter).filter(Boolean))
    for (const ext of exts) {
      const p = join(dir, bin + ext.toLowerCase());
      if (existsSync(p)) return p;
      if (ext && existsSync(join(dir, bin + ext))) return join(dir, bin + ext);
    }
  return undefined;
}

/** How long the output stays quiet before the session counts as waiting for the person. */
const QUIET_MS = 4000;
/** The output a page gets when it opens a session again. */
const KEEP = 256 * 1024;

interface Live {
  s: ConsoleSession;
  /** The secret the assistant's hooks send back with a signal. */
  token: string;
  /** Its hooks said when it works and waits: the output's quiet no longer counts. */
  signalled?: boolean;
  proc?: ChildProcess;
  /** Where the assistant runs: product-specs, or the clone of a team repository. */
  cwd: string;
  out: string;
  listeners: Set<(chunk: string) => void>;
  quiet?: NodeJS.Timeout;
}

export interface ConsoleOptions {
  /** The product-specs checkout, where the assistant starts. */
  root: string;
  /** The assistants the project turned on (config.yaml). */
  assistants: () => Assistant[];
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** How long quiet output means "waiting for you"; for tests. */
  quietMs?: number;
  /** Plugin folders Claude Code loads with --plugin-dir, as `hub serve --plugin-dir` names them; for a checkout whose
   * Claude Code does not have the hub's plugin installed (the e2e cycle). */
  claudePluginDirs?: string[];
  /** An engine stage in a team's clone: checked against the gate and the person's role, by the caller. */
  engineRun?: EngineRun;
  /** The team repositories with a clone beside product-specs. */
  clones?: () => Record<string, boolean>;
}

export function consoleHandler(o: ConsoleOptions): ConsoleHandler {
  // Without the markers of a Claude Code session the hub may run in: the assistant is the person's own, not its child.
  const env = assistantEnv(o.env ?? process.env);
  const platform = o.platform ?? process.platform;
  const python = platform === "win32" ? undefined : onPath("python3", env);
  const sessions = new Map<string, Live>();
  const changed = new Set<(all: ConsoleSession[]) => void>();
  const list = () => [...sessions.values()].map((l) => ({ ...l.s }));
  const tell = () => changed.forEach((f) => f(list()));
  const set = (l: Live, patch: Partial<ConsoleSession>) => {
    Object.assign(l.s, patch);
    tell();
  };

  const external = (l: Live, bin: string, command: string, cwd: string): string | undefined => {
    // The system's own terminal, in the checkout, with the assistant and the command.
    const quoted = `"${command}"`;
    try {
      if (platform === "win32") {
        const wt = onPath("wt", env);
        const child = wt
          ? spawn(wt, ["-d", cwd, bin, command], { detached: true, stdio: "ignore", env })
          : spawn("cmd.exe", ["/c", "start", "SDLC Hub", "/D", cwd, "cmd", "/k", bin, quoted], { detached: true, stdio: "ignore", env, windowsVerbatimArguments: true });
        child.unref();
      } else if (platform === "darwin") {
        const script = `tell application "Terminal" to do script "cd ${JSON.stringify(cwd).slice(1, -1)} && ${bin} '${command}'"`;
        spawn("osascript", ["-e", script, "-e", 'tell application "Terminal" to activate'], { detached: true, stdio: "ignore" }).unref();
      } else {
        const term = onPath("x-terminal-emulator", env) ?? onPath("gnome-terminal", env) ?? onPath("konsole", env);
        if (!term) return "No terminal program found (x-terminal-emulator, gnome-terminal or konsole), and no python3 for the console here.";
        spawn(term, term.endsWith("gnome-terminal") ? ["--working-directory", cwd, "--", bin, command] : ["-e", bin, command], { cwd, detached: true, stdio: "ignore", env }).unref();
      }
    } catch (e) {
      return `The system terminal did not start: ${e instanceof Error ? e.message : e}`;
    }
    set(l, { status: "external" });
    return undefined;
  };

  return {
    mode: () => (python ? { kind: "pty" } : { kind: "external", where: platform === "win32" ? "Windows Terminal" : platform === "darwin" ? "Terminal" : "your terminal" }),
    list,
    ...(o.clones ? { clones: o.clones } : {}),
    onChange(f) {
      changed.add(f);
      return () => changed.delete(f);
    },
    start(assistantName, command, { size, resume, resumeOf, serverUrl }) {
      const assistant = assistantName as Assistant;
      if (!ASSISTANT[assistant]) return { error: `There is no assistant ${assistantName}` };
      if (!o.assistants().includes(assistant)) return { error: `${ASSISTANT[assistant].name} is not turned on for this project (assistants in .hub/config.yaml)` };
      const a = ASSISTANT[assistant];
      // The session it continues: the same folder, and its conversation when the hooks named it.
      const before = resume && resumeOf ? sessions.get(resumeOf) : undefined;
      let cmd = consoleCommand(assistant, command);
      let cwd = o.root;
      let slug = cmd ? commandSlug(cmd) : undefined;
      let where: string | undefined;
      if (before) {
        cmd = before.s.command;
        cwd = before.cwd;
        slug = before.s.slug;
        where = before.s.where;
      } else if (!cmd) {
        const engine = o.engineRun?.(assistant, command);
        if (engine && "error" in engine) return engine;
        if (!engine) return { error: `The console runs the hub's own commands only, not "${command}"` };
        cmd = command;
        cwd = engine.cwd;
        slug = engine.slug;
        where = engine.where;
      }
      const bin = firstOnPath(a.bins, env);
      if (!bin) return { error: `${a.name} is not on this machine's PATH (${a.bins.join(" or ")}): install it, or copy the command` };
      const id = randomBytes(6).toString("hex");
      const l: Live = {
        s: { id, assistant, command: cmd, startedAt: new Date().toISOString(), status: "running", attention: false, ...(resume ? { resumed: true } : {}), ...(slug ? { slug } : {}), ...(where ? { where } : {}), ...(before?.s.conversation ? { conversation: before.s.conversation } : {}) },
        token: randomBytes(24).toString("hex"),
        out: "",
        listeners: new Set(),
        cwd,
      };
      sessions.set(id, l);
      if (!python) {
        const why = external(l, bin, cmd, cwd);
        if (why) {
          sessions.delete(id);
          return { error: why };
        }
        tell();
        return { session: { ...l.s } };
      }
      const cols = Math.max(20, Math.min(400, Math.round(size?.cols ?? 100)));
      const rows = Math.max(5, Math.min(200, Math.round(size?.rows ?? 30)));
      // A new conversation on the command, or one continued: the session's own when its hooks named it.
      const plugins = assistant === "claude" && cwd === o.root ? (o.claudePluginDirs ?? []).flatMap((d) => ["--plugin-dir", d]) : [];
      const args = [...plugins, ...(resume ? (before?.s.conversation ? a.resumeId(before.s.conversation) : a.resume) : [cmd])];
      const proc = spawn(python, ["-c", PTY, String(cols), String(rows), bin, ...args], {
        cwd,
        // The assistant's hooks (hub hook prompt, stop, notify) tell this server when it works and when it waits.
        env: { ...env, TERM: "xterm-256color", COLORTERM: "truecolor", HUB_CONSOLE: id, HUB_CONSOLE_TOKEN: l.token, HUB_CONSOLE_URL: serverUrl },
        stdio: ["pipe", "pipe", "pipe", "pipe"],
      });
      l.proc = proc;
      const quietAgain = () => {
        clearTimeout(l.quiet);
        // Quiet after output: the assistant finished its turn or asks something. Either way it waits for the person.
        // Once its hooks spoke, they say it exactly.
        if (l.signalled) return;
        l.quiet = setTimeout(() => l.s.status === "running" && set(l, { status: "waiting", attention: true }), o.quietMs ?? QUIET_MS);
      };
      // A character's bytes can come in two reads: each pipe keeps the unfinished end for the next one, or the terminal
      // gets U+FFFD, counts its columns wrong, and the assistant's redraws land on the wrong cells.
      const data = (decoder: StringDecoder) => (b: Buffer) => {
        const chunk = decoder.write(b);
        if (!chunk) return;
        l.out = (l.out + chunk).slice(-KEEP);
        l.listeners.forEach((f) => f(chunk));
        if (chunk.includes("\x07") && !l.s.attention && !l.signalled) set(l, { attention: true });
        if (l.s.status === "waiting" && !l.signalled) set(l, { status: "running" });
        quietAgain();
      };
      proc.stdout!.on("data", data(new StringDecoder("utf8")));
      proc.stderr!.on("data", data(new StringDecoder("utf8")));
      proc.on("exit", (code) => {
        clearTimeout(l.quiet);
        set(l, { status: "exited", exitCode: code ?? null, attention: true });
        l.listeners.forEach((f) => f(`\r\n\x1b[2m[${a.name} ended${code ? ` with code ${code}` : ""}]\x1b[0m\r\n`));
      });
      proc.on("error", (e) => {
        set(l, { status: "exited", exitCode: null, attention: true });
        l.listeners.forEach((f) => f(`\r\n[the console did not start: ${e.message}]\r\n`));
      });
      tell();
      return { session: { ...l.s } };
    },
    input(id, text) {
      const l = sessions.get(id);
      if (!l?.proc?.stdin?.writable) return false;
      l.proc.stdin.write(text);
      return true;
    },
    resize(id, cols, rows) {
      const l = sessions.get(id);
      const ctl = l?.proc?.stdio[3] as NodeJS.WritableStream | undefined;
      if (!ctl) return false;
      ctl.write(`r ${Math.max(20, Math.min(400, Math.round(cols)))} ${Math.max(5, Math.min(200, Math.round(rows)))}\n`);
      return true;
    },
    signal(id, token, state, conversation) {
      const l = sessions.get(id);
      if (!l || token.length !== l.token.length || !timingSafeEqual(Buffer.from(token), Buffer.from(l.token))) return false;
      if (conversation && l.s.conversation !== conversation) {
        l.s.conversation = conversation;
        if (state !== "waiting" && state !== "working") tell();
      }
      if (l.s.status === "exited") return true;
      l.signalled = true;
      clearTimeout(l.quiet);
      if (state === "waiting") set(l, { status: "waiting", attention: true });
      else if (state === "working") set(l, { status: "running", attention: false });
      return true;
    },
    seen(id) {
      const l = sessions.get(id);
      if (!l || !l.s.attention) return false;
      set(l, { attention: false });
      return true;
    },
    close(id) {
      const l = sessions.get(id);
      if (!l) return false;
      clearTimeout(l.quiet);
      l.proc?.kill("SIGTERM");
      sessions.delete(id);
      tell();
      return true;
    },
    subscribe(id, f) {
      const l = sessions.get(id);
      if (!l) return undefined;
      f(l.out);
      l.listeners.add(f);
      return () => l.listeners.delete(f);
    },
    stopAll() {
      for (const l of sessions.values()) l.proc?.kill("SIGTERM");
    },
  };
}
