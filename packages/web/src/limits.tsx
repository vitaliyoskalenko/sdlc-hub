// Settings, Restrictions: what no code assistant may do, for the whole project (the admin) and for one team's repository
// (its lead, who only adds). The hub writes the rules into the files the assistants read.

import { claudePermissions, limitFor, limitProblem, LIMIT_PRESETS, presetOf, type LimitDo, type LimitPreset, type LimitRule } from "@sdlc-hub/core/limits-rules";
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { PendingList, useAction } from "./saves.tsx";
import { CopyButton, Dialog, Info, Pill, useApp } from "./ui.tsx";
import { hereQuery } from "./where.ts";

const KINDS: { do: LimitDo; name: string; info: string; verb: string; example: string }[] = [
  { do: "read", name: "Secrets", info: "Files with passwords and keys. The assistant does not open them, so they are not sent to a model.", verb: "read files", example: ".env, or **/secrets/**" },
  { do: "change", name: "Files", info: "The assistant may read them, but not change them.", verb: "change files", example: "migrations/**" },
  { do: "run", name: "Commands", info: "A command is written by its start: git push also covers git push origin main.", verb: "run a command", example: "npm publish" },
  { do: "open", name: "Internet", info: "Sites the assistant opens by itself. A command can still reach a site.", verb: "open a site", example: "example.com, or * for any site" },
];
const PRESETS: [LimitPreset, string][] = [
  ["none", "No restrictions"],
  ["open", "Open: only secrets"],
  ["careful", "Careful, recommended"],
  ["strict", "Strict: every command asks"],
];
const shown = (r: LimitRule) => (r.which === "*" ? (r.do === "open" ? "any site" : r.do === "run" ? "any command" : "any file") : r.which);
const same = (a: LimitRule, b: LimitRule) => a.do === b.do && a.which === b.which && a.when === b.when;

/** The rules of one kind, a line for Never and one for Ask first. */
function Rules({ rules, drop }: { rules: LimitRule[]; drop?: (r: LimitRule) => void }) {
  return (
    <div class="limit-rules">
      {(["never", "ask"] as const).map((when) => {
        const list = rules.filter((r) => r.when === when);
        return list.length ? (
          <div key={when} class="limit-line">
            <b class={when}>{when === "never" ? "Never" : "Ask first"}</b>
            <span class="chips">
              {list.map((r) => (
                <span class={`limit ${when}`} key={r.which} title={r.why}>
                  <code>{shown(r)}</code>
                  {drop && (
                    <button type="button" aria-label={`Remove ${shown(r)}`} title="Remove" data-drop={r.which} onClick={() => drop(r)}>
                      ✕
                    </button>
                  )}
                </span>
              ))}
            </span>
          </div>
        ) : null;
      })}
      {!rules.length && <span class="muted">No rule</span>}
    </div>
  );
}

function Row({ name, info, children }: { name: string; info: string; children: ComponentChildren }) {
  return (
    <div class="limit-row" data-limit={name}>
      <b>
        {name} <Info label={`What ${name} means`}>{info}</Info>
      </b>
      {children}
    </div>
  );
}

function AddLimit({ where, add, close }: { where: string; add: (r: LimitRule) => void; close: () => void }) {
  const [r, setR] = useState<LimitRule>({ do: "run", which: "", when: "never" });
  const kind = KINDS.find((k) => k.do === r.do)!;
  const problem = limitProblem(r);
  return (
    <Dialog id="limit-dialog" title="Add a restriction" close={close}>
      <p class="muted">For {where}</p>
      <label class="fld full">
        <span>The assistant may not</span>
        <select id="lm-do" value={r.do} onChange={(e) => setR({ ...r, do: e.currentTarget.value as LimitDo })}>
          {KINDS.map((k) => (
            <option key={k.do} value={k.do}>
              {k.verb}
            </option>
          ))}
        </select>
      </label>
      <label class="fld full">
        <span>Which</span>
        <input type="text" id="lm-which" value={r.which} placeholder={`For example: ${kind.example}`} onInput={(e) => setR({ ...r, which: e.currentTarget.value })} />
      </label>
      <span class="muted">{r.do === "run" ? "The start of the command is enough." : r.do === "open" ? "* means any site." : "* means any text, ** means any folder."}</span>
      <fieldset class="fld full">
        <span>When it tries</span>
        <div class="checks">
          <label>
            <input type="radio" name="lm-when" id="lm-never" checked={r.when === "never"} onChange={() => setR({ ...r, when: "never" })} /> Stop it
          </label>
          <label>
            <input type="radio" name="lm-when" id="lm-ask" checked={r.when === "ask"} onChange={() => setR({ ...r, when: "ask" })} /> Ask the person first
          </label>
        </div>
      </fieldset>
      <label class="fld full">
        <span>Why (optional)</span>
        <input type="text" id="lm-why" value={r.why ?? ""} maxLength={200} placeholder="Only the pipeline publishes" onInput={(e) => setR({ ...r, why: e.currentTarget.value })} />
      </label>
      <div class="row">
        <button
          type="button"
          class="btn pri"
          id="lm-add"
          disabled={!!problem}
          onClick={() => {
            const { why, ...rest } = r;
            add({ ...rest, which: r.which.trim(), ...(why?.trim() ? { why: why.trim() } : {}) });
            close();
          }}
        >
          Add
        </button>
        <button type="button" class="btn" onClick={close}>
          Cancel
        </button>
        {problem && <span class="reason">{problem}</span>}
      </div>
    </Dialog>
  );
}

