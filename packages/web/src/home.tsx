// Home: your next actions and your numbers first, then the project statistics and the features in progress.

import type { Person, ProjectInfo, Save, Summary } from "./api.ts";
import { sentDecision, YourSaves } from "./saves.tsx";
import { ConnectCard } from "./connect.tsx";
import { roleOf, STEP } from "./text.ts";
import { recheckActions } from "./recheck.tsx";
import { sharedActions } from "./shared.tsx";
import { plainText, Kpi, Link, listOf, names, personName, Pill, sentence, Progress, RoleChip, roleLabel, StatusPill, taskLabel, teamName, useApp, waitingTeams, waitText, WatchText } from "./ui.tsx";

export interface Action {
  slug: string;
  step: string;
  /** What the task page shows: the step, the tasks that wait, or the bugs and test runs. */
  kind: "step" | "waits" | "qa" | "recheck" | "tasks" | "check" | "push" | "questions" | "red" | "bugs";
  tag: string;
  bad?: boolean;
  title: string;
  text: string;
}

/** What waits for this person, derived from the detected state of every feature; saves: their own, not merged yet. */
export function actionsFor(me: Person, project: ProjectInfo, features: Summary[], saves: Save[] = []): Action[] {
  const out: Action[] = [];
  for (const f of features) {
    if (f.released) continue;
    // Waits between teams come first: they are the cost the hub exists to make visible.
    for (const w of f.crossWaits) {
      const [onTeam, onTask] = w.on.split(":") as [string, string];
      const text = `In ${f.slug}: ${waitText(project, w)}. The tasks before it run on the mock.`;
      if (me.roles.includes("dev") && me.team === onTeam)
        out.push({ slug: f.slug, step: f.current, kind: "waits", tag: "Others wait for you", bad: true, title: `${listOf(w.teams.map((t) => teamName(project, t)))} wait for your ${onTask}`, text });
      else if (me.roles.includes("dev") && me.team && w.teams.includes(me.team))
        for (const t of w.tasks.filter((x) => x.team === me.team))
          out.push({ slug: f.slug, step: f.current, kind: "waits", tag: "Waiting", bad: true, title: `Your ${t.task} waits for ${taskLabel(project, w.on)}`, text: `In ${f.slug}. Keep building the tasks before it on the mock.` });
      else if (me.roles.includes("pm"))
        out.push({ slug: f.slug, step: f.current, kind: "waits", tag: "Teams waiting", bad: true, title: `${waitText(project, w)} in ${f.slug}`, text: "You confirm the order between teams at the sprint step. The waits come from the trackers." });
    }
    // Building on an older spec or contract costs a rework: the shared files come before the step's own work.
    out.push(...sharedActions(me, project, f));
    // A step before the current one that came back: its document changed after the sign-off, or it was returned.
    for (const e of f.earlier ?? []) {
      if (!e.waitingOn.includes(me.user) || sentDecision(saves, f.slug, e.step)) continue;
      out.push(
        e.status === "signoff"
          ? { slug: f.slug, step: e.step, kind: "step", tag: "Sign off again", bad: true, title: `Sign off ${e.step} again for ${f.slug}`, text: `${STEP[e.step]?.title ?? e.step}: it changed after the sign-off, and the feature is at ${f.current} already.` }
          : { slug: f.slug, step: e.step, kind: "step", tag: "Returned", bad: true, title: `${e.step} came back to you`, text: `${e.reason ?? "See the step"}. The feature is at ${f.current} already.` },
      );
    }
    const step = STEP[f.current];
    const kind: Action["kind"] = ["verify", "autotests", "qa-final"].includes(f.current) ? "qa" : "step";
    // A sign-off or return of theirs on its way to main: nothing more waits for them at this gate.
    const mine = f.waitingOn.includes(me.user) && !sentDecision(saves, f.slug, f.current);
    const roleHasIt = f.role !== null && me.roles.includes(f.role);
    // While the result is only in this person's clone, the push comes first: the sign-off is not possible yet.
    if (mine && f.status === "signoff" && !f.localOnly)
      out.push({ slug: f.slug, step: f.current, kind, tag: "Sign-off", ...(f.current === "accept" ? { tag: "Go or no-go", title: `Give the go or the no-go for ${f.slug}`, text: "The PO accepted it. Your decision is on the feature's Release screen." } : { title: `Sign off ${f.current} for ${f.slug}`, text: `${step?.title ?? f.current}: the evidence is there and the gate waits for you.` }) });
    else if (mine && f.status === "ready" && !(f.current === "verify" && (f.bugWork ?? []).some((b) => b.fixed)))
      out.push({ slug: f.slug, step: f.current, kind, tag: "Your step", title: `${f.current} is ready for you`, text: `${step?.title ?? f.current}. The steps before it are done.` });
    // What QA returned with bugs is told by the bugs, to those who fix and then to QA.
    else if (mine && f.status === "returned" && !(f.current === "verify" && (f.bugWork ?? []).length))
      out.push({ slug: f.slug, step: f.current, kind, tag: "Returned", bad: true, title: `${f.current} came back to you`, text: `${f.by ? `${personName(project, f.by)} sent it back: ` : ""}${f.reason ?? "see the step"}. Rework it; once the result is published, the gate waits for the sign-off again.` });
    else if ((roleHasIt || mine) && (f.status === "blocked" || f.status === "missed") && !f.redCi.length)
      out.push({ slug: f.slug, step: f.current, kind, tag: f.reason?.startsWith("No-go") ? "No-go" : f.status === "blocked" ? "Blocked" : "Missed", bad: true, title: `${f.current} is ${f.status} in ${f.slug}`, text: f.reason ?? "" });
    else if (f.changesAsked.length && me.team && f.changesAsked.includes(me.team) && f.waitingOn.includes(me.user))
      out.push({ slug: f.slug, step: f.current, kind, tag: "Changes asked", bad: true, title: `The review of ${f.slug} asked your team for changes`, text: "Read its findings, fix them, then run the review again." });
    // A step the lead gave to another developer of the team is theirs, not the lead's move.
    else if (roleHasIt && f.status === "running" && f.stepOwners.some((o) => o.step === f.current && o.team === me.team && o.owner !== me.user)) {
      /* the developer it was given to has it */
    } else if (roleHasIt && f.status === "running" && f.waitingOn.length && !mine) {
      /* the person's part is done: it waits for others */
    } else if (roleHasIt && f.status === "running")
      out.push(
        f.unpublished
          ? { slug: f.slug, step: f.current, kind, tag: "Not published", title: `${f.current} finished in ${f.slug}, not published yet`, text: `${f.by ? personName(project, f.by) : "Someone"} finished it; it shows once feat/${f.slug} is pushed and the team's pipeline publishes it.` }
          : { slug: f.slug, step: f.current, kind, tag: "In progress", title: `${f.current} is running in ${f.slug}`, text: f.by ? sentence(`Started by ${names(project, [f.by])}`) : "Work is in progress." },
      );
    // Their team is done with a step other teams are still at: it goes on without them.
    for (const a of f.ahead ?? [])
      if (a.owner === me.user)
        out.push({ slug: f.slug, step: a.step, kind: "step", tag: "Your step", title: `Go on with ${a.step} of ${f.slug}`, text: `${teamName(project, a.team)} finished ${a.from}. You do not wait for the other teams.` });
    // The current step's result is only in this machine's clone of the team's repository: nobody else sees it yet.
    if (f.localOnly && me.roles.includes("dev") && me.team) {
      const repo = project.teams.find((t) => t.id === me.team)?.repo.split("/").pop() ?? me.team;
      out.push({ slug: f.slug, step: f.current, kind: "push", tag: "Not shared yet", bad: true, title: `${f.current} of ${f.slug} is only in your clone`, ...(f.pushed ? { tag: "Publishing", bad: false, title: `${f.current} of ${f.slug} is pushed` } : {}), text: f.pushed ? "The team's pipeline publishes it, usually in a minute or two; the gate can be signed then." : `Push feat/${f.slug} of ${repo}: the others see it, and the gate can be signed, once the team's pipeline publishes it.` });
    }
    // Open questions this person owns: the spec's (the PO's when no one is named) and the teams' designs'.
    const asked = f.questions.filter((q) => q.user === me.user || (q.from === "spec" && !q.user && me.roles.includes("po")));
    if (asked.length) {
      const late = asked.filter((q) => q.overdue);
      out.push({
        slug: f.slug,
        step: f.current,
        kind: "questions",
        tag: late.length ? "Overdue" : "Open questions",
        ...(late.length ? { bad: true } : {}),
        title: `${asked.length} open question${asked.length === 1 ? "" : "s"} in ${f.slug} ${asked.length === 1 ? "is" : "are"} yours`,
        text: late.length ? `${late.length} should have been settled before ${[...new Set(late.map((q) => q.before))].join(" and ")}, which has started.` : `The first: ${short(plainText(asked[0]!.text))}`,
      });
    }
    // Tasks a lead gave to a developer: the developer's to do (or to fix), then the lead's to check.
    const own = f.delegated.filter((d) => d.owner === me.user && (d.check === "working" || d.check === "returned"));
    const back = own.filter((d) => d.check === "returned");
    if (back.length)
      out.push({ slug: f.slug, step: "implement", kind: "tasks", tag: "Returned", bad: true, title: `${listOf(back.map((d) => d.task))} came back to you`, text: `${(back[0]!.lead ? personName(project, back[0]!.lead) : "The lead")}: ${back[0]!.reason ?? "see the task"}. Fix it, then ask for the check again.` });
    else if (own.length)
      out.push({ slug: f.slug, step: "implement", kind: "tasks", tag: "Your tasks", title: `${listOf(own.map((d) => d.task))} in ${f.slug} ${own.length === 1 ? "is" : "are"} yours`, text: `${(own[0]!.lead ? personName(project, own[0]!.lead) : "Your lead")} gave ${own.length === 1 ? "it" : "them"} to you. The lead checks each one when it is done.` });
    const toCheck = f.delegated.filter((d) => d.lead === me.user && d.check === "awaits");
    if (toCheck.length)
      out.push({ slug: f.slug, step: "implement", kind: "check", tag: "Your check", title: toCheck.length === 1 ? `${toCheck[0]!.task} by ${personName(project, toCheck[0]!.owner)} waits for your check` : `${toCheck.length} tasks in ${f.slug} wait for your check`, text: "Accept each one, or return it with what has to change." });
    // The team's pipeline failed after everything was built: nothing it ships can be trusted until it is green.
    if (!f.released && f.redCi.some((x) => x.lead === me.user))
      out.push({ slug: f.slug, step: f.current, kind: "red", tag: "Red pipeline", bad: true, title: `Your team's pipeline is red in ${f.slug}`, text: "The latest run on the feature's branch failed. Read its log, fix it and push: the feature cannot pass autotests before that." });
    // Bugs go to the team that owns them, and come back to QA once fixed.
    const fix = (f.bugWork ?? []).filter((b) => !b.fixed && b.lead === me.user);
    if (fix.length)
      out.push({ slug: f.slug, step: f.current, kind: "bugs", tag: fix.length === 1 ? "Bug" : "Bugs", bad: true, title: `Fix ${listOf(fix.map((b) => b.id))} in ${f.slug}`, text: fix.length === 1 ? short(fix[0]!.title) : "QA found them in your team's part." });
    const retest = me.roles.includes("qa") ? (f.bugWork ?? []).filter((b) => b.fixed) : [];
    if (retest.length)
      out.push({ slug: f.slug, step: f.current, kind: "qa", tag: "Retest", ...(f.status === "returned" ? { bad: true } : {}), title: `Retest ${listOf(retest.map((b) => b.id))} in ${f.slug}`, text: `${retest.length === 1 ? "It is" : "They are"} fixed. Check ${retest.length === 1 ? "it" : "them"} on staging, then close ${retest.length === 1 ? "it" : "them"} and record the verdict.` });
    // A document built on an older spec, flows or contract: its owner reruns the step or confirms it.
    out.push(...recheckActions(me, project, f));
  }
  return [...out.filter((a) => a.bad), ...out.filter((a) => !a.bad)];
}

