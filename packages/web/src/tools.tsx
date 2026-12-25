// Your tools, on Your guide: the person's assistant as this machine has it (its CLI and sign-in, the hub's commands,
// the engine), and the MCP servers of their role with whether each is added and signed in to. What the hub can fix
// it fixes on a click, with the person's own CLI; what only the person can do (install the CLI, sign in) is a
// command to copy, or /hub:connect in the console.

import { useState } from "preact/hooks";
import { api, type ReadyCheck } from "./api.ts";
import { useConsole } from "./console.tsx";
import { ASSISTANTS } from "./text.ts";
import { Cmd, Info, Pill, showToast, useApp } from "./ui.tsx";

const KIND: Record<ReadyCheck["kind"], string> = { assistant: "Assistant", signin: "Sign-in", plugin: "Hub commands", engine: "Engine", mcp: "MCP server" };

function state(c: ReadyCheck): [kind: string, label: string] {
  if (c.ok) return ["ok", "ready"];
  if (c.ok === null) return ["mute", "not known"];
  return c.blocks === "none" ? ["warn", "to do"] : ["bad", "missing"];
}

export function YourTools() {
  const c = useConsole();
  const { me, project, assistant, session } = useApp();
  const [busy, setBusy] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const r = c?.ready ?? null;
  const name = ASSISTANTS.find(([a]) => a === assistant)?.[1] ?? assistant;
  // Without the server's reading (a sample, or no server): the role's servers as config.yaml lists them.
  const servers = Object.entries(project.mcp ?? {}).filter(([, s]) => s.roles.some((x) => me.roles.includes(x)));

  const fix = async (x: ReadyCheck) => {
    setBusy(x.id);
    const out = await api.fixTool(session.demo ? me.user : undefined, assistant, x.id);
    setBusy(null);
    showToast(out.text);
    await c?.refreshReady(true);
  };
  const again = async () => {
    setChecking(true);
    await c?.refreshReady(true);
    setChecking(false);
  };

  const row = (x: ReadyCheck) => {
    const [kind, label] = state(x);
    return (
      <li key={x.id} data-tool={x.id} data-state={x.ok ? "ok" : x.ok === null ? "unknown" : "todo"}>
        <Pill kind={kind}>{label}</Pill>
        <div class="toolbody">
          <span>
            <b>{x.label}</b> <span class="muted">· {KIND[x.kind]}</span>
          </span>
          <span>{x.text}</span>
          {x.purpose && <span class="muted">For: {x.purpose}</span>}
          {!x.ok && x.fix && (
            <span>
              <button type="button" class="btn sm pri" data-fix={x.id} disabled={busy !== null} onClick={() => void fix(x)}>
                {busy === x.id ? "Working…" : x.fix}
              </button>
            </span>
          )}
          {!x.ok && x.copy && <Cmd text={x.copy} run={false} />}
          {x.kind === "mcp" && !x.ok && x.connect && !x.fix && (
            <>
              <span class="muted">Or let the assistant walk you through it and check that it answers:</span>
              <Cmd text={x.connect} />
            </>
          )}
        </div>
      </li>
    );
  };

  return (
    <div class="card" id="your-tools">
      <div class="row spread">
        <h2>
          Your tools in {name}{" "}
          <Info label="What these are for">
            <span>What your assistant needs on this machine, and the tools of your role. Each step is told which of them it can use and the feature's links, so you paste nothing.</span>
            <span>You sign in to each tool from {name}. The hub keeps no password or token.</span>
          </Info>
        </h2>
        {c && (
          <button type="button" class="btn sm" id="tools-recheck" disabled={checking} onClick={() => void again()}>
            {checking ? "Checking…" : "Check again"}
          </button>
        )}
      </div>
      {r ? (
        <div id="tools-list">
          {r.checks.some((x) => !x.ok) && <ul class="gates tools">{r.checks.filter((x) => !x.ok).map(row)}</ul>}
          {r.checks.some((x) => x.ok) && (
            <details class="more" open={r.checks.every((x) => x.ok)}>
              <summary>{r.checks.filter((x) => x.ok).length} ready</summary>
              <ul class="gates tools">{r.checks.filter((x) => x.ok).map(row)}</ul>
            </details>
          )}
        </div>
      ) : servers.length ? (
        <>
          <ul class="gates tools" id="tools-list">
            {servers.map(([id, s]) => (
              <li key={id} data-tool={`mcp:${id}`}>
                <Pill kind="mute">not read</Pill>
                <div class="toolbody">
                  <b>{project.mcpPresets?.find((p) => p.id === id)?.name ?? id}</b>
                  <span class="muted">{s.purpose ?? s.url ?? s.command}</span>
                </div>
              </li>
            ))}
          </ul>
          <p class="muted">This site cannot read your assistant here. In a terminal in product-specs:</p>
          <Cmd text="node hub/cli.js tools" run={false} />
        </>
      ) : (
        <p class="muted">Your role uses no MCP server in this project. The admin adds them in Settings.</p>
      )}
    </div>
  );
}
