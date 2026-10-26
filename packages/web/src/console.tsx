// The console: the person's own assistant, started from a command on the site, in a window over any page. Each command
// opens a tab; the window minimizes to an icon in the top bar, which lights up when a session waits for the person or
// ended, and a browser notification says so while the site is in the background. Sessions live on the server: closing
// the browser's tab leaves them running, and opening the site again shows them.

import { createContext, type ComponentChildren } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import type { FitAddon } from "@xterm/addon-fit";
import { api, consoleApi, onChanges, type Assistant, type ConsoleMode, type ConsoleSession, type Readiness } from "./api.ts";
import { notifyIfOn } from "./attention.tsx";
import { ASSISTANTS } from "./text.ts";
import { showToast, useApp } from "./ui.tsx";

interface ConsoleState {
  mode: ConsoleMode;
  sessions: ConsoleSession[];
  visible: boolean;
  active: string | null;
  /** The person's assistant and its tools, read by the server; null until read, or where it cannot be. */
  ready: Readiness | null;
  /** Reads them again; fresh asks the assistant's CLI anew. */
  refreshReady: (fresh?: boolean) => Promise<void>;
  /** The team repositories with a clone beside product-specs. */
  clones: Record<string, boolean>;
  start: (assistant: Assistant, command: string, resume?: boolean, resumeOf?: string) => Promise<void>;
  show: (id?: string) => void;
  hide: () => void;
  setActive: (id: string) => void;
}

const Ctx = createContext<ConsoleState | null>(null);
export const useConsole = () => useContext(Ctx);

const name = (a: Assistant) => ASSISTANTS.find(([k]) => k === a)?.[1] ?? a;
/** "next returns-portal" from "/hub:next returns-portal". */
const short = (command: string) => command.replace(/^(\/hub:|\$hub-|\/hub-)/, "");

const STAGE_VERBS = ["next", "run", "new"];

/**
 * Why the console cannot run a command with this assistant now, from its readiness: the CLI missing, the hub's
 * commands missing, or the engine missing for a stage. Nothing when it can, or when the hub could not tell.
 */
export function whyNot(ready: Readiness | null, command: string, engine = false): string | undefined {
  if (!ready) return undefined;
  const check = (id: string) => ready.checks.find((c) => c.id === id);
  if (check("assistant")?.ok === false) return `${ready.name} is not installed on this machine: Your guide says how to install it.`;
  if (!engine && check("plugin")?.ok === false) return `${ready.name} does not have the hub's commands in this checkout: Your guide fixes it.`;
  const verb = short(command).split(" ")[0] ?? "";
  const e = check("engine");
  if (e?.ok === false && (engine || STAGE_VERBS.includes(verb))) return `${e.label} is missing in ${ready.name}, so the stage cannot run: Your guide fixes it.`;
  return undefined;
}

/** A command the console can run as it is: the hub's own, for this assistant, with nothing left to fill in. */
export function runnable(assistant: Assistant, text: string): boolean {
  const prefix = assistant === "claude" ? "/hub:" : assistant === "codex" ? "$hub-" : "/hub-";
  return text.startsWith(prefix) && /^[a-z0-9 -]*$/.test(text.slice(prefix.length));
}