const short = (t: string) => (t.length > 110 ? `${t.slice(0, 109)}…` : t);

function reposOf(me: Person, project: ProjectInfo): string[] {
  const specs = project.project.repo;
  const all = [specs, ...project.teams.map((t) => t.repo.split("/").pop()!)];
  if (me.roles.some((r) => r === "ops" || r === "admin")) return all;
  if (me.roles.includes("qa")) return all;
  if (me.roles.includes("dev")) {
    const own = project.teams.find((t) => t.id === me.team)?.repo.split("/").pop();
    return [...(own ? [own] : []), ...(me.lead ? [specs] : [])];
  }
  return [specs];
}

export function RepoLabels({ me }: { me: Person }) {
  const { project } = useApp();
  return (
    <div class="row">
      <span class="k">Repos</span>
      {reposOf(me, project).map((r) => (
        <span class="rl" key={r}>
          {r}
        </span>
      ))}
    </div>
  );
}

/** Numbers for the role, beyond the project statistics and the action list above. */
function numbersFor(role: string, features: Summary[]): [string, string, string?][] {
  const open = features.filter((f) => !f.released);
  const at = (ids: string[]) => open.filter((f) => ids.includes(f.current)).length;
  const waits = open.reduce((n, f) => n + f.waits, 0);
  switch (role) {
    case "po":
      return [[String(at(["specify", "clarify"])), "At specify or clarify"], [String(at(["accept"])), "In acceptance"]];
    case "pm":
      return [[String(at(["epic", "sprint"])), "At epic or sprint"], [String(waits), "Tasks waiting for another team", waits ? "warn" : "ok"]];
    case "designer":
      return [[String(at(["ux-flows", "screens"])), "At flows or screens"]];
    case "dev":
      return [[String(open.filter((f) => f.role === "dev").length), "At an Engineering step"], [String(waits), "Tasks waiting for another team", waits ? "warn" : "ok"]];
    case "qa":
      return [[String(at(["plan-tests", "verify", "autotests", "qa-final"])), "At a QA step"], [String(open.filter((f) => f.cycle > 1).length), "In a second QA cycle"]];
    case "ops":
      return [[String(at(["staging"])), "At staging"], [String(at(["release"])), "In release"]];
    default:
      const warnings = features.reduce((n, f) => n + f.warnings, 0);
      return [[String(warnings), "Warnings from detection", warnings ? "warn" : "ok"]];
  }
}