function TryIt({ project, team, teamName }: { project: LimitRule[]; team: LimitRule[]; teamName?: string }) {
  const [what, setWhat] = useState<LimitDo>("run");
  const [text, setText] = useState("");
  const from = [...project.map((r) => ({ ...r, by: "Whole project" })), ...team.map((r) => ({ ...r, by: teamName ?? "" }))];
  const hit = limitFor(from, what, text);
  return (
    <div class="card" id="limit-try">
      <h2>Try it</h2>
      <label class="fld full">
        <span>May an assistant…</span>
        <select id="try-do" value={what} onChange={(e) => setWhat(e.currentTarget.value as LimitDo)}>
          {KINDS.map((k) => (
            <option key={k.do} value={k.do}>
              {k.do === "read" ? "read this file?" : k.do === "change" ? "change this file?" : k.do === "run" ? "run this?" : "open this site?"}
            </option>
          ))}
        </select>
      </label>
      <input type="text" id="try-text" aria-label="What to try" value={text} placeholder={what === "run" ? "git push --force" : what === "open" ? "https://example.com" : "src/app.ts"} onInput={(e) => setText(e.currentTarget.value)} />
      {text.trim() && (
        <p id="try-answer">
          {hit ? <Pill kind={hit.when === "never" ? "bad" : "warn"}>{hit.when === "never" ? "Never" : "Asks first"}</Pill> : <Pill kind="ok">No restriction</Pill>}{" "}
          {hit && (
            <span class="muted">
              {hit.by}: <code>{shown(hit)}</code>
              {hit.why ? `. ${hit.why}` : ""}
            </span>
          )}
        </p>
      )}
    </div>
  );
}

function Holds({ rules, noSkip, codex, cursor, admin }: { rules: LimitRule[]; noSkip: boolean; codex: boolean; cursor: boolean; admin: boolean }) {
  const managed = JSON.stringify({ permissions: claudePermissions({ rules, no_skip: noSkip }) }, null, 2);
  return (
    <div class="card" id="limit-holds">
      <h2>
        Does it hold?{" "}
        <Info label="How strong it is">
          <span>The hub writes the rules into the files each assistant reads. They stop mistakes; they are not a wall. A script can still open a file, and a person can change the files on their own machine.</span>
        </Info>
      </h2>
      <div class="kv">
        <span class="k">Claude Code</span>
        <span>all rules</span>
        {codex && (
          <>
            <span class="k">Codex</span>
            <span>commands only, once the person trusts the folder</span>
          </>
        )}
        {cursor && (
          <>
            <span class="k">Cursor</span>
            <span>
              <Pill kind="warn">Not covered yet</Pill>
            </span>
          </>
        )}
      </div>
      {admin && rules.length > 0 && (
        <details class="more">
          <summary>So that nobody can switch it off</summary>
          <div>
            <span>
              Your IT puts this on every computer as Claude Code's <code>managed-settings.json</code>. <CopyButton text={managed} label="Copy the file" />{" "}
              <Info label="Where the file goes">
                <span>
                  macOS: <code>/Library/Application Support/ClaudeCode/</code>
                </span>
                <span>
                  Linux: <code>/etc/claude-code/</code>
                </span>
                <span>
                  Windows: <code>C:\Program Files\ClaudeCode\</code>
                </span>
              </Info>
            </span>
          </div>
        </details>
      )}
    </div>
  );
}