/** servers: the project's MCP servers, so turning one on in Settings reads the person's tools again. */
export function ConsoleProvider({ children, user, assistant, as, servers = "" }: { children: ComponentChildren; user: string; assistant: Assistant; as?: string | undefined; servers?: string }) {
  const [mode, setMode] = useState<ConsoleMode>(null);
  const [sessions, setSessions] = useState<ConsoleSession[]>([]);
  const [ready, setReady] = useState<Readiness | null>(null);
  const [clones, setClones] = useState<Record<string, boolean>>({});
  const refreshReady = async (fresh = false) => {
    try {
      const r = (await api.readiness(as, assistant, fresh)).readiness;
      setReady(r && "checks" in r ? r : null);
    } catch {
      setReady(null);
    }
  };
  useEffect(() => {
    setReady(null);
    void refreshReady();
  }, [user, assistant]);
  // A server turned on or off for the project: whether it is added and signed in to is read anew.
  const firstServers = useRef(servers);
  useEffect(() => {
    if (servers === firstServers.current) return;
    firstServers.current = servers;
    void refreshReady(true);
  }, [servers]);
  const [visible, setVisible] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const before = useRef<Map<string, ConsoleSession>>(new Map());
  const view = useRef({ visible, active });
  view.current = { visible, active };

  useEffect(() => {
    let live = true;
    consoleApi.state().then(
      (s) => {
        if (!live) return;
        setMode(s.mode);
        setSessions(s.sessions);
        setClones(s.clones ?? {});
        before.current = new Map(s.sessions.map((x) => [x.id, x]));
      },
      () => undefined,
    );
    const stop = onChanges(
      () => undefined,
      () => undefined,
      (all) => {
        // A session that now waits for the person, or ended: light the icon, and say so while nobody is looking.
        for (const s of all) {
          const was = before.current.get(s.id);
          const news = s.attention && !(was?.attention ?? false);
          const looking = !document.hidden && view.current.visible && view.current.active === s.id;
          if (!news || looking) continue;
          const what = s.status === "exited" ? `${name(s.assistant)} ended` : `${name(s.assistant)} waits for you`;
          if (document.hidden) notifyIfOn(user, what, s.command, () => (setActive(s.id), setVisible(true)));
          else showToast(`${what}: ${s.command}`);
        }
        before.current = new Map(all.map((x) => [x.id, x]));
        setSessions(all);
        if (view.current.active && !all.some((x) => x.id === view.current.active)) setActive(all.at(-1)?.id ?? null);
      },
    );
    return () => {
      live = false;
      stop();
    };
  }, [user]);

  const state: ConsoleState = {
    mode,
    sessions,
    visible,
    active,
    ready,
    refreshReady,
    clones,
    async start(assistant, command, resume = false, resumeOf) {
      const r = await consoleApi.start(assistant, command, 100, 30, resume, resumeOf);
      if (!r.ok) return showToast(r.error);
      const s = (r.data as { session: ConsoleSession }).session;
      setSessions((v) => (v.some((x) => x.id === s.id) ? v : [...v, s]));
      setActive(s.id);
      setVisible(true);
      if (s.status === "external") showToast(`${name(assistant)} opened in ${mode && mode.kind === "external" ? mode.where : "the terminal"} with ${command}`);
    },
    show(id) {
      if (id) setActive(id);
      else if (!view.current.active && sessions.length) setActive(sessions.at(-1)!.id);
      setVisible(true);
    },
    hide: () => setVisible(false),
    setActive,
  };
  return <Ctx.Provider value={state}>{children}</Ctx.Provider>;
}

/**
 * Before a command: run it in the console, with the assistant this person chose. With `team`, an engine command of a
 * step in a team repository, run in the person's clone of it (the server checks the step is theirs now).
 */
export function RunButton({ text, assistant, labeled, team }: { text: string; assistant: Assistant; labeled?: boolean; team?: { id: string; name: string; repo: string } }) {
  const c = useConsole();
  if (!c?.mode || (!team && !runnable(assistant, text))) return null;
  const where = c.mode.kind === "pty" ? "here, in the console" : `in ${c.mode.where}`;
  const why = whyNot(c.ready, text, !!team) ?? (team && c.clones[team.id] === false ? `There is no clone of ${team.repo} beside product-specs: run your setup script again, or clone it there.` : undefined);
  const label = why ?? (team ? `Run in ${name(assistant)} in your clone of ${team.repo}, ${where}` : `Run in ${name(assistant)} ${where}`);
  if (why)
    return labeled ? (
      <span class="runwhy">
        <button type="button" class="btn pri runlabel" data-run={text} disabled title={why}>
          Run in {name(assistant)}
        </button>
        <span class="reason">{why}</span>
      </span>
    ) : (
      <button type="button" class="runbtn" data-run={text} aria-label={why} title={why} disabled>
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 17l6-5-6-5" />
          <path d="M12 19h8" />
        </svg>
      </button>
    );
  // The task page's first step: a button with words, beside the command it runs.
  if (labeled)
    return (
      <button type="button" class="btn pri runlabel" data-run={text} title={label} onClick={() => void c.start(assistant, text)}>
        <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <path d="M4 17l6-5-6-5" />
          <path d="M12 19h8" />
        </svg>
        Run in {name(assistant)}
      </button>
    );
  return (
    <button type="button" class="runbtn" data-run={text} aria-label={label} title={label} onClick={() => void c.start(assistant, text)}>
      <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 17l6-5-6-5" />
        <path d="M12 19h8" />
      </svg>
    </button>
  );
}