/** What the current step waits for, and from whom: each person with their role, then any wait on another team. */
function NextMove({ f }: { f: Summary }) {
  const { project } = useApp();
  const doing: Partial<Record<string, string>> = { signoff: "to sign off", returned: "to rework it", ready: "to start it", running: "working on it", blocked: "blocked", missed: "missed" };
  if (f.watch) return <span class="muted">Ops watches until {f.watch.until}</span>;
  const people = f.waitingOn.length ? f.waitingOn : f.status === "running" && f.by ? [f.by] : [];
  return (
    <div class="nextmove">
      {people.length ? (
        people.map((u) => {
          const p = project.people.find((x) => x.user === u);
          return (
            <span class="who" key={u}>
              <b>{personName(project, u)}</b>
              {p && <RoleChip role={f.role && p.roles.includes(f.role) ? f.role : p.roles[0]!} />}
              <span class="muted">{f.unpublished ? "finished it" : (doing[f.status] ?? "")}</span>
            </span>
          );
        })
      ) : (
        <span class="muted">{f.reason ?? (f.status === "running" && f.role ? `${roleOf(f.role).n} working on it` : "nobody yet")}</span>
      )}
      {f.reason && people.length > 0 && <span class="muted">{f.reason}</span>}
      {f.crossWaits.map((w) => (
        <span key={w.on} class="waitline">
          {waitText(project, w)}
        </span>
      ))}
    </div>
  );
}

