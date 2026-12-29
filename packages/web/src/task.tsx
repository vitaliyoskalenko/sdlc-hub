// The task page: an action from Home, opened over the current screen. It shows the feature and its step, the
// detail the action needs, the command to copy and the button to the place on the site (prototype: taskHTML).

import { SendFix } from "./fix.tsx";
import { BugTitle } from "./qa.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { api, type FeatureDetail, type TestRun } from "./api.ts";
import { RecheckCard } from "./recheck.tsx";
import { SharedFilesCard } from "./shared.tsx";
import { DueWarning, QuestionsCard } from "./questions.tsx";
import { ContractCard } from "./contract.tsx";
import { collectTasks, passWhyOf, ReplyBox, SCREEN, stagePrompt, stepCommand, TASK_LABEL, TaskCheck, waitsOf } from "./feature.tsx";
import { sentDecision, SignoffBox } from "./saves.tsx";
import { RunButton } from "./console.tsx";
import type { Action } from "./home.tsx";
import { hubCmd, roleOf, STEP } from "./text.ts";
import { Cmd, jiraKey, names, personName, Pill, roleLabel, sentence, signersText, StatusPill, taskLabel, teamName, useApp, WaitMark } from "./ui.tsx";

const SEVERITY: Record<string, string> = { critical: "bad", high: "bad", medium: "warn", low: "mute" };
const BUG_STATUS: Record<string, string> = { open: "bad", fixing: "warn", retest: "info", closed: "ok", rejected: "mute" };

const SITE_HINT: Record<Action["kind"], string> = {
  step: "The step, its gate and its files are on the feature's Flow screen.",
  waits: "Tasks and what they wait for are on the feature's Tasks screen.",
  qa: "The verdicts, the bugs, the test runs and the final decision are on the feature's QA screen.",
  recheck: "What changed is on the step's panel on the Flow screen, with No change needed.",
  tasks: "Your tasks, their owners and the lead's checks are on the feature's Tasks screen.",
  push: "The step's panel on the Flow screen says where its result comes from.",
  questions: "Every open question of the feature is on its Questions tab.",
  bugs: "It runs the engine's fix stage in your team's repository. Then press Send the fix below: when it merges, the bug moves to retest and QA checks it again.",
  red: "The feature's Now strip links to the failed run until it is green.",
  check: "Every task, its owner and its check are on the feature's Tasks screen.",
};

type Leave = (path: string, params?: Record<string, string | undefined>) => void;