/** The console's icon in the top bar: how many sessions, and a light when one waits for the person or ended. */
export function ConsoleIcon() {
  const c = useConsole();
  if (!c?.mode || !c.sessions.length) return null;
  const waiting = c.sessions.filter((s) => s.attention).length;
  const running = c.sessions.filter((s) => s.status === "running").length;
  const label = `Console: ${c.sessions.length} session${c.sessions.length === 1 ? "" : "s"}${waiting ? `, ${waiting} waiting for you` : running ? ", running" : ""}`;
  return (
    <button
      type="button"
      class={`btn sm iconbtn consolebtn${waiting && !c.visible ? " attention" : ""}${running ? " running" : ""}`}
      id="consolebtn"
      aria-label={label}
      title={label}
      aria-pressed={c.visible}
      onClick={() => (c.visible ? c.hide() : c.show())}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <rect x="2.5" y="4" width="19" height="16" rx="2.5" />
        <path d="M7 10l3 2.5L7 15" />
        <path d="M12.5 15H17" />
      </svg>
      <span class="cbadge">{c.sessions.length}</span>
    </button>
  );
}

const STATUS: Record<ConsoleSession["status"], string> = {
  running: "running",
  waiting: "waits for you",
  exited: "ended",
  external: "in the system terminal",
};

