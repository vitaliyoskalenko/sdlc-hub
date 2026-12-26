// Settings: the groups of QA (what each checks, and the repository of its own tests), and the ways of working.

import { useState } from "preact/hooks";
import type { QaGroup } from "./api.ts";
import { useAction } from "./saves.tsx";
import { Dialog, Info, listOf, personName, Pill, teamName, useApp } from "./ui.tsx";

const idOf = (name: string) => `qa-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").replace(/^qa-/, "")}`;

function GroupDialog({ was, sent, close }: { was?: QaGroup; sent: (repo: boolean) => void; close: () => void }) {
  const { project } = useApp();
  const { run, busy, problem } = useAction();
  const ns = `${project.project.namespace}/`;
  const short = (g: QaGroup) => ({ id: g.id, name: g.name, checks: g.checks, ...(g.repo ? { repo: g.repo.startsWith(ns) ? g.repo.slice(ns.length) : g.repo } : {}), ...(g.test ? { test: g.test } : {}), ...(g.people?.length ? { people: g.people } : {}) });
  const testers = project.people.filter((p) => p.roles.includes("qa"));
  const all = (project.qaGroups ?? []).map(short);
  const [f, setF] = useState(was ? { ...short(was), repo: short(was).repo ?? "", test: was.test ?? "", people: was.people ?? [], own: !!was.repo } : { id: "", name: "", checks: [] as string[], repo: "", test: "", people: [] as string[], own: false });
  const row = { id: was?.id ?? idOf(f.name), name: f.name.trim(), checks: f.checks, ...(f.own ? { repo: f.repo.trim(), ...(f.test.trim() ? { test: f.test.trim() } : {}) } : {}), ...(f.people.length ? { people: f.people } : {}) };
  const why = !f.name.trim() ? "Write the name." : !f.checks.length ? "Choose what it checks." : f.own && !f.repo.trim() ? "Write the repository." : "";
  const save = (qa: typeof all) => void run("settings", { edit: { qa } }).then((ok) => ok && (sent(!!row.repo && row.repo !== was?.repo?.slice(ns.length)), close()));
  return (
    <Dialog id="qa-dialog" title={was ? was.name : "Add a QA group"} close={close}>
      <label class="fld full">
        <span>Name</span>
        <input type="text" id="qg-name" maxLength={60} value={f.name} placeholder="API" onInput={(e) => setF({ ...f, name: e.currentTarget.value })} />
      </label>
      <fieldset class="fld full">
        <span>Checks</span>
        <div class="checks">
          {project.teams.map((t) => (
            <label key={t.id}>
              <input type="checkbox" data-checks={t.id} checked={f.checks.includes(t.id)} onChange={(e) => setF({ ...f, checks: e.currentTarget.checked ? [...f.checks, t.id] : f.checks.filter((x) => x !== t.id) })} /> {t.name}
            </label>
          ))}
        </div>
      </fieldset>
      {testers.length > 0 && (
        <fieldset class="fld full">
          <span>
            People <Info label="What it changes">What these teams need from QA waits for the people you tick. Tick nobody and it waits for every QA. Any QA may still sign.</Info>
          </span>
          <div class="checks">
            {testers.map((p) => (
              <label key={p.user}>
                <input type="checkbox" data-member={p.user} checked={f.people.includes(p.user)} onChange={(e) => setF({ ...f, people: e.currentTarget.checked ? [...f.people, p.user] : f.people.filter((x) => x !== p.user) })} /> {p.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <label class="fld full">
        <span>Keeps its tests in</span>
        <select id="qg-where" value={f.own ? "own" : "team"} onChange={(e) => setF({ ...f, own: e.currentTarget.value === "own" })}>
          <option value="team">The repository it checks</option>
          <option value="own">Its own repository</option>
        </select>
      </label>
      {f.own ? (
        <label class="fld full">
          <span>Repository in {project.project.namespace}</span>
          <input type="text" id="qg-repo" value={f.repo} placeholder="qa-api" onInput={(e) => setF({ ...f, repo: e.currentTarget.value })} />
          <span>
            Test command <Info label="What it is for">QA runs it on their own computer with one click, on the QA tab of a feature.</Info>
          </span>
          <input type="text" id="qg-test" maxLength={300} value={f.test} placeholder="npm test" onInput={(e) => setF({ ...f, test: e.currentTarget.value })} />
        </label>
      ) : (
        <span class="muted">Good when QA sits with the team. Choose its own when QA is a separate department, or a test needs several systems.</span>
      )}
      <div class="row">
        <button type="button" class="btn pri" id="qg-save" disabled={!!why || busy} onClick={() => save(was ? all.map((g) => (g.id === was.id ? row : g)) : [...all, row])}>
          {busy ? "Saving…" : was ? "Save" : "Add"}
        </button>
        <button type="button" class="btn" onClick={close}>
          Cancel
        </button>
        {was && (
          <button type="button" class="btn" id="qg-remove" disabled={busy} onClick={() => save(all.filter((g) => g.id !== was.id))}>
            Remove
          </button>
        )}
        {why && <span class="reason">{why}</span>}
      </div>
      {problem}
    </Dialog>
  );
}

export function QaGroups({ waiting, host }: { waiting: boolean; host: { cr: string } }) {
  const { me, project, savesEnabled } = useApp();
  const [open, setOpen] = useState<QaGroup | "new" | null>(null);
  const [repo, setRepo] = useState(false);
  const groups = project.qaGroups ?? [];
  const admin = me.roles.includes("admin");
  const dis = waiting || !savesEnabled;
  return (
    <section class="card flush" id="qa-groups">
      <div class="row sp cardhead">
        <h2>
          QA groups{" "}
          <Info label="Why groups">
            <span>One group may check the clients and another the backend API. Each may keep its tests in its own repository.</span>
            <span>A small team needs none.</span>
          </Info>
        </h2>
        {admin && (
          <button type="button" class="btn" id="qa-add" disabled={dis} onClick={() => setOpen("new")}>
            Add a QA group
          </button>
        )}
      </div>
      {groups.map((g) => (
        <div class="rel-item" key={g.id} data-qa-group={g.id}>
          <span>
            <b>{g.name}</b> <span class="muted">checks {listOf(g.checks.map((t) => teamName(project, t)))}{g.people?.length ? ` · ${listOf(g.people.map((u) => personName(project, u)))}` : ""}</span>
          </span>
          <span class="row">
            {g.repo ? <code>{g.repo}</code> : <span class="muted">tests with the code</span>}
            {admin && (
              <button type="button" class="btn sm" data-edit-qa={g.id} disabled={dis} onClick={() => setOpen(g)}>
                Edit
              </button>
            )}
          </span>
        </div>
      ))}
      {!groups.length && <p class="limit-row muted">None: QA checks everything together.</p>}
      {repo && (
        <p class="limit-row note" id="qa-next">
          When the change merges, run <code>node hub/cli.js connect-teams</code> in your clone of {project.project.repo}. It opens the hub-report {host.cr} in the new repository.
        </p>
      )}
      {open && <GroupDialog {...(open === "new" ? {} : { was: open })} sent={setRepo} close={() => setOpen(null)} />}
    </section>
  );
}

const WAYS: { id: string; name: string; what: string; more: string }[] = [
  { id: "sdd", name: "SDD by genkovich", what: "Questions first, then every document and the build.", more: "It does all twelve steps that run in an assistant." },
  { id: "plain", name: "Plain", what: "Short prompts of the hub. Nothing to install.", more: "It does the same steps in a short form." },
  { id: "spec-kit", name: "Spec Kit", what: "By GitHub. A spec, a plan, then tasks.", more: "The hub would add what it has no command for, such as user flows and screens." },
  { id: "openspec", name: "OpenSpec", what: "Light: one proposal for each change.", more: "Suits code that already exists. The hub would add the steps it has no command for." },
  { id: "bmad", name: "BMAD Method", what: "A set of agents: analyst, architect, developer, tester.", more: "Suits big work. The hub would add the steps it has no command for." },
  { id: "superpowers", name: "Superpowers", what: "Strict test-first building.", more: "Strong at the build and the review. The hub would add most of the documents before it." },
];

/** The engines: the one in use, the ones the hub carries, and the ones that need an adapter first. */
export function WaysOfWorking() {
  const { project } = useApp();
  const now = project.engine.id;
  const list = WAYS.some((w) => w.id === now) ? WAYS : [{ id: now, name: now, what: "Your own adapter.", more: `Its commands are in .hub/engines/${now}.yaml.` }, ...WAYS];
  return (
    <section class="card flush" id="ways">
      <div class="row sp cardhead">
        <h2>
          Way of working{" "}
          <Info label="What it is">
            <span>The set of commands the assistant uses to write the documents and the code. The steps, sign-offs and roles of the hub stay the same.</span>
            <span>One for the project. It is chosen at install.</span>
          </Info>
        </h2>
      </div>
      {list.map((w) => {
        const state = w.id === now ? "used" : w.id === "plain" || w.id === "sdd" ? "ready" : "later";
        return (
          <div class={`rel-item way ${state}`} key={w.id} data-way={w.id} data-state={state}>
            <span>
              <b>{w.name}</b> <span class="muted">{w.what}</span> <Info label={`About ${w.name}`}>{w.more}</Info>
            </span>
            {state === "used" ? <Pill kind="ok">{`In use, ${project.engine.version}`}</Pill> : state === "ready" ? <Pill kind="info">Comes with the hub</Pill> : <Pill kind="mute">Needs an adapter</Pill>}
          </div>
        );
      })}
      <details class="more limit-row">
        <summary>Add an adapter</summary>
        <p>
          An adapter is one file: which command does which step, and which files show that it is done. Put it in <code>.hub/engines/</code> and name it in <code>engine</code> of <code>.hub/config.yaml</code>. Try it on one feature first.
        </p>
      </details>
    </section>
  );
}
