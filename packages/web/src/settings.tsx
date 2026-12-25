// Settings: what .hub/config.yaml says, and what the admin may change from the site. A change is a save, a merge
// request on config.yaml that only the admin role passes. Repositories, teams and the engine are set at install.

import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api } from "./api.ts";
import type { GuardCheck, Messenger, NotifySend, Price, ProjectInfo } from "./api.ts";
import { hereQuery } from "./where.ts";
import { Restrictions } from "./limits.tsx";
import { QaGroups, WaysOfWorking } from "./qagroups.tsx";
import { ServerSettings } from "./servers.tsx";
import { PendingList, useAction } from "./saves.tsx";
import { roleOf } from "./text.ts";
import { CopyButton, hostSecretsUrl, Info, Pill, useApp } from "./ui.tsx";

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

type Form = { mode: "enforce" | "advisory"; checks: Record<GuardCheck, boolean>; codex: boolean; cursor: boolean; headless: boolean; confluence: string; figma: string; tracker: ProjectInfo["tracker"]["type"]; jiraUrl: string; jiraKey: string; copyTasks: boolean; copyBugs: boolean; docs: boolean; mcp: Servers; messenger: Messenger | "none"; channel: string; send: NotifySend; quiet: NonNullable<NonNullable<ProjectInfo["notify"]>["quiet"]> | null; remind: number };
type Server = NonNullable<ProjectInfo["mcp"]>[string];
type Servers = Record<string, Server>;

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
  // Jira and Confluence share one server, so documents are chosen by their link, or by that server without Jira.
  docs: !!p.settings.links.confluence || (!!p.mcp?.["atlassian"] && p.tracker.type !== "jira"),
  mcp: { ...(p.mcp ?? {}) },
  messenger: p.notify?.to ?? "none",
  channel: p.notify?.channel ?? "",
  send: p.notify?.send ?? "needs",
  quiet: p.notify?.quiet ? { ...p.notify.quiet } : null,
  remind: p.notify?.remind_days ?? 0,
});

const notifyOf = (f: Form) => (f.messenger === "none" ? null : { to: f.messenger, ...(f.channel.trim() ? { channel: f.channel.trim() } : {}), send: f.send, ...(f.quiet ? { quiet: f.quiet } : {}), ...(f.remind ? { remind_days: f.remind } : {}) });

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
  if (JSON.stringify(notifyOf(f)) !== JSON.stringify(notifyOf(was))) edit["notify"] = notifyOf(f);
  const ids = [...new Set([...Object.keys(was.mcp), ...Object.keys(f.mcp)])].filter((id) => JSON.stringify(was.mcp[id]) !== JSON.stringify(f.mcp[id]));
  if (ids.length) edit["mcp"] = Object.fromEntries(ids.map((id) => [id, f.mcp[id] ?? null]));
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
      <h2>{host.n} setup</h2>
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
  const [editing, setEditing] = useState<{ id: string; name: string; repo: string; kind: string; test: string; api_contract: boolean; released_by: "ops" | "lead" } | null>(null);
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
              <th>Released by</th>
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
                    <select aria-label="Released by" value={editing.released_by} onChange={(e) => setEditing({ ...editing, released_by: e.currentTarget.value as "ops" | "lead" })}>
                      <option value="ops">Ops</option>
                      <option value="lead">the team's lead</option>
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
                    {t.name}{" "}
                    {t.api_contract ? <Pill kind="info">API contract</Pill> : null}
                  </td>
                  <td class="nw">
                    <code>{t.repo}</code>
                  </td>
                  <td class="nw">{t.kind}</td>
                  <td class="nw">{t.released_by === "lead" ? "its lead" : "Ops"}</td>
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
                          <button type="button" class="btn sm" data-edit-team={t.id} disabled={!savesEnabled || busy} onClick={() => setEditing({ id: t.id, name: t.name, repo: t.repo.startsWith(ns) ? t.repo.slice(ns.length) : t.repo, kind: t.kind, test: t.test ?? "", api_contract: !!t.api_contract, released_by: t.released_by ?? "ops" })}>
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
      {admin && <p class="muted">Before removing a team, move its people to another one.</p>}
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

