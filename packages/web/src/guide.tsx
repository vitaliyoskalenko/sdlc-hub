// Your guide: what your role does in the assistant and on the site, and how to start next time.

import { RepoLabels } from "./home.tsx";
import { YourTools } from "./tools.tsx";
import { ConnectCard } from "./connect.tsx";
import { hubCmd, ROLE_CMDS, ROLE_SITE, roleOf } from "./text.ts";
import { Cmd, Info, Link, ruleText, useApp } from "./ui.tsx";
import { hereQuery } from "./where.ts";

const ALL_ROLES = ["po", "pm", "designer", "dev", "qa", "ops", "admin"];

export function Guide() {
  const { me, project, assistant, go, role, setRole } = useApp();
  const roles = me.roles;
  // ?role=qa shows the guide of any role; without it, the role being worked in.
  const asked = hereQuery().get("role");
  const shown = asked && ALL_ROLES.includes(asked) ? asked : role;
  const yours = roles.includes(shown);
  // The commands about a tracker, for the one this project uses.
  const t = project.tracker;
  const cmds = (ROLE_CMDS[shown] ?? [])
    .filter(([c]) => c !== "copy" || (t.type !== "none" && (!!t.mirror_tasks || !!t.mirror_bugs)))
    .map((x): typeof x => (x[0] === "adopt" && x[1] === "jira" && t.type === "taskme" ? ["adopt", "taskme", "map the work already in TaskMe onto features"] : x));
  const site = ROLE_SITE[shown] ?? [];
  // What may be changed: for your own guide all your roles together, for another role that role's paths.
  const rules = yours
    ? [...new Set([...roles.flatMap((r) => project.rules.roles[r] ?? []), ...(me.lead ? project.rules.lead : []), ...(me.lead && project.teams.find((t) => t.id === me.team)?.api_contract ? project.rules.contractLead : [])])]
    : (project.rules.roles[shown] ?? []);
  const pick = (r: string) => {
    if (roles.includes(r)) {
      setRole(r);
      go("/guide");
    } else go("/guide", { role: r });
  };
  const [first, ...rest] = cmds;
  return (
    <>
      <nav class="crumb" aria-label="Breadcrumb">
        <Link to="/help">Help</Link>
        <span aria-hidden="true">›</span>
        <span>What do I do?</span>
      </nav>
      <div class="ph">
        <h1>{yours ? "Your guide" : `Guide for ${roleOf(shown).n}`}</h1>
        <label class="row">
          <span class="muted">Role</span>
          <select id="guide-role" value={shown} onChange={(e) => pick(e.currentTarget.value)}>
            {[...ALL_ROLES].sort((a, b) => Number(roles.includes(b)) - Number(roles.includes(a))).map((r) => (
              <option key={r} value={r}>
                {roleOf(r).n}
                {roles.includes(r) ? ", you" : ""}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ol class="threesteps">
        <li class="card">
          <h2>1. See what waits</h2>
          <p>
            <Link to="/">Open Home</Link>. The top card is your next move.
          </p>
          <details class="more">
            <summary>What else you see on the site</summary>
            <ul>
              {site.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          </details>
        </li>
        <li class="card">
          <h2>2. Do it</h2>
          {first && (
            <>
              <Cmd text={hubCmd(assistant, first[0], first[1])} />
              <span class="muted">In your assistant: {first[2]}.</span>
            </>
          )}
          {rest.length > 0 && (
            <details class="more" id="guide-commands">
              <summary>
                {rest.length} more command{rest.length === 1 ? "" : "s"}
              </summary>
              <ul class="list">
                {rest.map(([c, r, what]) => (
                  <li key={c + r}>
                    <Cmd text={hubCmd(assistant, c, r)} />
                    <span class="muted">{what}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </li>
        <li class="card">
          <h2>3. Save</h2>
          <p>
            Press Save or Sign off. The others see it in about a minute.{" "}
            <Info label="How a save works">
              <span>The hub pushes a branch and opens a merge request in your name. It merges by itself when the check passes; the others see it after their next sync.</span>
            </Info>
          </p>
        </li>
      </ol>
      {yours && <ConnectCard />}
      {yours && <YourTools />}
      <div class="card">
        {yours && (
          <details class="more" id="guide-start">
            <summary>Start the hub again</summary>
            <div>
              <Cmd text={hubCmd(assistant, "start")} />
              <span class="muted">
                Or in a terminal, in <code>{project.project.repo}</code>:
              </span>
              <Cmd text="node hub/cli.js serve" />
              <span class="muted">
                The site opens at <code>http://127.0.0.1:4173</code>.
              </span>
            </div>
          </details>
        )}
        {yours && (
          <details class="more">
            <summary>Your repositories</summary>
            <div>
              <RepoLabels me={me} />
            </div>
          </details>
        )}
        <details class="more" id="guide-files">
          <summary>{yours ? "Files you may change" : `Files ${roleOf(shown).n} may change`}</summary>
          <div>
            <div class="chips">
              {rules.length ? rules.map((x) => <span class="rule" key={x} title={x}>{ruleText(x)}</span>) : <span class="muted">Only sign-offs and confirmations.</span>}
            </div>
            <span class="muted">You can read everything. hub-guard refuses a change to any other file.</span>
          </div>
        </details>
      </div>
    </>
  );
}