function Editor({ team, host }: { team: { id: string; name: string; repo: string } | null; host: { cr: string } }) {
  const { me, project, saves, savesEnabled } = useApp();
  const { run, busy, problem } = useAction();
  const limits = project.limits ?? { project: { rules: [] }, teams: {} };
  const was = team ? { rules: limits.teams[team.id] ?? [], no_skip: false } : { rules: limits.project.rules, no_skip: !!limits.project.no_skip };
  const [f, setF] = useState(was);
  const [adding, setAdding] = useState(false);
  const admin = me.roles.includes("admin");
  const may = admin || (!!team && me.lead && me.team === team.id);
  const key = (x: typeof f) => JSON.stringify([!!x.no_skip, [...x.rules].map((r) => JSON.stringify([r.do, r.which, r.when, r.why ?? ""])).sort()]);
  const changed = key(f) !== key(was);
  const pending = saves.filter((s) => s.meta?.["kind"] === "limits" && (s.meta?.["team"] ?? null) === (team?.id ?? null) && s.state !== "merged");
  const why = !savesEnabled ? "This checkout has no remote to save to." : pending.length ? "Your earlier change is still waiting to merge." : "";
  const edit = may && !busy;
  const drop = edit ? (r: LimitRule) => setF({ ...f, rules: f.rules.filter((x) => !same(x, r)) }) : undefined;
  const add = (r: LimitRule) => setF({ ...f, rules: [...f.rules.filter((x) => !(x.do === r.do && x.which === r.which)), r] });
  const all = team ? [...limits.project.rules, ...f.rules] : f.rules;
  return (
    <>
      <PendingList saves={pending} />
      <div class="limit-grid">
        <div class="col">
          <section class="card flush" id="limits">
            <div class="row sp cardhead">
              <h2>{team ? `Added by ${team.name}` : "What no assistant may do"}</h2>
              {team ? (
                <code>{team.repo}</code>
              ) : (
                <label class="row">
                  <span class="muted">How strict</span>
                  <select id="limit-preset" value={presetOf(f) ?? "own"} disabled={!edit} onChange={(e) => e.currentTarget.value !== "own" && setF({ rules: LIMIT_PRESETS[e.currentTarget.value as LimitPreset].rules, no_skip: !!LIMIT_PRESETS[e.currentTarget.value as LimitPreset].no_skip })}>
                    {PRESETS.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                    {!presetOf(f) && <option value="own">My own</option>}
                  </select>
                </label>
              )}
            </div>
            {KINDS.filter((k) => !team || f.rules.some((r) => r.do === k.do)).map((k) => (
              <Row key={k.do} name={k.name} info={k.info}>
                <Rules rules={f.rules.filter((r) => r.do === k.do)} {...(drop ? { drop } : {})} />
              </Row>
            ))}
            {team && !f.rules.length && <p class="limit-row muted">This team added nothing. The project's restrictions apply.</p>}
            {!team && (
              <Row name="Skip all questions" info="Claude Code has a mode that runs everything without asking. Without that mode, Ask first really asks.">
                <label class="check-inline">
                  <input type="checkbox" id="limit-noskip" checked={!!f.no_skip} disabled={!edit} onChange={(e) => setF({ ...f, no_skip: e.currentTarget.checked })} /> Never, in every repository
                </label>
              </Row>
            )}
            {may && (
              <div class="limit-row">
                <button type="button" class="btn" id="limit-add" disabled={busy} onClick={() => setAdding(true)}>
                  Add a restriction
                </button>
              </div>
            )}
          </section>
          {team && (
            <section class="card flush" id="limits-project">
              <div class="row sp cardhead">
                <h2>
                  From the whole project <Info label="Why you cannot change these">Only the admin changes them. A team can add, never loosen: the strictest rule wins.</Info>
                </h2>
                {!limits.project.rules.length && <span class="muted">None</span>}
              </div>
              {KINDS.filter((k) => limits.project.rules.some((r) => r.do === k.do)).map((k) => (
                <Row key={k.do} name={k.name} info={k.info}>
                  <Rules rules={limits.project.rules.filter((r) => r.do === k.do)} />
                </Row>
              ))}
            </section>
          )}
        </div>
        <div class="col">
          <TryIt project={team ? limits.project.rules : f.rules} team={team ? f.rules : []} {...(team ? { teamName: team.name } : {})} />
          <Holds rules={all} noSkip={team ? !!limits.project.no_skip : !!f.no_skip} codex={project.settings.assistants.includes("codex")} cursor={project.settings.assistants.includes("cursor")} admin={admin && !team} />
        </div>
      </div>
      {may && (changed || busy) && (
        <div class="savebar" id="limit-bar">
          <span>
            <b>Changed</b> {why ? <span class="reason">{why}</span> : <span class="muted">Saved with a {host.cr}. Team repositories get it as a {host.cr} for their lead</span>}
          </span>
          <span class="row">
            <button type="button" class="btn" disabled={busy} onClick={() => setF(was)}>
              Undo
            </button>
            <button type="button" class="btn pri" id="limit-save" disabled={!!why || busy} onClick={() => void run("limits", { ...(team ? { team: team.id } : { no_skip: !!f.no_skip }), rules: f.rules })}>
              {busy ? "Saving…" : "Save"}
            </button>
          </span>
        </div>
      )}
      {problem}
      {adding && <AddLimit where={team ? team.name : "the whole project"} add={add} close={() => setAdding(false)} />}
    </>
  );
}

export function Restrictions({ host }: { host: { cr: string } }) {
  const { me, project, go } = useApp();
  const asked = hereQuery().get("team");
  // A lead starts at their own team; everyone else at the project.
  const id = asked ?? (me.lead && !me.roles.includes("admin") ? (me.team ?? "") : "");
  const team = project.teams.find((t) => t.id === id) ?? null;
  return (
    <>
      <div class="row">
        <select id="limit-scope" aria-label="For whom" value={team?.id ?? "project"} onChange={(e) => go("/settings", { tab: "limits", team: e.currentTarget.value })}>
          <option value="project">Whole project</option>
          {project.teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <Info label="Two levels">
          <span>The admin sets the rules of the whole project. A team lead adds rules for the team's own repository.</span>
          <span>A team can only add, never loosen.</span>
        </Info>
      </div>
      <Editor key={team?.id ?? ""} team={team} host={host} />
    </>
  );
}