const MCP_ROLES = ["po", "pm", "designer", "dev", "qa", "ops"];

type SetForm = (f: Form) => void;

/** Who uses a tool: the roles whose assistants get its server. */
function Roles({ id, f, setF, disabled }: { id: string; f: Form; setF: SetForm; disabled: boolean }) {
  const server = f.mcp[id];
  if (!server) return null;
  return (
    <div class="set-part">
      <b>
        Who uses it{" "}
        <Info label="How people get it">
          <span>The assistants of these roles get it. Each person signs in from their own assistant; the hub keeps no password or token.</span>
          <span>One role must stay. To remove the last, choose None.</span>
          <code>{server.url ?? [server.command, ...(server.args ?? [])].join(" ")}</code>
        </Info>
      </b>
      <span class="checks" role="group" aria-label={`Roles that use ${id}`}>
        {MCP_ROLES.map((r) => (
          <label key={r}>
            <input
              type="checkbox"
              data-mcp-role={`${id}:${r}`}
              checked={server.roles.includes(r)}
              disabled={disabled || (server.roles.length === 1 && server.roles[0] === r)}
              onChange={(e) => setF({ ...f, mcp: { ...f.mcp, [id]: { ...server, roles: e.currentTarget.checked ? [...server.roles, r] : server.roles.filter((x) => x !== r) } } })}
            />{" "}
            {roleOf(r).s}
          </label>
        ))}
      </span>
    </div>
  );
}

/** One kind of tool: its name, a list to choose one from, and whether the assistants reach it. */
function Tool({ id, title, text, value, options, pick, on, state, disabled, must, children }: { id: string; title: string; text: string; value: string; options: [string, string][]; pick: (v: string) => void; on: boolean; /** The badge, when it is not about the assistants. */ state?: ComponentChildren; disabled: boolean; /** Something in the details has to be filled in. */ must?: boolean; children?: ComponentChildren }) {
  // A new choice opens its details, so what it still needs is in sight.
  const [open, setOpen] = useState(false);
  return (
    <div class="toolrow" data-tool-kind={id}>
      <span>
        <b>{title}</b>
        <span class="under">{text}</span>
      </span>
      <select id={`set-${id}`} aria-label={title} value={value} disabled={disabled} onChange={(e) => (setOpen(e.currentTarget.value !== "none"), pick(e.currentTarget.value))}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <span class="toolrow-state">{value === "none" ? <span class="muted">Not used</span> : state ? state : on ? <Pill kind="ok">On for the project</Pill> : <Pill kind="warn">Assistants do not have it</Pill>}</span>
      {value !== "none" && (
        <details class="more toolrow-more" open={open || !!must} onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary>Details</summary>
          <div>{children}</div>
        </details>
      )}
    </div>
  );
}

/** Where to make the webhook of each messenger: its own page for people who may. */
const WEBHOOK: Record<Messenger, { how: string; href?: string }> = {
  slack: { how: "Add an incoming webhook to a Slack app and pick the channel", href: "https://api.slack.com/apps" },
  discord: { how: "In the channel's settings: Integrations, Webhooks, New webhook" },
  rocketchat: { how: "In Administration: Integrations, New, Incoming, and pick the channel" },
};
const SEND: [NotifySend, string, string][] = [
  ["needs", "Only what needs someone", "A step is ready, came back or needs a sign-off; a new bug or a retest; a red pipeline; an overdue question."],
  ["everything", "Everything", "All of that, every step, every bug's status, and releases."],
  ["releases", "Only releases", "The go or no-go, each stage of the rollout, and the release."],
];

