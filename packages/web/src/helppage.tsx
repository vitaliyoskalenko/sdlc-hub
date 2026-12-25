// Help: a search over everything it holds, and four ways in: what do I do, something is wrong, set up, look it up.

import { Fragment, type ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { COMMANDS, hubCmd, roleOf, STATUS, STEP } from "./text.ts";
import { Info, Link, Pill, RoleChip, roleLabel, StatusPill, useApp } from "./ui.tsx";
import { hereQuery, hereSection } from "./where.ts";

/** [question, answer]; the first ones are asked most. */
const TROUBLE: [string, string][] = [
  ["My save was refused", "Open the save: it names the file and the rule it broke. If your role should allow it, ask the admin."],
  ["I see no Sign off button", "Another person signs this step, or its result is not pushed yet. With several roles, you sign only in the role the step needs."],
  ["A step says To recheck", "Something it is built on changed. Open the step to see what and by whom. Run it again, or press No change needed."],
  ["My save waits to merge", "The check takes about a minute. Then it merges by itself."],
  ["My save conflicts", "Someone changed the same lines first. Keep mine puts yours on top; Use the newer one drops it."],
  ["My save is queued", "The git host cannot be reached. The save is sent when the network is back."],
  ["My key is not accepted", "It is missing, expired or revoked. Run your setup script again; the save is sent after it."],
  ["The site is read only", "A newer hub is on main, or this folder has no remote. Run node hub/cli.js sync and start the site again."],
  ["I am not in roles.yaml", "Ask the admin to add you on the Team page, then run your setup script."],
  ["The tasks of a team are missing", "Its pipeline has not sent them yet. The team's lead merges the hub-report merge request once."],
  ["Costs show nothing for a step", "They arrive after people sync. A step shows only when three people or more worked on it, so no number names one person."],
  ["I need help with a command", "Press the i beside it."],
];

const STATUS_TEXT: Record<keyof typeof STATUS, string> = {
  ready: "Nobody started yet.",
  running: "Someone works on it.",
  signoff: "Waits for a person to approve.",
  done: "Finished, and approved when it needs that.",
  returned: "Sent back with a reason. It runs again.",
  blocked: "Another team must finish something first, or a test is red.",
  todo: "An earlier step comes first.",
  skipped: "Not needed on this route, or without a user interface.",
  missed: "Needed, but there is no result while later steps have one.",
};

const WORDS: [string, string][] = [
  ["Step", "One of the 20 steps of the flow. Each belongs to one role."],
  ["Engine stage, hub step", "Your assistant does an engine stage with you. The hub runs or records a hub step."],
  ["Gate, sign-off, return", "A gate is what a step needs to move on. A sign-off is a person's approval. A return sends the step back with a reason."],
  ["Route", "Quick, standard or full: how many steps a feature needs."],
  ["Recheck", "Done, but something it was built on changed."],
  ["hub-guard", "The check before every merge. It refuses a change outside your role's files."],
  ["hub-state", "A branch with test runs and costs. The site shows it, but never trusts it for a gate."],
  ["The i button", "A short explanation, or how to write a command."],
];

const KEYS: [string[], string][] = [
  [["g", "h"], "Home"],
  [["g", "f"], "Features"],
  [["g", "r"], "Releases"],
  [["g", "t"], "Team"],
  [["g", "s"], "Settings"],
  [["g", "g"], "Your guide"],
  [["/"], "Find a feature"],
  [["?"], "This list"],
  [["Esc"], "Close what is open"],
];

/** The commands by how often a person needs them. */
const GROUPS: [string, string[]][] = [
  ["Every day", ["start", "next", "status"]],
  ["Decide", ["signoff", "return", "decide"]],
  ["Check", ["validate", "cases", "verify", "bug", "test"]],
];

const GUIDE_LINKS: { id: string; title: string; links: [to: string, label: string, hint: string][] }[] = [
  {
    id: "help-everyone",
    title: "For you",
    links: [
      ["/guides/people#the-person-runs-the-script", "Set up your machine", "The setup script and what it needs"],
      ["/guides/people#every-day", "Every day", "Start the site, sync, check your setup"],
      ["/guides/changes", "When something changes under your step", "Why a step asks for a recheck"],
      ["/guides/keys", "Usage, keys and hub-state", "Where your token usage goes and who reads it"],
      ["/adopt", "Import existing work", "Figma, Jira, TaskMe, Confluence or code you already have"],
    ],
  },
  {
    id: "help-admin",
    title: "For the admin",
    links: [
      ["/guides/gitlab", "Install on GitLab", "Tokens, what Install creates, renewing a token"],
      ["/guides/github", "Install on GitHub", "Organization settings, the token, the ruleset"],
      ["/guides/people#the-admin-adds-a-person", "Add people", "The Team page and the setup scripts"],
      ["/guides/settings", "Settings", "How strict hub-guard is, and the rest"],
    ],
  },
];

const TABS: [string, string][] = [
  ["commands", "Commands"],
  ["statuses", "Statuses"],
  ["words", "Words"],
  ["flow", "The flow"],
  ["keys", "Shortcuts"],
];
/** The sections of the former one-page Help, which links and the ? key still name. */
const SECTION: Record<string, { show: string; tab?: string }> = {
  "help-commands": { show: "lookup", tab: "commands" },
  "help-statuses": { show: "lookup", tab: "statuses" },
  "help-recheck": { show: "lookup", tab: "statuses" },
  words: { show: "lookup", tab: "words" },
  "help-flow": { show: "lookup", tab: "flow" },
  "help-keys": { show: "lookup", tab: "keys" },
  "help-trouble": { show: "wrong" },
  "help-guides": { show: "setup" },
};

const TITLE: Record<string, string> = { wrong: "Something is wrong", setup: "Set up", lookup: "Look it up" };

const Fold = ({ q, a }: { q: string; a: string }) => (
  <details class="more qa">
    <summary>{q}</summary>
    <div>{a}</div>
  </details>
);

export function Help() {
  const { me, project } = useApp();
  const [find, setFind] = useState("");
  const q = hereQuery();
  const at = q.get("show") ? { show: q.get("show")!, tab: q.get("tab") ?? undefined } : SECTION[hereSection()];
  if (at && TITLE[at.show])
    return (
      <>
        <nav class="crumb" aria-label="Breadcrumb">
          <Link to="/help">Help</Link>
          <span aria-hidden="true">›</span>
          <span>{TITLE[at.show]}</span>
        </nav>
        <h1>{TITLE[at.show]}</h1>
        {at.show === "wrong" ? <Trouble /> : at.show === "setup" ? <Setup /> : <LookUp tab={at.tab ?? "commands"} />}
      </>
    );
  const door = (to: string, params: Record<string, string>, title: string, text: string) => (
    <Link class="card door" to={to} params={params}>
      <b>{title}</b>
      <span class="muted">{text}</span>
    </Link>
  );
  return (
    <div class="helphome">
      <h1>Help</h1>
      <input type="search" id="help-find" class="findbig" aria-label="Search in Help" placeholder="What do you need?" value={find} onInput={(e) => setFind(e.currentTarget.value)} />
      {find.trim().length > 1 ? (
        <Found text={find} />
      ) : (
        <>
          <div class="doors">
            {door("/guide", {}, "What do I do?", `Your steps, as ${roleLabel(me, project)}`)}
            {door("/help", { show: "wrong" }, "Something is wrong", "Short answers")}
            {door("/help", { show: "setup" }, "Set up", "Install, people, your computer")}
            {door("/help", { show: "lookup" }, "Look it up", "Commands, statuses, words, the flow")}
          </div>
          <div class="card">
            <h2>Asked most</h2>
            {TROUBLE.slice(0, 3).map(([x, a]) => (
              <Fold key={x} q={x} a={a} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/** What matches in every part of Help; a click opens it. */
function Found({ text }: { text: string }) {
  const { assistant, help, go } = useApp();
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const all: { kind: string; title: string; text: string; open?: () => void }[] = [
    ...TROUBLE.map(([title, t]) => ({ kind: "Problem", title, text: t })),
    ...Object.entries(COMMANDS).map(([k, c]) => ({ kind: "Command", title: `${hubCmd(assistant, k)} · ${c.title}`, text: c.what, open: () => help(hubCmd(assistant, k)) })),
    ...GUIDE_LINKS.flatMap((g) => g.links.map(([to, title, t]) => ({ kind: "Guide", title, text: t, open: () => go(to) }))),
    ...(Object.keys(STATUS) as (keyof typeof STATUS)[]).map((k) => ({ kind: "Status", title: STATUS[k][1], text: STATUS_TEXT[k] })),
    ...WORDS.map(([title, t]) => ({ kind: "Word", title, text: t })),
  ];
  const score = (x: (typeof all)[number]) => (words.every((w) => x.title.toLowerCase().includes(w)) ? 2 : words.every((w) => `${x.title} ${x.text}`.toLowerCase().includes(w)) ? 1 : 0);
  const hits = all.map((x) => ({ x, n: score(x) })).filter((h) => h.n).sort((a, b) => b.n - a.n).slice(0, 12);
  return (
    <div class="card" id="help-found" aria-live="polite">
      {hits.length === 0 && <p class="muted">Nothing found. Try one word, for example save, bug or token.</p>}
      {hits.map(({ x }) => (
        <div class="hit" key={x.kind + x.title}>
          <span class="tag">{x.kind}</span>
          <span>
            {x.open ? (
              <button type="button" class="linkbtn" onClick={x.open}>
                {x.title}
              </button>
            ) : (
              <b>{x.title}</b>
            )}
            <span class="under">{x.text}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

function Trouble() {
  return (
    <div class="card" id="help-trouble">
      {TROUBLE.map(([q, a]) => (
        <Fold key={q} q={q} a={a} />
      ))}
    </div>
  );
}

function Setup() {
  return (
    <div class="grid2" id="help-guides">
      {GUIDE_LINKS.map((g) => (
        <div class="card" id={g.id} key={g.id}>
          <h2>{g.title}</h2>
          <ul class="helplist">
            {g.links.map(([to, label, hint]) => (
              <li key={to}>
                <Link to={to}>{label}</Link>
                <span class="muted">{hint}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function LookUp({ tab }: { tab: string }) {
  const { go } = useApp();
  const parts: Record<string, () => ComponentChildren> = { commands: () => <Commands />, statuses: () => <Statuses />, words: () => <Words />, flow: () => <Steps />, keys: () => <Shortcuts /> };
  const on = parts[tab] ? tab : "commands";
  return (
    <>
      <div class="tabs" role="tablist">
        {TABS.map(([id, label]) => (
          <button type="button" class="tab" role="tab" key={id} data-htab={id} aria-selected={id === on} onClick={() => go("/help", { show: "lookup", tab: id })}>
            {label}
          </button>
        ))}
      </div>
      {parts[on]!()}
    </>
  );
}

function Commands() {
  const { assistant, help } = useApp();
  const grouped = new Set(GROUPS.flatMap(([, ids]) => ids));
  const groups: [string, string[]][] = [...GROUPS, ["Now and then", Object.keys(COMMANDS).filter((k) => !grouped.has(k))]];
  return (
    <div class="grid2" id="help-commands">
      {groups.map(([title, ids]) => (
        <div class="card" key={title}>
          <h2>{title}</h2>
          {ids.map((k) => (
            <div class="cmdline" key={k} data-command={k}>
              <button type="button" class="linkbtn" onClick={() => help(hubCmd(assistant, k))}>
                <code>{COMMANDS[k]!.raw ? k : hubCmd(assistant, k)}</code>
              </button>
              <span>{COMMANDS[k]!.title}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Statuses() {
  return (
    <div class="card" id="help-statuses">
      {(Object.keys(STATUS_TEXT) as (keyof typeof STATUS)[]).map((k) => (
        <div class="cmdline" key={k}>
          <span>
            <StatusPill status={k} />
          </span>
          <span>{STATUS_TEXT[k]}</span>
        </div>
      ))}
      <div class="cmdline" id="help-recheck">
        <span>
          <Pill kind="warn">{"\u21BB"} recheck</Pill>
        </span>
        <span>
          Done, but something it is built on changed.{" "}
          <Info label="Who clears it">
            <span>Its owner runs the step again, or confirms that nothing needs to change. The PO can say that only the wording of the spec changed: that clears every mark the spec caused.</span>
          </Info>
        </span>
      </div>
    </div>
  );
}

function Words() {
  return (
    <div class="card" id="words">
      <dl class="gloss">
        {WORDS.map(([w, t]) => (
          <Fragment key={w}>
            <dt>{w}</dt>
            <dd>{t}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
}

/** The twenty steps of this project's flow: who works on each and who signs its gate. */
function Steps() {
  const { project } = useApp();
  return (
    <div class="card scroll" id="help-flow">
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Step</th>
            <th>Who does it</th>
            <th>Who signs</th>
          </tr>
        </thead>
        <tbody>
          {project.flow.steps.map((s, i) => (
            <tr key={s.id} data-flow-step={s.id}>
              <td class="nw">{i + 1}</td>
              <td>
                <b>{STEP[s.id]?.title ?? s.id}</b> <code>{s.id}</code>
              </td>
              <td class="nw">
                <RoleChip role={s.role} text={roleOf(s.role).n} />
              </td>
              <td>
                {s.gate && s.gate.role !== "auto" ? (
                  <>
                    {roleOf(s.gate.role).n}{" "}
                    <Info label="What the sign-off says">
                      <span>{s.gate.text}</span>
                    </Info>
                  </>
                ) : (
                  <span class="muted">{s.gate ? "Passes by itself" : "Nobody"}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Shortcuts() {
  return (
    <div class="card" id="help-keys">
      <dl class="gloss keys">
        {KEYS.map(([k, what]) => (
          <Fragment key={what}>
            <dt>
              {k.map((x, i) => (
                <Fragment key={x}>
                  {i > 0 && " then "}
                  <kbd>{x}</kbd>
                </Fragment>
              ))}
            </dt>
            <dd>{what}</dd>
          </Fragment>
        ))}
      </dl>
      <p class="muted">
        They do not work while you type in a field.{" "}
        <Info label="What this browser keeps">
          <span>This browser keeps which features you have seen, your choice of notifications, the side panel and the role you work as. Nothing leaves it.</span>
        </Info>
      </p>
    </div>
  );
}