/** open: the action still waits for the person; a sheet left open after its step moved on says so. */
export function TaskPage({ action, close, open = true }: { action: Action; close: () => void; open?: boolean }) {
  const { me, project, assistant, go, version, saves, session } = useApp();
  const [d, setD] = useState<FeatureDetail | null>(null);
  // The person's own sign-off, return or answer on its way: not done yet, only waiting to merge.
  const sent = sentDecision(saves, action.slug, action.step);
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => ref.current?.focus(), [action]);
  useEffect(() => {
    let live = true;
    api.feature(action.slug, session.demo ? me.user : undefined).then((x) => live && setD(x));
    return () => {
      live = false;
    };
  }, [action.slug, version, me.user]);

  const f = d?.summary;
  const steps = project.flow.steps;
  const i = f ? steps.findIndex((s) => s.id === f.current) : -1;
  const step = steps.find((s) => s.id === action.step);
  const state = d?.state.steps.find((s) => s.id === action.step);
  // A recheck's card carries its own command.
  const cmd = !d || !step || !state || action.kind === "recheck" || action.kind === "check" || action.kind === "push" || action.kind === "questions" || action.kind === "red" ? null : action.kind === "bugs" ? hubCmd(assistant, "run", `fix ${action.slug}`) : action.kind === "waits" || action.kind === "tasks" ? (me.roles.includes("pm") ? hubCmd(assistant, "status", action.slug) : hubCmd(assistant, "next", action.slug)) : stepCommand(assistant, step, state, d.state.current, action.slug);
  const target =
    action.kind === "waits" || action.kind === "tasks" || action.kind === "check"
      ? { path: `/features/${action.slug}/tasks`, label: "Open tasks", params: {} }
      : action.kind === "qa" || action.kind === "bugs"
        ? { path: `/features/${action.slug}/qa`, label: "Open QA", params: {} }
        : action.kind === "questions"
          ? { path: `/features/${action.slug}/questions`, label: "Open questions", params: {} }
        : action.kind === "red"
          ? { path: `/features/${action.slug}`, label: "Open the feature", params: {} }
        : { path: `/features/${action.slug}`, label: "Open the step", params: { step: action.step } };
  const leave = (path: string, params: Record<string, string | undefined> = {}) => {
    close();
    go(path, params);
  };

  return (
    <div id="sheet" onClick={(e) => e.target === e.currentTarget && close()}>
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-h">
        <div class="sheet-top">
          <span class="k">
            Task for {me.name} · {roleLabel(me, project)}
          </span>
          <button type="button" class="btn sm" id="sheet-x" ref={ref} onClick={close}>
            Close ✕
          </button>
        </div>
        <div class="fhead">
          <div class="row">
            <span class={`pill plain ${action.bad ? "bad" : "info"}`}>{action.tag}</span>
            <code>{action.slug}</code>
          </div>
          <h1 id="sheet-h">{action.title}</h1>
          <p>{action.text}</p>
          {!open && sent && (
            <p class="donenote" id="sheet-sent">
              Your {sent.meta?.["decision"] === "return" ? "return" : sent.meta?.["decision"] === "reply" ? "answer" : "sign-off"} is waiting to merge: it merges by itself when hub-guard passes, and the step moves on then.
            </p>
          )}
          {!open && !sent && (
            <p class="donenote" id="sheet-done">
              {"\u2713"} Done: this no longer waits for you.{f ? ` ${sentence(`${f.slug} is at ${f.current} now${f.waitingOn.length ? `, with ${names(project, f.waitingOn)}` : ""}`)}` : ""}
            </p>
          )}
          {/* Where the work is, first: the step on its screen, or the feature. */}
          <div class="row" id="sheet-go">
            <button type="button" class="btn pri" data-go={target.path} onClick={() => leave(target.path, target.params)}>
              {target.label}
            </button>
            <button type="button" class="btn" onClick={() => leave(`/features/${action.slug}`)}>
              Open the feature
            </button>
          </div>
        </div>
        {!d || !f ? (
          <p class="muted">Loading {action.slug}…</p>
        ) : (
          <>
            {/* The feature in one line; where it stands only when the task is about another step than its current one. */}
            <p class="featline" id="sheet-feature">
              <b>{f.title}</b> · size {f.size ?? "not set"} · route {f.route} · {f.progress}% done
              {f.released ? (
                <>
                  {" "}
                  · <Pill kind="ok">Released</Pill>
                </>
              ) : i >= 0 && f.current !== action.step ? (
                <>
                  {" "}
                  · now at step {i + 1}, {f.current} <StatusPill status={f.status} />
                  {f.waitingOn.some((u) => u !== me.user) && <span class="muted"> with {names(project, f.waitingOn)}</span>}
                  <WaitMark project={project} f={f} />
                </>
              ) : null}
              {d.feature?.links?.jira && (
                <>
                  {" "}
                  ·{" "}
                  <a href={d.feature.links.jira} title={d.feature.links.jira} target="_blank" rel="noopener noreferrer">
                    {jiraKey(d.feature.links.jira) ?? "Jira"} ↗
                  </a>
                </>
              )}
              {d.feature?.links?.taskme && (
                <>
                  {" "}
                  ·{" "}
                  <a href={d.feature.links.taskme} title={d.feature.links.taskme} target="_blank" rel="noopener noreferrer">
                    TaskMe ↗
                  </a>
                </>
              )}
            </p>
            {/* Once it no longer waits for this person, there is nothing to run or sign here. */}
            {open && <Detail action={action} detail={d} leave={leave} />}
            {open && cmd && action.kind !== "step" && (
              <div class="card">
                <span class="k">In your assistant</span>
                <Cmd text={cmd} />
                <p class="muted">{SITE_HINT[action.kind]}</p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** passed or failed, with the counts when the run has them. */
export function RunResult({ run }: { run: TestRun }) {
  const n = run.result === "failed" ? run.failed : run.passed;
  return <Pill kind={run.result === "failed" ? "bad" : "ok"}>{n !== undefined ? `${n} ${run.result}` : run.result}</Pill>;
}

/**
 * The result of a stage is in the person's clone of their team's repository only. One click pushes feat/<slug> there
 * (never with force); the team's pipeline then publishes it for everyone.
 */
function PushCard({ slug }: { slug: string }) {
  const { me, session, project } = useApp();
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);
  const repo = project.teams.find((t) => t.id === me.team)?.repo.split("/").pop() ?? me.team ?? "";
  const push = async () => {
    setBusy(true);
    setAnswer(await api.push(session.demo ? me.user : undefined, slug));
    setBusy(false);
  };
  return (
    <div class="card" id="push-card">
      <span class="k">Share it</span>
      <p>Your commits of this feature are only in your clone of {repo}, on <code>feat/{slug}</code>. Nobody else sees them, and nobody can review the step, until they are pushed and the team's pipeline publishes them.</p>
      <div class="row">
        <button type="button" class="btn pri" id="push-branch" disabled={busy || !!answer?.ok} onClick={() => void push()}>
          {busy ? "Pushing…" : `Push feat/${slug}`}
        </button>
        <span class="reason">From your clone, with your git access; never with force.</span>
      </div>
      {answer && <p class={answer.ok ? "donenote" : "bad-text"} role="status">{answer.text}</p>}
      <span class="muted">By hand, in {repo}:</span>
      <Cmd text={`git push -u origin feat/${slug}`} run={false} />
    </div>
  );
}

/** The detail the action needs. */
function Detail({ action, detail, leave }: { action: Action; detail: FeatureDetail; leave: Leave }) {
  const { me, project } = useApp();
  const dev = me.roles.includes("dev") && !!me.team;

  if (action.kind === "recheck")
    return (
      <>
        {detail.state.rechecks
          .filter((r) => r.step === action.step && (!r.team || !dev || r.team === me.team))
          .map((r) => (
            <RecheckCard key={`${r.step}-${r.team ?? ""}`} slug={detail.state.slug} r={r} />
          ))}
      </>
    );

  if (action.kind === "red")
    return (
      <div class="card" id="red-ci">
        <span class="k">The pipeline</span>
        {(detail.state.redCi ?? [])
          .filter((x) => x.lead === me.user)
          .map((x) => (
            <p key={x.team}>
              The latest run of {teamName(project, x.team)} on <code>feat/{detail.state.slug}</code> failed.{" "}
              {x.url && (
                <a href={x.url} target="_blank" rel="noopener noreferrer">
                  Read the log ↗
                </a>
              )}
            </p>
          ))}
        <p class="muted">If the tests pass on your machine, compare the versions first: the pipeline can run another Node or another database. Push the fix, and this goes away by itself.</p>
      </div>
    );
  if (action.kind === "push") return <PushCard slug={detail.state.slug} />;
  if (action.kind === "questions") return <QuestionsCard detail={detail} only={(q) => q.user === me.user || (q.from === "spec" && !q.user && me.roles.includes("po"))} title="Your open questions" />;

  if (action.kind === "tasks" || action.kind === "check") {
    const rows = detail.state.delegated.filter((d) => (action.kind === "tasks" ? d.owner === me.user && d.check !== "accepted" : d.lead === me.user && d.check === "awaits"));
    return (
      <div class="card" id="task-checks">
        <span class="k">{action.kind === "tasks" ? "Your tasks" : "Waiting for your check"}</span>
        <ul class="checklist">
          {rows.map((d) => (
            <li key={`${d.team}:${d.task}`} data-task-row={`${d.team}:${d.task}`}>
              <span>
                <code>{d.task}</code> {d.title ?? d.task}
                {action.kind === "check" && <span class="muted"> · {personName(project, d.owner)}</span>}
              </span>
              <TaskCheck slug={detail.state.slug} d={d} />
            </li>
          ))}
        </ul>
        {action.kind === "tasks" && <p class="muted">Run implement in your clone of {teamName(project, rows[0]?.team ?? "")}: the hub gives the engine your tasks only.</p>}
      </div>
    );
  }

  if (action.kind === "waits") {
    const all = collectTasks(detail.state);
    const mine = dev ? all.filter((x) => x.team === me.team) : [];
    // A lead whose task is waited for sees the waiting tasks; a waiting lead sees their team's tasks; the PM sees what is not done.
    const waitedFor = dev ? all.filter((x) => waitsOf(x, all).some((k) => k.startsWith(`${me.team}:`))) : [];
    const rows = waitedFor.length ? waitedFor : dev ? mine : all.filter((x) => x.status !== "done");
    const heading = waitedFor.length ? "Tasks of other teams that wait for yours" : dev ? "Your team's tasks" : "Tasks not finished yet";
    return (
      <div class="card">
        <span class="k">{heading}</span>
        <div class="scroll">
          <table>
            <thead>
              <tr>
                <th>Team</th>
                <th>Task</th>
                <th>Waits for</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((x) => {
                const w = waitsOf(x, all);
                return (
                  <tr key={x.key}>
                    <td class="nw">{teamName(project, x.team)}</td>
                    <td class="wide">
                      <code>{x.id}</code> {x.title}
                    </td>
                    <td class="nw">{w.length ? w.map((k) => taskLabel(project, k)).join(", ") : <span class="muted">nothing</span>}</td>
                    <td class="nw">
                      <Pill kind={w.length && x.status !== "done" ? "bad" : (TASK_LABEL[x.status]?.[0] ?? "mute")}>{w.length && x.status !== "done" ? "waiting" : (TASK_LABEL[x.status]?.[1] ?? x.status)}</Pill>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (action.kind === "qa" || action.kind === "bugs") {
    const open = detail.state.bugs.filter((b) => b.status !== "closed" && b.status !== "rejected" && (!dev || b.team === me.team));
    const runs = [...detail.state.testRuns].filter((r) => !dev || r.team === me.team).sort((a, b) => (a.at < b.at ? 1 : -1));
    return (
      <>
        <SendFix detail={detail} />
        <div class="card">
          <span class="k">{dev ? "Open bugs on your team" : "Open bugs"}</span>
          {open.length ? (
            <div class="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Bug</th>
                    <th>Title</th>
                    <th>Criterion</th>
                    <th>Team</th>
                    <th>Severity</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {open.map((b) => (
                    <tr key={b.id}>
                      <td class="nw">
                        <code>{b.id}</code>
                      </td>
                      <td class="wide">
                        <BugTitle b={b} open={open.length < 3} />
                      </td>
                      <td class="nw">{b.ac ?? "—"}</td>
                      <td class="nw">{teamName(project, b.team)}</td>
                      <td class="nw">
                        <Pill kind={SEVERITY[b.severity] ?? "mute"}>{b.severity}</Pill>
                      </td>
                      <td class="nw">
                        <Pill kind={BUG_STATUS[b.status] ?? "mute"}>{b.status}</Pill>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p class="muted">None.</p>
          )}
          <span class="k">Latest test runs</span>
          {runs.length ? (
            <div class="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Source</th>
                    <th>Team</th>
                    <th>Run</th>
                    <th>Result</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r, k) => (
                    <tr key={k}>
                      <td class="nw">{r.source === "ci" ? "CI" : "local"}</td>
                      <td class="nw">{teamName(project, r.team)}</td>
                      <td>{r.ref ?? ""}</td>
                      <td class="nw">
                        <RunResult run={r} />
                      </td>
                      <td class="nw muted">{r.at.replace("T", " ").slice(0, 16)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p class="muted">No test runs yet.</p>
          )}
          <p class="muted">Only CI runs count for the autotest gate; local runs are shown with the label local.</p>
        </div>
      </>
    );
  }

  return <WhatToDo detail={detail} id={action.step} leave={leave} />;
}

/**
 * A step that is yours, as what to do in order: run it in your assistant, then approve it or send it back. The step's
 * full panel, with its time, evidence and history, is one click away on the feature.
 */
function WhatToDo({ detail, id, leave }: { detail: FeatureDetail; id: string; leave: Leave }) {
  const { me, project, assistant, go } = useApp();
  const s = project.flow.steps.find((x) => x.id === id)!;
  const st = detail.state.steps.find((x) => x.id === id) ?? { id, role: s.role, status: "todo" as const };
  const slug = detail.state.slug;
  const text = STEP[id];
  const docs = new Set(detail.documents.map((x) => x.path));
  const signs = detail.awaiting.includes(id) && !!s.gate && s.gate.role !== "auto" && (st.signers ?? st.waitingOn ?? []).includes(me.user);
  const { engine, prompt } = stagePrompt(project, assistant, s, detail);
  const cmd = stepCommand(assistant, s, st, detail.state.current, slug);
  // A stage to run comes first, unless its result is already there and only the sign-off waits. A step whose command
  // is the sign-off itself (epic, accept) has nothing to run: the sign-off below is the same thing.
  // A step the lead gave to another developer is theirs to run.
  const givenAway = detail.state.stepOwners.some((o) => o.step === id && o.team === me.team && o.owner !== me.user);
  // The person's team has finished its part; another team has not.
  const partDone = !!me.team && !!st.teamsDone?.includes(me.team);
  // A written contract waits for its merge request, not for the stage to run again.
  const runs = st.status !== "signoff" && st.status !== "done" && !st.awaitsContract && me.roles.includes(s.role) && !givenAway && !partDone && !(signs && cmd === hubCmd(assistant, "signoff", `${id} ${slug}`));
  // Epic approves the teams and their leads: they are named first, in the feature's details.
  const names_ = id === "epic" && me.roles.some((r) => r === "pm" || r === "admin");
  const teams = Object.entries(detail.feature?.teams ?? {});
  const replies = st.status === "returned" && (st.waitingOn ?? []).includes(me.user);
  const n = (runs ? 1 : 0) + (replies ? 1 : 0) + (names_ ? 1 : 0) + (signs ? 1 : 0);
  if (st.awaitsContract && !signs) return <ContractCard detail={detail} step={id} />;
  return (
    <div class="card todo" id="what-to-do">
      <span class="k">What to do</span>
      <SharedFilesCard detail={detail} step={id} />
      <ol class={`todo-steps${n > 1 ? "" : " one"}`}>
        {runs && (
          <li id="todo-run">
            <b>{s.llm ? `Run ${id} in your assistant` : `Record ${id} in your assistant`}</b>
            {text?.what && <span class="muted">{text.what}</span>}
            {s.kind === "engine" && st.status !== "running" && <DueWarning detail={detail} step={id} open={(p) => leave(p)} />}
            <div class="row">
              <RunButton text={cmd} assistant={assistant} labeled />
            </div>
            <Cmd text={cmd} run={false} />
            <span class="muted">
              {engine.length ? `The hub checks that the step is yours, then hands it to ${engine.join(" and ")}. ` : ""}The result shows here after the next sync.
            </span>
            {text && text.files.length > 0 && (
              <span class="chips">
                <span class="muted">Writes</span>
                {text.files.map((x) =>
                  docs.has(x) ? (
                    <button type="button" key={x} class="filechip" onClick={() => go(`/features/${slug}/documents`, { doc: x })}>
                      {x}
                    </button>
                  ) : (
                    <code key={x}>{x}</code>
                  ),
                )}
              </span>
            )}
            {prompt && (
              <details class="more">
                <summary>Prompt the hub passes</summary>
                <pre class="wrap">{prompt}</pre>
              </details>
            )}
          </li>
        )}
        {st.status === "returned" && (st.waitingOn ?? []).includes(me.user) && (
          <li id="todo-reply">
            <b>Or, if nothing has to change</b>
            <ReplyBox detail={detail} id={id} />
          </li>
        )}
        {names_ && (
          <li id="todo-teams">
            <b>Name the teams and their leads</b>
            <span class="muted">{text?.what ?? ""}</span>
            {teams.length ? (
              <span class="muted">
                {"\u2713"} {teams.map(([t, x]) => `${teamName(project, t)}: ${names(project, [x.lead])}`).join(" · ")}
                {detail.feature?.ui === false ? " · no user interface" : ""}
              </span>
            ) : (
              <span class="muted">No team is named yet.</span>
            )}
            <div class="row">
              <button type="button" class={`btn${teams.length ? "" : " pri"}`} id="todo-teams-edit" onClick={() => leave(`/features/${slug}`, { edit: "details" })}>
                {teams.length ? "Change the teams" : "Name the teams"}
              </button>
            </div>
            <span class="muted">Or in your assistant: {hubCmd(assistant, "signoff", `${id} ${slug}`)} asks for them too.</span>
          </li>
        )}
        {signs && (
          <li id="todo-sign">
            <b>{runs || names_ ? "Then approve the result, or send it back" : "Approve the result, or send it back"}</b>
            <SignoffBox slug={slug} step={id} passWhy={passWhyOf(id, detail)} detail={detail} />
          </li>
        )}
        {!runs && !signs && (givenAway ? (
          <li id="todo-given">
            <b>Given to {personName(project, detail.state.stepOwners.find((o) => o.step === id && o.team === me.team)!.owner)}</b>
            <span class="muted">They run {id}{st.unpublished ? " and finished it in their clone; it shows once they push it" : ""}. The sign-off stays with the leads.</span>
          </li>
        ) : partDone ? (
          <li id="todo-waits">
            <b>Your part is done</b>
            <span class="muted">
              {id} still waits for {names(project, st.waitingOn ?? [])}. Nothing to run now.
            </span>
          </li>
        ) : st.status === "signoff" && s.gate && s.gate.role !== "auto" ? (
          <li id="todo-waits">
            <b>Your part is done</b>
            <span class="muted">
              {id} waits for the sign-off of {roleOf(s.gate.role).n}
              {st.waitingOn?.length ? ` (${signersText(project, st.waitingOn, s.gate.by)})` : ""}. Nothing to run now.
            </span>
          </li>
        ) : (
          <li>
            <Cmd text={cmd} />
          </li>
        ))}
      </ol>
      {SCREEN[id] && (
        <p class="muted">
          This step is recorded on the feature's {SCREEN[id]![0] === "qa" ? "QA" : "Release"} screen.
        </p>
      )}
    </div>
  );
}