/** The messenger: which one, where its address belongs, what is sent, and how the last messages went. */
function Notifications({ f, setF, disabled }: { f: Form; setF: SetForm; disabled: boolean }) {
  const { project } = useApp();
  const n = project.notify;
  if (!n) return null;
  const m = n.options.find((x) => x.id === f.messenger);
  const host = project.project.provider === "github" ? { n: "GitHub", v: "secret" } : { n: "GitLab", v: "variable" };
  const saved = !!m && n.to === m.id;
  const failed = saved ? n.last[0]?.error : undefined;
  const state = failed ? <Pill kind="bad">Last message failed</Pill> : saved && n.reached ? <Pill kind="ok">Connected</Pill> : <Pill kind="warn">{saved ? "Needs its address" : "Not saved yet"}</Pill>;
  const steps = m && (
    <ol class="set-steps">
      <li>
        {WEBHOOK[m.id].how}
        {WEBHOOK[m.id].href && (
          <>
            {" "}
            <a href={WEBHOOK[m.id].href} target="_blank" rel="noreferrer">
              Open {m.name} ↗
            </a>
          </>
        )}
      </li>
      <li>
        Keep its address in {host.n} as the {host.v} <code>{m.variable}</code> <CopyButton text={m.variable} />{" "}
        <a href={hostSecretsUrl(project)} target="_blank" rel="noreferrer">
          Open {host.v}s ↗
        </a>{" "}
        <Info label="How to keep the address">
          <span>Anyone who has the address can write to the channel, so it never goes into a file or this site.</span>
          {host.v === "variable" && <span>Tick Masked and Protected, and untick Expand variable reference.</span>}
          <span>The pipeline on main sends the messages, so they arrive even when nobody has the site open.</span>
        </Info>
      </li>
      <li>Save here. After the merge the channel gets its first message.</li>
    </ol>
  );
  return (
    <Tool id="notify" title="Notifications" text="Messages to the team's channel" value={f.messenger} options={[["none", "None"], ...n.options.map((x): [string, string] => [x.id, x.name])]} pick={(v) => setF({ ...f, messenger: v as Form["messenger"] })} on state={state} disabled={disabled}>
      {failed && <p class="reason">{failed}</p>}
      {saved && n.reached ? (
        <details class="more">
          <summary>Change the address</summary>
          <div>{steps}</div>
        </details>
      ) : (
        steps
      )}
      <div class="form">
        <label class="fld">
          <span>Channel name</span>
          <input type="text" id="set-channel" value={f.channel} disabled={disabled} maxLength={80} placeholder="#product-hub" onInput={(e) => setF({ ...f, channel: e.currentTarget.value })} />
        </label>
        <label class="fld">
          <span>What to send</span>
          <select id="set-send" value={f.send} disabled={disabled} onChange={(e) => setF({ ...f, send: e.currentTarget.value as NotifySend })}>
            {SEND.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label class="fld">
          <span>Remind when nobody moves</span>
          <select id="set-remind" value={String(f.remind)} disabled={disabled || f.send === "releases"} onChange={(e) => setF({ ...f, remind: Number(e.currentTarget.value) })}>
            {[...new Set([0, 1, 2, 3, 5, 7, f.remind])].sort((a, b) => a - b).map((d) => (
              <option key={d} value={d}>
                {d ? `After ${d} day${d === 1 ? "" : "s"}` : "Never"}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div class="row" id="set-quiet-row">
        <label class="switch">
          <input type="checkbox" id="set-quiet" checked={!!f.quiet} disabled={disabled} onChange={(e) => setF({ ...f, quiet: e.currentTarget.checked ? { from: "20:00", to: "08:00", zone: Intl.DateTimeFormat().resolvedOptions().timeZone, weekends: true } : null })} /> Quiet hours
        </label>
        {f.quiet && (
          <>
            <input type="time" id="set-quiet-from" aria-label="Quiet from" value={f.quiet.from} disabled={disabled} onInput={(e) => e.currentTarget.value && setF({ ...f, quiet: { ...f.quiet!, from: e.currentTarget.value } })} />
            <span>to</span>
            <input type="time" id="set-quiet-to" aria-label="Quiet until" value={f.quiet.to} disabled={disabled} onInput={(e) => e.currentTarget.value && setF({ ...f, quiet: { ...f.quiet!, to: e.currentTarget.value } })} />
            <span class="muted">{f.quiet.zone}</span>
            <label class="switch">
              <input type="checkbox" id="set-weekends" checked={!!f.quiet.weekends} disabled={disabled} onChange={(e) => { const { weekends: _w, ...q } = f.quiet!; setF({ ...f, quiet: e.currentTarget.checked ? { ...q, weekends: true } : q }); }} /> Weekends too
            </label>
          </>
        )}
        <Info label="When messages come">
          <span>A message goes out with a merge into main. What happens in quiet hours is said by the first run after them.</span>
          <span>For reminders and for messages on time, add a pipeline schedule on main in {host.n}, for example each hour.</span>
        </Info>
      </div>
      <span class="muted">{SEND.find(([v]) => v === f.send)![2]}</span>
      {saved && n.last.length > 0 && (
        <details class="more" id="set-last-messages">
          <summary>Last messages ({n.last.length})</summary>
          <ul class="set-last">
            {n.last.map((x) => (
              <li key={x.at + x.text}>
                <Pill kind={x.error ? "bad" : "ok"}>{x.error ? "Failed" : "Sent"}</Pill>
                <span>
                  {x.text}
                  {x.more ? <span class="muted"> and {x.more} more</span> : null}
                </span>
                <span class="muted nw">{x.at.slice(0, 10)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Tool>
  );
}

/** The tools of the project, one choice for each job; what is chosen decides which servers the assistants get. */
function Integrations({ f, setF, disabled }: { f: Form; setF: SetForm; disabled: boolean }) {
  const { project } = useApp();
  const presets = project.mcpPresets ?? [];
  const preset = (id: string) => presets.find((x) => x.id === id);
  const code = project.project.provider;
  const known = new Set(presets.map((x) => x.id));
  const others = Object.keys({ ...(project.mcp ?? {}), ...f.mcp }).filter((id) => !known.has(id));
  /** The servers with these on and those off; one already on keeps the roles it has. */
  const servers = (on: string[], off: string[]): Servers => {
    const next = { ...f.mcp };
    for (const id of off) delete next[id];
    for (const id of on) if (!next[id] && preset(id)) next[id] = project.mcp?.[id] ?? preset(id)!.server;
    return next;
  };
  const oneServer = (id: string) => (v: string) => setF({ ...f, mcp: v === "none" ? servers([], [id]) : servers([id], []) });
  const pickTracker = (v: string) => {
    const tracker = v as Form["tracker"];
    const off = [...(tracker !== "taskme" ? ["taskme"] : []), ...(tracker !== "jira" && !f.docs ? ["atlassian"] : [])];
    setF({ ...f, tracker, mcp: servers(tracker === "jira" ? ["atlassian"] : tracker === "taskme" ? ["taskme"] : [], off) });
  };
  const pickDocs = (v: string) => setF(v === "none" ? { ...f, docs: false, confluence: "", mcp: servers([], f.tracker === "jira" ? [] : ["atlassian"]) } : { ...f, docs: true, mcp: servers(["atlassian"], []) });
  const turnOn = (id: string) =>
    !f.mcp[id] && !disabled ? (
      <button type="button" class="btn sm" data-turn-on={id} onClick={() => setF({ ...f, mcp: servers([id], []) })}>
        Give it to the assistants
      </button>
    ) : null;
  const server = f.tracker === "jira" ? "atlassian" : "taskme";
  return (
    <>
      <p class="muted">
        Choose one tool for each job.{" "}
        <Info label="What a choice does">
          <span>The assistants of the roles that use a tool get it, and each step is told which tools it has. Each person connects it once from Home.</span>
        </Info>
      </p>
      <div class="card flush toolset" id="set-integrations">
        <Tool id="tracker-type" title="Tasks" text="Tasks and bugs can be copied there" value={f.tracker} options={[["none", "None"], ["jira", "Jira"], ["taskme", "TaskMe"]]} pick={pickTracker} on={!!f.mcp[server]} disabled={disabled} must={f.tracker === "jira" && (!f.jiraUrl.trim() || !f.jiraKey.trim())}>
          {f.tracker === "jira" && (
            <div class="form">
              <label class="fld">
                <span>Jira address</span>
                <input type="url" id="set-jira-url" value={f.jiraUrl} disabled={disabled} placeholder="https://" onInput={(e) => setF({ ...f, jiraUrl: e.currentTarget.value })} />
              </label>
              <label class="fld">
                <span>Project key</span>
                <input type="text" id="set-jira-key" value={f.jiraKey} disabled={disabled} placeholder="SHOP" onInput={(e) => setF({ ...f, jiraKey: e.currentTarget.value })} />
              </label>
            </div>
          )}
          <div class="set-part">
            <b>
              What is copied{" "}
              <Info label="How the copy works">
                <span>
                  One way, when someone runs <code>/hub:copy</code>. What people change in {TRACKER[f.tracker]} never changes the hub: tasks and bugs live in the repository.
                </span>
              </Info>
            </b>
            <span class="checks">
              <label>
                <input type="checkbox" id="set-copy-tasks" checked={f.copyTasks} disabled={disabled} onChange={(e) => setF({ ...f, copyTasks: e.currentTarget.checked })} /> Tasks
              </label>
              <label>
                <input type="checkbox" id="set-copy-bugs" checked={f.copyBugs} disabled={disabled} onChange={(e) => setF({ ...f, copyBugs: e.currentTarget.checked })} /> Bugs
              </label>
            </span>
          </div>
          {turnOn(server)}
          <Roles id={server} f={f} setF={setF} disabled={disabled} />
        </Tool>
        <Tool id="design" title="Design" text="Screens and colours" value={f.mcp["figma"] || f.figma ? "figma" : "none"} options={[["none", "None"], ["figma", "Figma"]]} pick={(v) => setF({ ...f, ...(v === "none" ? { figma: "" } : {}), mcp: v === "none" ? servers([], ["figma"]) : servers(["figma"], []) })} on={!!f.mcp["figma"]} disabled={disabled}>
          <label class="fld full">
            <span>Figma file of the product</span>
            <input type="url" id="set-figma" value={f.figma} disabled={disabled} placeholder="https://" onInput={(e) => setF({ ...f, figma: e.currentTarget.value })} />
          </label>
          {turnOn("figma")}
          <Roles id="figma" f={f} setF={setF} disabled={disabled} />
        </Tool>
        <Tool id="docs" title="Documents" text="Pages of the company" value={f.docs ? "confluence" : "none"} options={[["none", "None"], ["confluence", "Confluence"]]} pick={pickDocs} on={!!f.mcp["atlassian"]} disabled={disabled}>
          <label class="fld full">
            <span>Confluence space</span>
            <input type="url" id="set-confluence" value={f.confluence} disabled={disabled} placeholder="https://" onInput={(e) => setF({ ...f, confluence: e.currentTarget.value })} />
          </label>
          {turnOn("atlassian")}
          {f.tracker === "jira" ? <span class="muted">It shares one connection with Jira: who uses it is under Tasks.</span> : <Roles id="atlassian" f={f} setF={setF} disabled={disabled} />}
        </Tool>
        <Tool id="browser" title="Browser for tests" text="The assistant opens the test server in it" value={f.mcp["playwright"] ? "playwright" : "none"} options={[["none", "None"], ["playwright", "Playwright"]]} pick={oneServer("playwright")} on disabled={disabled}>
          <Roles id="playwright" f={f} setF={setF} disabled={disabled} />
        </Tool>
        {preset(code) && (
          <Tool id="code" title="Code" text="The assistant reads requests and pipelines" value={f.mcp[code] ? code : "none"} options={[["none", "None"], [code, preset(code)!.name]]} pick={oneServer(code)} on disabled={disabled}>
            <Roles id={code} f={f} setF={setF} disabled={disabled} />
          </Tool>
        )}
        <Notifications f={f} setF={setF} disabled={disabled} />
      </div>
      {others.length > 0 && (
        <details class="card fold" id="set-others">
          <summary>Other tools ({others.length})</summary>
          {others.map((id) => (
            <div class="set-part" key={id} data-mcp={id}>
              <span class="row sp">
                <b>{id}</b>
                <button type="button" class="btn sm" disabled={disabled} onClick={() => setF({ ...f, mcp: f.mcp[id] ? servers([], [id]) : { ...f.mcp, [id]: project.mcp![id]! } })}>
                  {f.mcp[id] ? "Remove" : "Keep"}
                </button>
              </span>
              <Roles id={id} f={f} setF={setF} disabled={disabled} />
            </div>
          ))}
        </details>
      )}
    </>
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
      <h2>
        USD per million tokens{" "}
        <Info label="Where the prices come from">
          <span>The provider's price list, read on {asOf}. Costs say what the work would cost at these prices; on seats nobody bills per token.</span>
          <span>Your own price wins for that model and every model id it starts.</span>
        </Info>
      </h2>
      <div id="prices-table">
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
      </div>
      {problem}
    </div>
  );
}

const TABS: [string, string][] = [
  ["integrations", "Integrations"],
  ["checks", "Checks"],
  ["assistants", "Assistants"],
  ["limits", "Restrictions"],
  ["teams", "Teams"],
  ["servers", "Servers"],
  ["prices", "Prices"],
  ["host", ""],
];

export function Settings() {
  const { me, project, saves, savesEnabled, go } = useApp();
  const admin = me.roles.includes("admin");
  const was = formOf(project);
  const [f, setF] = useState<Form>(was);
  const { run, busy, problem } = useAction();
  const pending = saves.filter((s) => s.meta?.["kind"] === "settings" && s.state !== "merged");
  const edit = editOf(was, f);
  const changed = Object.keys(edit).length > 0;
  const dis = !admin || busy;
  const why = !admin ? `Only the admin changes Settings. As ${me.roles.map((r) => roleOf(r).n).join(" and ")} you can read them.` : !savesEnabled ? "This checkout has no remote to save to." : !changed ? "Change something first." : f.tracker === "jira" && (!f.jiraUrl.trim() || !f.jiraKey.trim()) ? "Jira needs an address and a project key." : f.channel.includes("://") ? "Write the channel's name, not its address." : pending.length ? "Your earlier change to Settings is still waiting to merge." : "";
  const host = project.project.provider === "github" ? { n: "GitHub", cr: "pull request" } : { n: "GitLab", cr: "merge request" };
  const g = project.settings.guard;
  const off = CHECKS.filter(([k]) => !g.checks[k]).map(([, t]) => t.toLowerCase());

  const asked = hereQuery().get("tab") ?? "";
  const tabs = TABS.map(([id, l]): [string, string] => [id, l || host.n]).filter(([id]) => id !== "host" || admin);
  const tab = tabs.some(([id]) => id === asked) ? asked : "integrations";
  const n = Object.keys(edit).length;
  // The choices of every tab but Teams and Prices, which save row by row, go in one save.
  const bar = admin && ((changed && tab !== "teams" && tab !== "prices" && tab !== "limits" && tab !== "servers") || busy);
  return (
    <>
      <h1>Settings</h1>
      <div class="tabs" role="tablist">
        {tabs.map(([id, l]) => (
          <button type="button" class="tab" role="tab" key={id} data-stab={id} aria-selected={id === tab} onClick={() => go("/settings", { tab: id })}>
            {l}
          </button>
        ))}
      </div>
      {!admin && !(tab === "limits" && me.lead) && <p class="note">{why}</p>}
      {admin && !savesEnabled && <p class="note warn">{why}</p>}
      <PendingList saves={pending} />
      {tab === "integrations" && <Integrations f={f} setF={setF} disabled={dis} />}
      {tab === "checks" && (
        <div class="card" id="set-guard">
          <h2>
            How strict the check before a merge is{" "}
            <Info label="What it always guards">
              <span>
                Whatever you choose, only the admin changes <code>.hub/</code>, <code>hub/</code>, the assistants' files and CI files: they run on every machine. The settings on <code>main</code> judge a change, so a change cannot loosen its own check.
              </span>
            </Info>
          </h2>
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
          {!project.settings.autoMerge && <p class="muted">This project has no auto-merge on {host.n}: every {host.cr} waits for someone to merge it.</p>}
        </div>
      )}
      {tab === "assistants" && <WaysOfWorking />}
      {tab === "assistants" && (
          <div class="card" id="set-assistants">
            <h2>Which assistants people may use</h2>
            <div class="checks">
              {ASSISTANTS.map(([k, n]) => (
                <label key={k}>
                  <input type="checkbox" id={`set-asst-${k}`} checked={k === "claude" || f[k as "codex"]} disabled={k === "claude" || dis} onChange={(e) => setF({ ...f, [k]: (e.target as HTMLInputElement).checked })} /> {n}
                </label>
              ))}
            </div>
            <p class="muted">Claude Code is always on. A newly allowed assistant gets its files with the next install run.</p>
            <h2>Checks without a person</h2>
            <label class="switch">
              <input type="checkbox" id="set-headless" checked={f.headless} disabled={dis} onChange={(e) => setF({ ...f, headless: (e.target as HTMLInputElement).checked })} /> Allow "Validate now" from the site
            </label>
            <p class="muted">The site starts the person's own assistant, read only, with a limit.</p>
          </div>
      )}
      {tab === "limits" && <Restrictions host={host} />}
      {tab === "servers" && <ServerSettings host={host} waiting={pending.some((s) => s.state === "pending" || s.state === "queued")} />}
      {tab === "prices" && <Prices />}
      {tab === "host" && <HostChecklist host={host} />}
      {tab === "teams" && (
      <div class="card" id="set-project">
        <h2>{project.project.name}</h2>
        <div class="kv">
          <span class="k">Specifications</span>
          <span>
            <code>
              {project.project.namespace}/{project.project.repo}
            </code>{" "}
            on {host.n} · <code>{project.project.host}</code>
          </span>
          <span class="k">Way of working</span>
          <span>
            <code>{project.engine.id}</code> {project.engine.version}
          </span>
        </div>
        <Teams />
        <AddTeam host={host} />
      </div>
      )}
      {tab === "teams" && <QaGroups host={host} waiting={pending.some((s) => s.state === "pending" || s.state === "queued")} />}
      {bar && (
        <div class="savebar" id="set-bar">
          <span>
            <b>
              {n} change{n === 1 ? "" : "s"}
            </b>{" "}
            {why ? <span class="reason">{why}</span> : <span class="muted">Saved with a {host.cr}</span>}
          </span>
          <span class="row">
            <button type="button" class="btn" id="set-reset" disabled={busy} onClick={() => setF(was)}>
              Undo
            </button>
            <button type="button" class="btn pri" id="set-save" disabled={!!why || busy} onClick={() => void run("settings", { edit })}>
              {busy ? "Saving…" : "Save"}
            </button>
          </span>
        </div>
      )}
      {problem}
    </>
  );
}