/** How many features changed since this person last looked, and a way to take them all as seen. */
export function ChangedBar({ list }: { list: Summary[] }) {
  const { seen } = useApp();
  const n = list.filter((f) => seen.changed(f.slug) !== null).length;
  if (!n) return null;
  return (
    <p class="row changedbar" id="changedbar">
      <span class="pill plain info">{n} changed</span>
      <span class="muted">since you last looked. Opening a feature takes it as seen.</span>
      <button type="button" class="linkbtn" id="mark-seen" onClick={seen.markAll}>
        Mark all as seen
      </button>
    </p>
  );
}

export function FeatureTable({ list }: { list: Summary[] }) {
  const { project, go, seen } = useApp();
  const total = project.flow.steps.length;
  return (
    <div class="scroll">
      <table class="ftbl">
        <thead>
          <tr>
            <th>Feature</th>
            <th>Size</th>
            <th>Current step</th>
            <th>Progress</th>
            <th>Who is next</th>
          </tr>
        </thead>
        <tbody>
          {list.map((f) => {
            const step = project.flow.steps.find((s) => s.id === f.current);
            return (
              <tr class="click" key={f.slug} onClick={() => go(`/features/${f.slug}`)}>
                <td>
                  <Link class="linkbtn" to={`/features/${f.slug}`}>
                    <b>{f.title}</b>
                  </Link>
                  <br />
                  <code>{f.slug}</code>
                  {seen.changed(f.slug) && (
                    <span class="pill plain info changed" data-changed={f.slug} title="Changed since you last looked">
                      {seen.changed(f.slug)}
                    </span>
                  )}
                </td>
                <td class="nw">
                  {f.size ?? "?"} · {f.route}
                </td>
                <td>
                  {f.released || !step ? (
                    <Pill kind="ok">Released</Pill>
                  ) : f.watch ? (
                    <div class="stepcell">
                      <b>Live for everyone</b>
                      <span class="row">
                        <Pill kind="info">Watching</Pill>
                        <span class="muted">
                          <WatchText w={f.watch} short />
                        </span>
                      </span>
                    </div>
                  ) : (
                    <div class="stepcell">
                      <b>{STEP[f.current]?.title ?? f.current}</b>
                      <span class="muted">
                        Step {f.index} of {total} · <code>{f.current}</code>
                      </span>
                      <span class="row">
                        {f.changesAsked.length ? <Pill kind="bad">Changes asked</Pill> : <StatusPill status={f.status} />}
                      </span>
                    </div>
                  )}
                </td>
                <td>
                  <Progress value={f.progress} />
                </td>
                <td>{f.released ? null : <NextMove f={f} />}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function Home() {
  const { me, project, features, go, openTask, role, saves } = useApp();
  const acts = actionsFor(me, project, features, saves);
  const open = features.filter((f) => !f.released);
  const avg = open.length ? Math.round(open.reduce((n, f) => n + f.progress, 0) / open.length) : 100;
  const sign = open.filter((f) => f.status === "signoff" || f.earlier?.some((e) => e.status === "signoff")).length;
  const stuck = open.filter((f) => f.status === "blocked" || f.status === "missed").length;
  const bugs = open.reduce((n, f) => n + f.blockingBugs.length, 0);
  const toFix = open.reduce((n, f) => n + (f.bugWork ?? []).length, 0) - bugs;
  // Teams that wait for another team, counted once per feature: the step stays running, the wait is still a cost.
  const waiting = open.reduce((n, f) => n + waitingTeams(f).length, 0);
  const urgent = acts.filter((a) => a.bad).length;
  const rechecks = open.reduce((n, f) => n + f.rechecks.length, 0);
  return (
    <>
      <div class="ph">
        <div>
          <h1>Home</h1>
          <p class="sub">
            {me.name} · {roleLabel(me)} · {acts.length ? `${acts.length} action${acts.length === 1 ? "" : "s"} waiting for you${urgent ? `, ${urgent} urgent` : ""}` : "nothing is waiting for you"}
          </p>
        </div>
      </div>
      <YourSaves />
      <ConnectCard />
      <div class="homegrid">
        <section>
          <div class="row sp">
            <h2>Your next actions</h2>
          </div>
          {acts.length ? (
            <div class="alist">
              {acts.map((a, i) => (
                <button type="button" class={`arow${a.bad ? " bad" : ""}`} data-task={i} key={i} onClick={() => openTask(a)}>
                  <span class="a-top">
                    <span class={`pill plain ${a.bad ? "bad" : "info"}`}>{a.tag}</span>
                    <code>{a.slug}</code>
                  </span>
                  <b>{a.title}</b>
                  <span class="muted">{a.text}</span>
                  <span class="chev" aria-hidden="true">
                    ›
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div class="lockbox">Nothing is waiting for you. New actions appear here when a step reaches your role.</div>
          )}
        </section>
        <section>
          <h2>Your numbers</h2>
          <div class="kpis two">
            {numbersFor(role, features).map(([v, l, t]) => (
              <Kpi key={l} value={v} label={l} tone={t} />
            ))}
          </div>
        </section>
      </div>
      <section>
        <h2>Project statistics</h2>
        <div class="statgroups">
          <div class="card statgroup" id="stats-where">
            <h3>Where features are</h3>
            <div class="kpis two">
              <Kpi value={String(open.length)} label="In progress" onClick={() => go("/features", { filter: "progress" })} />
              <Kpi value={String(features.length - open.length)} label="Released" onClick={() => go("/features", { filter: "released" })} />
            </div>
            <div class="avgbar">
              <span class="muted">Average progress of the features in progress</span>
              <Progress value={avg} />
            </div>
          </div>
          <div class="card statgroup" id="stats-attention">
            <h3>What needs attention</h3>
            {sign + stuck + waiting + bugs + toFix + rechecks === 0 ? (
              <p class="calm" id="nothing-needs-attention">
                <Pill kind="ok">All clear</Pill> No sign-off waits, nothing is blocked or missed, no team waits for another, no document to recheck, and no bug is open.
              </p>
            ) : (
            <div class="kpis two">
              {sign > 0 && <Kpi value={String(sign)} label="Waiting for a sign-off" tone={sign ? "warn" : "ok"} />}
              {stuck > 0 && <Kpi value={String(stuck)} label="Blocked or missed" tone={stuck ? "bad" : "ok"} />}
              {waiting > 0 && <Kpi value={String(waiting)} label="Blocked by another team" tone={waiting ? "bad" : "ok"} onClick={() => go("/features", { filter: "waiting" })} />}
              {bugs > 0 && <Kpi value={String(bugs)} label="Blocking bugs" tone={bugs ? "bad" : "ok"} />}
              {toFix > 0 && <Kpi value={String(toFix)} label="Other open bugs" tone="warn" />}
              {rechecks > 0 && <Kpi value={String(rechecks)} label="Documents to recheck after a change" tone="warn" onClick={() => go("/features", { filter: "recheck" })} />}
            </div>
            )}
          </div>
        </div>
      </section>
      <section>
        <h2>Features in progress</h2>
        <ChangedBar list={open} />
        {open.length ? <FeatureTable list={open} /> : <div class="lockbox">No feature is in progress.</div>}
      </section>
    </>
  );
}
