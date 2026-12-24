// Settings: what .hub/config.yaml says, and what the admin may change from the site. A change is a save, a merge
// request on config.yaml that only the admin role passes. Repositories, teams and the engine are set at install.

import { useEffect, useState } from "preact/hooks";
import { api } from "./api.ts";
import type { GuardCheck, Price, ProjectInfo } from "./api.ts";
import { PendingList, useAction } from "./saves.tsx";
import { roleOf } from "./text.ts";
import { Pill, useApp } from "./ui.tsx";

const CHECKS: [GuardCheck, string, string][] = [
  ["files", "Files by role", "Who may change which files, from roles.yaml. Off: anyone in roles.yaml may change any file."],
  ["signoffs", "Who signs a gate", "A sign-off or QA decision comes from the step's role. Off: anyone in roles.yaml may sign, in their own name."],
  ["pushers", "Everyone who pushed", "Judge every person who pushed to the branch. Off: only its author is judged."],
  ["members", "People not in roles.yaml", "Refuse a change from someone who is not in roles.yaml. Off: anyone with access to the repository may change files."],
];
const ASSISTANTS: [string, string][] = [
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["cursor", "Cursor"],
];

const TRACKER = { none: "None", jira: "Jira", taskme: "TaskMe" };

type Form = { mode: "enforce" | "advisory"; checks: Record<GuardCheck, boolean>; codex: boolean; cursor: boolean; headless: boolean; confluence: string; figma: string; tracker: ProjectInfo["tracker"]["type"]; jiraUrl: string; jiraKey: string; copyTasks: boolean; copyBugs: boolean };

const formOf = (p: ProjectInfo): Form => ({
  mode: p.settings.guard.mode,
  checks: { ...p.settings.guard.checks },
  codex: p.settings.assistants.includes("codex"),
  cursor: p.settings.assistants.includes("cursor"),
  headless: p.headless,
  confluence: p.settings.links.confluence ?? "",
  figma: p.settings.links.figma ?? "",
  tracker: p.tracker.type,
  jiraUrl: p.tracker.url ?? "",
  jiraKey: p.tracker.project_key ?? "",
  copyTasks: !!p.tracker.mirror_tasks,
  copyBugs: !!p.tracker.mirror_bugs,
});

/** The tracker as config.yaml keeps it: only what this kind of tracker has. */
const trackerOf = (f: Form) => ({
  type: f.tracker,
  ...(f.tracker === "jira" ? { url: f.jiraUrl.trim(), project_key: f.jiraKey.trim() } : {}),
  ...(f.tracker !== "none" && f.copyTasks ? { mirror_tasks: true } : {}),
  ...(f.tracker !== "none" && f.copyBugs ? { mirror_bugs: true } : {}),
});

/** Only what differs from config.yaml, so a save names exactly what changed. */
function editOf(was: Form, f: Form): Record<string, unknown> {
  const edit: Record<string, unknown> = {};
  const guard: Record<string, unknown> = {};
  if (f.mode !== was.mode) guard["mode"] = f.mode;
  const checks = Object.fromEntries(CHECKS.filter(([k]) => f.checks[k] !== was.checks[k]).map(([k]) => [k, f.checks[k]]));
  if (Object.keys(checks).length) guard["checks"] = checks;
  if (Object.keys(guard).length) edit["guard"] = guard;
  const assistants = Object.fromEntries((["codex", "cursor"] as const).filter((k) => f[k] !== was[k]).map((k) => [k, f[k]]));
  if (Object.keys(assistants).length) edit["assistants"] = assistants;
  if (f.headless !== was.headless) edit["headless"] = f.headless;
  const links = Object.fromEntries((["confluence", "figma"] as const).filter((k) => f[k].trim() !== was[k]).map((k) => [k, f[k].trim()]));
  if (Object.keys(links).length) edit["links"] = links;
  const tracker = trackerOf(f);
  if (JSON.stringify(tracker) !== JSON.stringify(trackerOf(was))) edit["tracker"] = tracker;
  return edit;
}

