// Connecting the MCP servers of a person's role (Figma, Jira and Confluence, …) once the admin turns one on in
// Settings: where they work (Home, the steps that use the server, Your guide), one button opens the console with the
// hub's /hub:connect, which adds the server to their assistant, has them sign in in the browser, and checks that it
// answers. When that session ends or waits for them, the card reads the tools again and turns to "works".

import { useEffect, useRef, useState } from "preact/hooks";
import { api, type ReadyCheck } from "./api.ts";
import { runnable, useConsole } from "./console.tsx";
import { ASSISTANTS, shortStep } from "./text.ts";
import { Cmd, Dialog, listOf, Pill, showToast, useApp } from "./ui.tsx";

/** The servers of the person's role that are not working in their assistant yet; for one step, those it uses. */
export function useToConnect(step?: string): { check: ReadyCheck; id: string; steps: string[] }[] {
  const c = useConsole();
  const { project, me } = useApp();
  return (c?.ready?.checks ?? [])
    .filter((x) => x.kind === "mcp" && x.ok !== true)
    .map((check) => {
      const id = check.id.slice("mcp:".length);
      const server = project.mcp?.[id];
      // The steps of the person's own role that use it: a designer's are ux-flows and screens, not QA's verify.
      const own = (server?.steps ?? []).filter((x) => me.roles.includes(project.flow.steps.find((f) => f.id === x)?.role ?? ""));
      return { check, id, steps: own.length ? own : (server?.steps ?? []), roles: server?.roles ?? [] };
    })
    .filter((x) => x.roles.some((r) => me.roles.includes(r)) && (!step || x.steps.includes(step)))
    .map(({ check, id, steps }) => ({ check, id, steps }));
}

const STATE = (x: ReadyCheck): [string, string] =>
  /not added/.test(x.text) ? ["warn", "not connected"] : /sign in/.test(x.text) && x.ok === false ? ["warn", "waits for your sign-in"] : ["mute", "not checked yet"];

/** How the person signs in to a server once it is added, in their assistant. */
const SIGN_IN: Record<string, (id: string, label: string) => string> = {
  claude: (_id, label) => `type /mcp, choose ${label}, and sign in in the browser window it opens`,
  codex: (id) => `run codex mcp login ${id} and sign in in the browser window it opens`,
  cursor: (id) => `run cursor-agent mcp login ${id} and sign in in the browser window it opens`,
};

/** One server: why, then the button that connects it, and what happens after the click. */
function Server({ check, id, steps, before }: { check: ReadyCheck; id: string; steps: string[]; /** Runs before the console opens: closes the dialog over it. */ before?: () => void }) {
  const c = useConsole();
  const { me, session, assistant } = useApp();
  const [busy, setBusy] = useState(false);
  const name = ASSISTANTS.find(([a]) => a === assistant)?.[1] ?? assistant;
  const command = check.connect;
  const canRun = !!c?.mode && !!command && runnable(assistant, command);
  const [kind, label] = STATE(check);
  const add = async (): Promise<boolean> => {
    setBusy(true);
    const out = await api.fixTool(session.demo ? me.user : undefined, assistant, check.id);
    setBusy(false);
    showToast(out.text);
    await c?.refreshReady(true);
    return out.ok;
  };
  // Added first, by the site: a server added inside a session loads only in the next one, so the console then starts
  // a session that has it, and the person only signs in.
  const connect = async () => {
    if (check.fix && !(await add())) return;
    before?.();
    await c!.start(assistant, command!);
  };
  return (
    <li class="connect-item" data-connect={id}>
      <b class="cn-name">{check.label}</b>
      <span class="cn-state">
        <Pill kind={kind}>{label}</Pill>
      </span>
      {canRun ? (
        <button type="button" class="btn sm cn-go" data-connect-run={id} aria-label={`Connect ${check.label}`} disabled={busy} onClick={() => void connect()}>
          {busy ? "Adding…" : "Connect"}
        </button>
      ) : command ? (
        <span class="cn-cmd">
          In {name}, run <Cmd text={command} run={false} />
        </span>
      ) : null}
      <details class="more cn-how">
        <summary>How it works{steps.length > 0 && `, used at ${listOf(steps.map(shortStep))}`}</summary>
      <span class="muted">
        Your role uses it
        {check.purpose ? `: ${check.purpose.replace(/^./, (x) => x.toLowerCase())}` : ""}. You connect it once on this machine, with your own {check.label} account; the hub keeps no password or token.
      </span>
      <ol class="connect-steps">
        <li>
          <span>{canRun ? "Press Connect." : `Run the command in ${name}.`}</span>
          <span class="muted"> {check.fix ? `Adds ${check.label} to ${name} and opens the console.` : `Opens the console with ${name}.`}</span>
        </li>
        <li>In the console, {(SIGN_IN[assistant] ?? SIGN_IN["claude"]!)(id, check.label)}, with your {check.label} account. Then tell {name} you did.</li>
        <li>{name} checks that {check.label} answers. This card then goes away.</li>
      </ol>
      {!check.fix && check.copy && (
        <span class="muted small">
          To sign in by hand: <Cmd text={check.copy} run={false} />
        </span>
      )}
      </details>
    </li>
  );
}

/** The servers to connect, as a card; nothing when every one works. */
export function ConnectCard({ step, compact = false }: { step?: string; compact?: boolean }) {
  const c = useConsole();
  const list = useToConnect(step);
  const [checking, setChecking] = useState(false);
  const [open, setOpen] = useState(false);
  // A /hub:connect session that ended or waits for the person: read the tools again, once each time.
  const seen = useRef(new Set<string>());
  useEffect(() => {
    for (const s of c?.sessions ?? []) {
      const key = `${s.id}:${s.status}`;
      if (/(^|[:\-/])connect\b/.test(s.command) && (s.status === "exited" || s.status === "waiting") && !seen.current.has(key)) {
        seen.current.add(key);
        void c?.refreshReady(true);
      }
    }
  }, [c?.sessions]);
  if (!list.length) return null;
  const again = async () => {
    setChecking(true);
    await c?.refreshReady(true);
    setChecking(false);
  };
  const recheck = (
    <button type="button" class="btn sm" disabled={checking} onClick={() => void again()}>
      {checking ? "Checking…" : "Check again"}
    </button>
  );
  const names = listOf(list.map((x) => x.check.label));
  if (step)
    return (
      <div class={compact ? "connect compact" : "card connect"} id={`connect-${step}`}>
        <div class="row sp">
          <span class="k">This step uses {names}</span>
          {recheck}
        </div>
        <ul class="connect-list">
          {list.map((x) => (
            <Server key={x.id} {...x} />
          ))}
        </ul>
      </div>
    );
  return (
    <>
      <div class="card connectbar" id="connect-tools">
        <span>
          <b>
            Connect {list.length} tool{list.length === 1 ? "" : "s"}
          </b>{" "}
          <span class="muted">{names}</span>
        </span>
        <button type="button" class="btn" id="connect-open" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          Connect
        </button>
      </div>
      {open && (
        <Dialog id="connect-dialog" title="Connect your tools" close={() => setOpen(false)} tools={recheck}>
          <p class="muted">Your assistant works with these. You connect each one once, with your own account.</p>
          <ul class="connect-list">
            {list.map((x) => (
              <Server key={x.id} {...x} before={() => setOpen(false)} />
            ))}
          </ul>
        </Dialog>
      )}
    </>
  );
}