/** The window: a tab per session, minimize, full size, and close; the active session in a terminal. */
export function ConsoleWindow() {
  const c = useConsole();
  const { go } = useApp();
  const [full, setFull] = useState(false);
  if (!c?.mode || !c.visible) return null;
  const s = c.sessions.find((x) => x.id === c.active) ?? c.sessions.at(-1);
  const close = (x: ConsoleSession) => {
    if ((x.status === "running" || x.status === "waiting") && !confirm(`Stop ${name(x.assistant)} for ${x.command}? What it has not saved yet is lost.`)) return;
    void consoleApi.close(x.id);
  };
  return (
    <section class={`consolewin${full ? " full" : ""}`} id="console" aria-label="Console">
      <div class="cw-bar">
        <div class="cw-tabs" role="tablist" aria-label="Console sessions">
          {c.sessions.map((x) => (
            <div key={x.id} class={`cw-tab${x.id === s?.id ? " on" : ""}`} role="tab" aria-selected={x.id === s?.id} data-session={x.id}>
              <button type="button" class="cw-name" onClick={() => c.setActive(x.id)} title={`${name(x.assistant)} · ${x.command} · ${STATUS[x.status]}`}>
                <i class={`cw-dot ${x.attention ? "attention" : x.status}`} aria-hidden="true" />
                {short(x.command)}
                {x.where ? ` · ${x.where}` : ""}
                {x.resumed ? " · continued" : ""}
              </button>
              <button type="button" class="cw-x" aria-label={`Close ${x.command}`} title="Close this session" onClick={() => close(x)}>
                ✕
              </button>
            </div>
          ))}
        </div>
        <div class="cw-ctl">
          <button type="button" class="cw-btn" id="console-min" aria-label="Minimize to the top bar" title="Minimize: the icon in the top bar opens it again" onClick={c.hide}>
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
              <path d="M6 18h12" />
            </svg>
          </button>
          <button
            type="button"
            class="cw-btn"
            id="console-full"
            aria-pressed={full}
            aria-label={full ? "Back to the window" : "Full size"}
            title={full ? "Back to the window" : "Full size"}
            onClick={() => setFull(!full)}
          >
            <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              {full ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
            </svg>
          </button>
          {s && (
            <button type="button" class="cw-btn" id="console-close" aria-label="Close this session" title="Close this session" onClick={() => close(s)}>
              <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          )}
        </div>
      </div>
      {!s ? (
        <p class="cw-empty">No session. Run a command with the ▸ button beside it.</p>
      ) : s.status === "external" ? (
        <div class="cw-empty" id="console-external">
          <p>
            {name(s.assistant)} opened in {c.mode.kind === "external" ? c.mode.where : "the system terminal"} with <code>{s.command}</code>. It runs there, so the hub cannot show it here or tell when
            it waits for you.
          </p>
        </div>
      ) : (
        <>
          <Term key={s.id} session={s} full={full} />
          {s.status === "exited" && (
            <div class="cw-ended" id="console-ended">
              <span>
                {name(s.assistant)} ended{s.exitCode ? ` with code ${s.exitCode}` : ""}.
              </span>
              <button type="button" class="btn sm pri" id="console-continue" onClick={() => void c.start(s.assistant, s.command, true, s.id)}>
                Continue the conversation
              </button>
              {s.slug && (
                <button type="button" class="btn sm" id="console-feature" onClick={() => (go(`/features/${s.slug}`), c.hide())}>
                  Open {s.slug}
                </button>
              )}
              <span class="cw-muted">
                A new tab, with {s.conversation ? "this conversation" : `${name(s.assistant)}'s last conversation`} {s.where ? `in ${s.where}` : "in this checkout"}.
              </span>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** One session's terminal: what it printed so far, then live; what is typed goes to the assistant in order. */
function Term({ session, full }: { session: ConsoleSession; full: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const c = useConsole();
  useEffect(() => {
    let undo: (() => void) | undefined;
    let gone = false;
    void import("./term-lib.ts").then(({ Terminal, FitAddon }) => {
      if (gone) return;
      const term = new Terminal({
        cursorBlink: true,
        fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace',
        fontSize: 13,
        scrollback: 5000,
        theme: {
          background: "#11161c",
          foreground: "#e4eaf0",
          cursor: "#56c5ce",
          selectionBackground: "#2b3644",
        },
      });
      const fit = new FitAddon();
      fitRef.current = fit;
      term.loadAddon(fit);
      term.open(host.current!);
      const size = () => {
        try {
          fit.fit();
          void consoleApi.resize(session.id, term.cols, term.rows);
        } catch {
          /* not on the page yet */
        }
      };
      size();
      // What is typed goes in order, a few keys at a time.
      let pending = "";
      let chain: Promise<unknown> = Promise.resolve();
      let timer: number | undefined;
      const flush = () => {
        const text = pending;
        pending = "";
        chain = chain.then(() => consoleApi.input(session.id, text));
      };
      const typed = term.onData((d) => {
        pending += d;
        clearTimeout(timer);
        timer = window.setTimeout(flush, 8);
      });
      const es = consoleApi.stream(session.id);
      es.onmessage = (e) => term.write(JSON.parse(e.data as string) as string);
      es.addEventListener("gone", () => {
        term.write("\r\n[This session is gone: the server restarted.]\r\n");
        es.close();
      });
      const ro = new ResizeObserver(() => size());
      ro.observe(host.current!);
      term.focus();
      undo = () => {
        ro.disconnect();
        es.close();
        typed.dispose();
        term.dispose();
      };
    });
    return () => {
      gone = true;
      undo?.();
    };
  }, [session.id]);
  // Looking at it is seeing it.
  useEffect(() => {
    if (session.attention && c?.visible) void consoleApi.seen(session.id);
  }, [session.attention, c?.visible, session.id]);
  useEffect(() => {
    setTimeout(() => fitRef.current?.fit(), 0);
  }, [full]);
  return <div class="cw-term" ref={host} data-term={session.id} />;
}