/** What install set up on the host, read now with the admin's own token. */
function HostChecklist({ host }: { host: { n: string; cr: string } }) {
  const { me, session } = useApp();
  const admin = me.roles.includes("admin");
  const [list, setList] = useState<{ items: { ok: boolean; text: string }[] } | { error: string } | null>(null);
  useEffect(() => {
    if (admin) api.checklist(session.demo ? me.user : undefined).then(setList, (e) => setList({ error: String(e) }));
  }, [admin]);
  if (!admin) return null;
  return (
    <div class="card" id="set-host">
      <h3>{host.n} setup</h3>
      {!list ? (
        <p class="muted">Reading the settings on {host.n}…</p>
      ) : "error" in list ? (
        <p class="muted">Not read: {list.error}.</p>
      ) : (
        <ul class="gates">
          {list.items.map((x, i) => (
            <li key={i} data-check={x.ok ? "ok" : "warn"}>
              <Pill kind={x.ok ? "ok" : "warn"}>{x.ok ? "ok" : "to do"}</Pill>
              <span>{x.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The teams: the admin changes a team's name, repository, kind, test command or API contract, or removes it. */
function Teams() {
  const { me, project, savesEnabled } = useApp();
  const { run, busy, problem } = useAction();
  const admin = me.roles.includes("admin");
  const [editing, setEditing] = useState<{ id: string; name: string; repo: string; kind: string; test: string; api_contract: boolean } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const ns = `${project.project.namespace}/`;
  const save = (edit: Record<string, unknown>) => void run("settings", { edit }).then((ok) => ok && (setEditing(null), setRemoving(null)));
  return (
    <>
      <div class="scroll">
        <table id="teams">
          <thead>
            <tr>
              <th>Team</th>
              <th>Repository</th>
              <th>Kind</th>
              <th>Tests</th>
              {admin && <th />}
            </tr>
          </thead>
          <tbody>
            {project.teams.map((t) =>
              editing?.id === t.id ? (
                <tr key={t.id} data-team-row={t.id}>
                  <td>
                    <input type="text" aria-label="Team name" value={editing.name} onInput={(e) => setEditing({ ...editing, name: (e.target as HTMLInputElement).value })} />
                    <label class="check-inline">
                      <input type="checkbox" checked={editing.api_contract} onChange={(e) => setEditing({ ...editing, api_contract: (e.target as HTMLInputElement).checked })} /> publishes the API contract
                    </label>
                  </td>
                  <td>
                    <input type="text" aria-label="Repository" value={editing.repo} onInput={(e) => setEditing({ ...editing, repo: (e.target as HTMLInputElement).value })} />
                  </td>
                  <td>
                    <select aria-label="Kind" value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: (e.target as HTMLSelectElement).value })}>
                      {KINDS.map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <input type="text" aria-label="Test command" value={editing.test} placeholder="npm test" onInput={(e) => setEditing({ ...editing, test: (e.target as HTMLInputElement).value })} />
                  </td>
                  <td class="nw">
                    <button type="button" class="btn sm pri" data-save-team={t.id} disabled={busy || !editing.name.trim() || !editing.repo.trim()} onClick={() => save({ editTeam: { ...editing, name: editing.name.trim(), repo: editing.repo.trim(), test: editing.test.trim() } })}>
                      Save
                    </button>{" "}
                    <button type="button" class="btn sm" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </td>
                </tr>
              ) : (
                <tr key={t.id} data-team-row={t.id}>
                  <td class="nw">
                    {t.name}
                    {t.api_contract ? <Pill kind="info">API contract</Pill> : null}
                  </td>
                  <td class="nw">
                    <code>{t.repo}</code>
                  </td>
                  <td class="nw">{t.kind}</td>
                  <td class="nw">{t.test ? <code>{t.test}</code> : <span class="muted">not set</span>}</td>
                  {admin && (
                    <td class="nw">
                      {removing === t.id ? (
                        <>
                          <span class="reason">Remove {t.name}?</span>{" "}
                          <button type="button" class="btn sm bad" data-confirm-remove={t.id} disabled={busy} onClick={() => save({ removeTeam: t.id })}>
                            Remove
                          </button>{" "}
                          <button type="button" class="btn sm" onClick={() => setRemoving(null)}>
                            Keep
                          </button>
                        </>
                      ) : (
                        <>
                          <button type="button" class="btn sm" data-edit-team={t.id} disabled={!savesEnabled || busy} onClick={() => setEditing({ id: t.id, name: t.name, repo: t.repo.startsWith(ns) ? t.repo.slice(ns.length) : t.repo, kind: t.kind, test: t.test ?? "", api_contract: !!t.api_contract })}>
                            Edit
                          </button>{" "}
                          <button type="button" class="btn sm" data-remove-team={t.id} disabled={!savesEnabled || busy || project.teams.length === 1} title={project.teams.length === 1 ? "A project needs at least one team" : undefined} onClick={() => setRemoving(t.id)}>
                            Remove
                          </button>
                        </>
                      )}
                    </td>
                  )}
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {problem}
      {admin && <p class="muted">A team's id stays when you change it: features refer to it. Before removing a team, move its people to another team on the Team page; the removal leaves the team's repository and its jobs as they are.</p>}
    </>
  );
}

const KINDS = ["backend", "web", "android", "ios", "desktop", "other"] as const;

/** A team repository added after install: config.yaml by a save, then the admin connects it from their machine. */
function AddTeam({ host }: { host: { n: string; cr: string } }) {
  const { me, project, savesEnabled } = useApp();
  const { run, busy, problem } = useAction();
  const [open, setOpen] = useState(false);
  const [t, setT] = useState({ name: "", repo: "", kind: "backend" as string });
  const [sent, setSent] = useState(false);
  if (!me.roles.includes("admin")) return <p class="muted">Repositories, teams and the engine are set at install; the admin adds a team here.</p>;
  if (sent)
    return (
      <p class="note" id="team-next">
        When the change merges, run <code>node hub/cli.js connect-teams</code> in your clone of {project.project.repo}. It opens the hub-report {host.cr} in the new repository and sets up its fan-out, with your setup token.
      </p>
    );
  if (!open)
    return (
      <div class="row">
        <button type="button" class="btn" id="add-team" disabled={!savesEnabled} onClick={() => setOpen(true)}>
          Add a team
        </button>
        <span class="muted">The engine is set at install. To change it, add its adapter under <code>.hub/engines/</code> and set <code>engine</code> in <code>.hub/config.yaml</code>.</span>
      </div>
    );
  return (
    <div id="team-form">
      <div class="form">
        <label class="fld">
          <span>Team name</span>
          <input type="text" id="tf-name" value={t.name} placeholder="Desktop" onInput={(e) => setT({ ...t, name: (e.target as HTMLInputElement).value })} />
        </label>
        <label class="fld">
          <span>Repository in {project.project.namespace}</span>
          <input type="text" id="tf-repo" value={t.repo} placeholder="desktop-app" onInput={(e) => setT({ ...t, repo: (e.target as HTMLInputElement).value })} />
        </label>
        <label class="fld">
          <span>Kind</span>
          <select id="tf-kind" value={t.kind} onChange={(e) => setT({ ...t, kind: (e.target as HTMLSelectElement).value })}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div class="row">
        <button type="button" class="btn pri" id="tf-save" disabled={!t.name.trim() || !t.repo.trim() || busy} onClick={() => void run("settings", { edit: { addTeam: { name: t.name.trim(), repo: t.repo.trim(), kind: t.kind } } }).then((ok) => ok && setSent(true))}>
          {busy ? "Saving…" : "Add the team"}
        </button>
        <button type="button" class="btn" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
      {problem}
    </div>
  );
}

const PRICE_COLS: [keyof Price, string][] = [
  ["input", "Input"],
  ["cache_write_5m", "Cache write 5 min"],
  ["cache_write_1h", "Cache write 1 h"],
  ["cache_read", "Cache read"],
  ["output", "Output"],
];

/** The prices the hub uses for API-equivalent cost: its own table, and the project's overrides in config.yaml. */
const MCP_ROLES = ["po", "pm", "designer", "dev", "qa", "ops"];

/**
 * The MCP servers of the project: the ones the hub knows (Figma, Jira and Confluence, TaskMe, the git host, a browser) and
 * any the admin added in config.yaml, each for the roles whose assistants get it. Only an address or a command is
 * stored: each person signs in from their own assistant.
 */
function McpServers() {
  const { me, project, savesEnabled } = useApp();
  const { run, busy, problem } = useAction();
  const admin = me.roles.includes("admin");
  const on = project.mcp ?? {};
  const presets = project.mcpPresets ?? [];
  const ids = [...new Set([...presets.map((x) => x.id), ...Object.keys(on)])];
  const why = !admin ? "Only the admin changes the MCP servers." : !savesEnabled ? "This checkout has no remote to save to." : "";
  const save = (id: string, server: unknown) => void run("settings", { edit: { mcp: { [id]: server } } });
  return (
    <div class="card" id="set-mcp">
      <h3>MCP servers for the assistants</h3>
      <p class="muted">
        Setup adds each server to the assistants of its roles, and every stage is told which servers it can use and the feature's links. Each person signs in from their own assistant (<code>/hub:connect</code>): only the address goes in <code>config.yaml</code>, never a token.
      </p>
      <ul class="gates tools">
        {ids.map((id) => {
          const preset = presets.find((x) => x.id === id);
          const now = on[id];
          const server = now ?? preset?.server;
          if (!server) return null;
          return (
            <li key={id} data-mcp={id}>
              <Pill kind={now ? "ok" : "mute"}>{now ? "on" : "off"}</Pill>
              <div class="toolbody">
                <span>
                  <b>{preset?.name ?? id}</b> <code>{server.url ?? [server.command, ...(server.args ?? [])].join(" ")}</code>
                </span>
                {preset && <span class="muted">{preset.use}</span>}
                <span class="checks" role="group" aria-label={`Roles that use ${id}`}>
                  {MCP_ROLES.map((r) => (
                    <label key={r}>
                      <input
                        type="checkbox"
                        data-mcp-role={`${id}:${r}`}
                        checked={server.roles.includes(r)}
                        disabled={!now || !admin || busy || !savesEnabled}
                        onChange={(e) => {
                          const roles = (e.target as HTMLInputElement).checked ? [...server.roles, r] : server.roles.filter((x) => x !== r);
                          if (roles.length) save(id, { ...server, roles });
                        }}
                      />{" "}
                      {roleOf(r).s}
                    </label>
                  ))}
                </span>
                {admin && (
                  <span>
                    <button type="button" class={`btn sm${now ? "" : " pri"}`} data-mcp-toggle={id} disabled={!!why || busy} onClick={() => save(id, now ? null : server)}>
                      {now ? "Turn off" : preset?.suggested ? "Turn on (suggested)" : "Turn on"}
                    </button>
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {admin && why && <span class="reason">{why}</span>}
      {problem}
    </div>
  );
}

function Prices() {
  const { me, project, savesEnabled } = useApp();
  const { run, busy, problem } = useAction();
  const admin = me.roles.includes("admin");
  const { asOf, defaults, overrides } = project.settings.prices;
  const models = [...new Set([...Object.keys(defaults), ...Object.keys(overrides)])].sort();
  const [editing, setEditing] = useState<{ model: string; p: Price } | null>(null);
  const save = (model: string, p: Price | null) => void run("settings", { edit: { prices: { [model]: p } } }).then((ok) => ok && setEditing(null));
  return (
    <div class="card" id="set-prices">
      <h3>Prices, USD per million tokens</h3>
      <p class="muted">
        The hub's table is from the provider's price list as read on {asOf}. Costs are what the same work would cost at these prices; on seats it is not billed per token. An override in <code>config.yaml</code> wins for that model and every model id it starts.
      </p>
      <details class="more" id="prices-table" open={Object.keys(overrides).length > 0 || editing !== null}>
        <summary>
          {models.length} models{Object.keys(overrides).length ? `, ${Object.keys(overrides).length} overridden` : ""}
        </summary>
        <div class="scroll">
          <table>
            <thead>
              <tr>
                <th>Model</th>
                {PRICE_COLS.map(([, l]) => (
                  <th key={l} class="num">
                    {l}
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              {models.map((m) => {
                const p = overrides[m] ?? defaults[m]!;
                const mine = editing?.model === m;
                return (
                  <tr key={m} data-model={m}>
                    <td class="nw">
                      <code>{m}</code> {overrides[m] && <Pill kind="info">override</Pill>}
                    </td>
                    {PRICE_COLS.map(([k]) => (
                      <td key={k} class="num">
                        {mine ? (
                          <input type="number" min="0" step="0.01" class="price" aria-label={`${m} ${k}`} value={editing!.p[k]} onInput={(e) => setEditing({ model: m, p: { ...editing!.p, [k]: Number((e.target as HTMLInputElement).value) } })} />
                        ) : (
                          `$${p[k]}`
                        )}
                      </td>
                    ))}
                    <td class="nw">
                      {admin && !mine && (
                        <button type="button" class="btn sm" data-edit-price={m} disabled={!savesEnabled || busy} onClick={() => setEditing({ model: m, p: { ...p } })}>
                          Edit
                        </button>
                      )}
                      {mine && (
                        <>
                          <button type="button" class="btn sm pri" data-save-price={m} disabled={busy} onClick={() => save(m, editing!.p)}>
                            Save
                          </button>{" "}
                          <button type="button" class="btn sm" onClick={() => setEditing(null)}>
                            Cancel
                          </button>
                        </>
                      )}
                      {admin && !mine && overrides[m] && defaults[m] && (
                        <button type="button" class="btn sm" data-reset-price={m} disabled={!savesEnabled || busy} onClick={() => save(m, null)}>
                          Use the hub's
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
      {problem}
    </div>
  );
}

export function Settings() {
  const { me, project, saves, savesEnabled } = useApp();
  const admin = me.roles.includes("admin");
  const was = formOf(project);
  const [f, setF] = useState<Form>(was);
  const { run, busy, problem } = useAction();
  const pending = saves.filter((s) => s.meta?.["kind"] === "settings" && s.state !== "merged");
  const edit = editOf(was, f);
  const changed = Object.keys(edit).length > 0;
  const dis = !admin || busy;
  const why = !admin ? `Only the admin changes Settings. As ${me.roles.map((r) => roleOf(r).n).join(" and ")} you can read them.` : !savesEnabled ? "This checkout has no remote to save to." : !changed ? "Change something first." : f.tracker === "jira" && (!f.jiraUrl.trim() || !f.jiraKey.trim()) ? "Jira needs an address and a project key." : pending.length ? "Your earlier change to Settings is still waiting to merge." : "";
  const host = project.project.provider === "github" ? { n: "GitHub", cr: "pull request" } : { n: "GitLab", cr: "merge request" };
  const g = project.settings.guard;
  const off = CHECKS.filter(([k]) => !g.checks[k]).map(([, t]) => t.toLowerCase());

  return (
    <>
      <div class="ph">
        <div>
          <h1>Settings</h1>
          <p class="sub">
            Stored in <code>.hub/config.yaml</code>. Saving opens a {host.cr} that only the admin role can pass.
          </p>
        </div>
      </div>
      {!admin && <p class="note warn">{why}</p>}
      <div class="grid2">
        <div class="card" id="set-guard">
          <h3>How strict hub-guard is</h3>
          <p>
            Now: {g.mode === "enforce" ? <Pill kind="ok">enforce</Pill> : <Pill kind="warn">advisory</Pill>} {off.length ? `· off: ${off.join(", ")}` : "· every check on"}
          </p>
          <fieldset class="fld" disabled={dis}>
            <span>Mode</span>
            <label class="check">
              <input type="radio" name="guard-mode" id="set-mode-enforce" checked={f.mode === "enforce"} onChange={() => setF({ ...f, mode: "enforce" })} />
              <div>
                <b>Enforce</b>
                <span>A change that breaks a rule does not merge.</span>
              </div>
            </label>
            <label class="check">
              <input type="radio" name="guard-mode" id="set-mode-advisory" checked={f.mode === "advisory"} onChange={() => setF({ ...f, mode: "advisory" })} />
              <div>
                <b>Advisory</b>
                <span>hub-guard lists what breaks a rule on the {host.cr}, in hub-state and here, and the change merges anyway.</span>
              </div>
            </label>
          </fieldset>
          <fieldset class="fld" disabled={dis}>
            <span>Checks</span>
            {CHECKS.map(([k, t, s]) => (
              <label class="check" key={k}>
                <input type="checkbox" id={`set-check-${k}`} checked={f.checks[k]} onChange={(e) => setF({ ...f, checks: { ...f.checks, [k]: (e.target as HTMLInputElement).checked } })} />
                <div>
                  <b>{t}</b>
                  <span>{s}</span>
                </div>
              </label>
            ))}
          </fieldset>
          <p class="muted">
            Whatever these say, even in advisory mode, only the admin changes <code>.hub/</code>, <code>hub/</code>, the assistants' files (<code>.claude/</code>, <code>.agents/</code>, <code>CLAUDE.md</code> and the like) and CI files: they run on every machine. The settings on <code>main</code> judge each change, so a {host.cr} cannot loosen its own check.
          </p>
          {!project.settings.autoMerge && <p class="muted">This project has no auto-merge on {host.n}: every {host.cr} waits for someone to merge it.</p>}
        </div>
        <div class="stack">
          <div class="card" id="set-assistants">
            <h3>Assistants</h3>
            <p>People choose from the assistants allowed here.</p>
            <div class="checks">
              {ASSISTANTS.map(([k, n]) => (
                <label key={k}>
                  <input type="checkbox" id={`set-asst-${k}`} checked={k === "claude" || f[k as "codex"]} disabled={k === "claude" || dis} onChange={(e) => setF({ ...f, [k]: (e.target as HTMLInputElement).checked })} /> {n}
                </label>
              ))}
            </div>
            <p class="muted">Claude Code is always on. A newly allowed assistant gets its files with the next install run.</p>
            <h3>Headless runs</h3>
            <label class="switch">
              <input type="checkbox" id="set-headless" checked={f.headless} disabled={dis} onChange={(e) => setF({ ...f, headless: (e.target as HTMLInputElement).checked })} /> Allow "Validate now" from the site
            </label>
            <p class="muted">Off by default. When on, the local server starts the person's own assistant, read-only, with a turn limit.</p>
          </div>
          <div class="card" id="set-links">
            <h3>Links</h3>
            <div class="form">
              <label class="fld full">
                <span>Confluence space</span>
                <input type="url" id="set-confluence" value={f.confluence} disabled={dis} placeholder="https://" onInput={(e) => setF({ ...f, confluence: (e.target as HTMLInputElement).value })} />
              </label>
              <label class="fld full">
                <span>Figma project</span>
                <input type="url" id="set-figma" value={f.figma} disabled={dis} placeholder="https://" onInput={(e) => setF({ ...f, figma: (e.target as HTMLInputElement).value })} />
              </label>
            </div>
          </div>
          <div class="card" id="set-tracker">
            <h3>Issue tracker</h3>
            <p>Tasks and bugs live in the repository either way. A tracker adds links, and copies if you want them.</p>
            <div class="form">
              <label class="fld full">
                <span>Tracker</span>
                <select id="set-tracker-type" value={f.tracker} disabled={dis} onChange={(e) => setF({ ...f, tracker: e.currentTarget.value as Form["tracker"] })}>
                  <option value="none">None</option>
                  <option value="jira">Jira</option>
                  <option value="taskme">TaskMe</option>
                </select>
              </label>
              {f.tracker === "jira" && (
                <>
                  <label class="fld">
                    <span>Jira address</span>
                    <input type="url" id="set-jira-url" value={f.jiraUrl} disabled={dis} placeholder="https://" onInput={(e) => setF({ ...f, jiraUrl: e.currentTarget.value })} />
                  </label>
                  <label class="fld">
                    <span>Project key</span>
                    <input type="text" id="set-jira-key" value={f.jiraKey} disabled={dis} placeholder="SHOP" onInput={(e) => setF({ ...f, jiraKey: e.currentTarget.value })} />
                  </label>
                </>
              )}
            </div>
            {f.tracker !== "none" && (
              <>
                <div class="checks">
                  <label>
                    <input type="checkbox" id="set-copy-tasks" checked={f.copyTasks} disabled={dis} onChange={(e) => setF({ ...f, copyTasks: e.currentTarget.checked })} /> Copy tasks
                  </label>
                  <label>
                    <input type="checkbox" id="set-copy-bugs" checked={f.copyBugs} disabled={dis} onChange={(e) => setF({ ...f, copyBugs: e.currentTarget.checked })} /> Copy bugs
                  </label>
                </div>
                <p class="muted">
                  One way, when someone runs <code>/hub:copy</code>: what people change in {TRACKER[f.tracker]} never changes the hub.
                </p>
                {!project.mcp?.[f.tracker === "jira" ? "atlassian" : "taskme"] && <p class="note">Also turn on {f.tracker === "jira" ? "Jira and Confluence" : "TaskMe"} under MCP servers below: the assistants reach {TRACKER[f.tracker]} through it.</p>}
              </>
            )}
          </div>
        </div>
      </div>
      <div class="row">
        <button type="button" class="btn pri" id="set-save" disabled={!!why || busy} onClick={() => void run("settings", { edit })}>
          {busy ? "Saving…" : "Save settings"}
        </button>
        {admin && changed && (
          <button type="button" class="btn" id="set-reset" disabled={busy} onClick={() => setF(was)}>
            Undo changes
          </button>
        )}
        {admin && why && <span class="reason">{why}</span>}
      </div>
      {problem}
      <PendingList saves={pending} />
      <HostChecklist host={host} />
      <McpServers />
      <Prices />
      <div class="card" id="set-project">
        <h3>Project</h3>
        <div class="kv">
          <span class="k">Name</span>
          <span>{project.project.name}</span>
          <span class="k">Specifications</span>
          <span>
            <code>
              {project.project.namespace}/{project.project.repo}
            </code>{" "}
            on {host.n} · <code>{project.project.host}</code>
          </span>
          <span class="k">Issue tracker</span>
          <span>{project.tracker.type === "jira" ? `Jira · project key ${project.tracker.project_key ?? ""}` : project.tracker.type === "taskme" ? "TaskMe" : "None: tasks and bugs live in the repository"}</span>
          <span class="k">Engine</span>
          <span>
            <code>{project.engine.id}</code> {project.engine.version}
          </span>
        </div>
        <Teams />
        <AddTeam host={host} />
      </div>
    </>
  );
}
