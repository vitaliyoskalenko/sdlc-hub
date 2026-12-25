// One feature: the Now strip and the Flow, Documents and Tasks tabs.

import { Fragment } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, type DelegatedTask, type FeatureDetail, type FlowStep, type StepState, type StepStatus, type Summary } from "./api.ts";
import { layout, Loop } from "./features.tsx";
import { RunButton } from "./console.tsx";
import { engineCmd, hubCmd, ROLE_DOES, roleOf, STATUS, STEP } from "./text.ts";
import { Costs } from "./costs.tsx";
import { ContractCard } from "./contract.tsx";
import { ConnectCard } from "./connect.tsx";
import { Documents } from "./documents.tsx";
import { QA } from "./qa.tsx";
import { causeText, RecheckCard, recheckDoc, recheckFor, recheckList } from "./recheck.tsx";
import { Release } from "./release.tsx";
import { SharedFilesCard } from "./shared.tsx";
import { asksMe, dueBy, DueWarning, QuestionsCard } from "./questions.tsx";
import { PendingList, SaveNote, SaveState, sentDecision, SignoffBox, useAction, usePending } from "./saves.tsx";
import { Cmd, CopyButton, hostFileUrl, jiraKey, Link, names, Pill, personName, RoleChip, signersText, StatusPill, teamName, useApp, waitText, WatchText } from "./ui.tsx";


/** Steps recorded on the QA or Release screen. */
export const SCREEN: Record<string, [string, string]> = {
  staging: ["release", "Open Release"],
  verify: ["qa", "Open QA"],
  autotests: ["qa", "Open QA"],
  "qa-final": ["qa", "Open QA"],
  accept: ["release", "Open Release"],
  release: ["release", "Open Release"],
};

const TABS: [string, string][] = [
  ["flow", "Flow"],
  ["documents", "Documents"],
  ["questions", "Questions"],
  ["tasks", "Tasks"],
  ["qa", "QA"],
  ["release", "Release"],
  ["costs", "Costs"],
];

const SOURCE: Record<string, string> = { specs: "main of product-specs", "hub-state": "the hub-state branch", "local-clone": "your local copy of the team repository" };

const GATE_BY: Record<string, string> = {
  role: "",
  "team-leads": "each team lead",
  "other-team-leads": "the lead of every other team",
  "contract-lead": "the contract team's lead",
};

export function Feature({ slug, tab, params }: { slug: string; tab: string; params: URLSearchParams }) {
  const { version, features, go, project, me, seen, session } = useApp();
  // ?edit=details opens the details form: the task page of epic sends the PM here to name the teams.
  const [editing, setEditing] = useState(params.get("edit") === "details");
  const askEdit = params.get("edit") === "details";
  useEffect(() => {
    if (askEdit) setEditing(true);
  }, [askEdit, slug]);
  // Opening a feature takes what changed in it as seen.
  const changed = seen.changed(slug);
  useEffect(() => {
    if (changed) seen.mark(slug);
  }, [slug, changed]);
  // Hooks before the early returns below.
  const detailsPending = usePending(slug, "details");
  const [d, setD] = useState<FeatureDetail | null | "missing">(null);
  useEffect(() => {
    let live = true;
    api.feature(slug, session.demo ? me.user : undefined).then((x) => live && setD(x), () => live && setD("missing"));
    return () => {
      live = false;
    };
  }, [slug, version, me.user]);

  if (d === "missing")
    return (
      <div class="lockbox">
        There is no feature <code>{slug}</code>. <Link to="/features">See all features</Link>
      </div>
    );
  if (!d) return <p class="muted">Loading {slug}…</p>;

  const { state, summary: f, feature } = d;
  const links = feature?.links ?? {};
  const waiting = state.waits.filter((w) => !w.done).length;
  const stale = d.documents.filter((x) => x.signoff === "stale").length + d.state.rechecks.filter((r) => !r.team).length;
  // Open questions of the spec and the teams' designs; red on the tab once one is overdue.
  const openQs = state.questions.filter((q) => q.open);
  const lateQs = openQs.filter((q) => q.overdue).length;
  const notes = [...state.warnings, ...state.issues.map((i) => `${i.file}${i.line ? `:${i.line}` : ""}: ${i.message}`)];
  return (
    <>
      <div class="fhead">
        <nav class="crumb" aria-label="Breadcrumb">
          <Link to="/features">Features</Link>
          <span aria-hidden="true">›</span>
          <select id="featsel" aria-label="Feature" value={slug} onChange={(e) => go(`/features/${e.currentTarget.value}${tab === "flow" ? "" : `/${tab}`}`)}>
            {features.map((x) => (
              <option key={x.slug} value={x.slug}>
                {x.title}
              </option>
            ))}
          </select>
        </nav>
        <div class="ph">
          <div>
            <h1>{f.title}</h1>
            <p class="sub">
              <code>{slug}</code> · size {f.size ?? "not set"} · route {f.route}
              {f.routeDefaulted ? " (no .route: counts as standard)" : ""} · owner {feature ? personName(project, feature.owner) : "unknown"} · {f.progress}% done
              {feature?.ui === false ? " · no user interface" : ""}
            </p>
          </div>
          <div class="row">
            {(
              [
                [links.jira ? (jiraKey(links.jira) ?? "Jira") : "Jira", links.jira],
                ["TaskMe", links.taskme],
                ["Confluence", links.confluence],
                ["Figma", links.figma],
                ["Staging", links.staging],
              ] as const
            ).map(([label, url]) =>
              url ? (
                <a key={label} class="btn sm" href={url} title={url} target="_blank" rel="noopener noreferrer">
                  {label} ↗
                </a>
              ) : null,
            )}
            {(me.roles.includes("pm") || me.roles.includes("admin")) && !editing && (
              <button type="button" class="btn sm" id="edit-details" onClick={() => setEditing(true)}>
                Edit details
              </button>
            )}
            {/* The designer keeps the feature's Figma page, and nothing else of feature.yaml. */}
            {me.roles.includes("designer") && !me.roles.includes("pm") && !me.roles.includes("admin") && !editing && (
              <button type="button" class="btn sm" id="edit-figma" onClick={() => setEditing(true)}>
                {links.figma ? "Change the Figma page" : "Set the Figma page"}
              </button>
            )}
          </div>
        </div>
        {editing && (me.roles.includes("pm") || me.roles.includes("admin") ? (
          <DetailsForm slug={slug} title={f.title} links={links} teams={feature?.teams ?? {}} ui={feature?.ui !== false} jira={project.tracker.type === "jira" ? project.tracker : undefined} close={() => setEditing(false)} />
        ) : (
          <FigmaPageForm slug={slug} title={f.title} page={links.figma ?? ""} close={() => setEditing(false)} />
        ))}
        <PendingList saves={detailsPending} />
        <NowStrip f={f} detail={d} tab={tab} />
        {notes.length > 0 && (
          <details class="more notes">
            <summary>
              {notes.length} note{notes.length === 1 ? "" : "s"} from detection
            </summary>
            <div>
              {notes.map((n, i) => (
                <p class="note warn" key={i}>
                  {n}
                </p>
              ))}
            </div>
          </details>
        )}
        <div class="tabs" role="tablist">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" class="tab" role="tab" data-ftab={id} aria-selected={tab === id} onClick={() => go(`/features/${slug}${id === "flow" ? "" : `/${id}`}`)}>
              {label}
              {id === "tasks" && waiting > 0 && (
                <span class="cnt" title={`${waiting} tasks waiting for another team`}>
                  {waiting}
                </span>
              )}
              {id === "questions" && openQs.length > 0 && (
                <span class={`cnt${lateQs ? " bad" : ""}`} title={lateQs ? `${openQs.length} open questions, ${lateQs} overdue: the step they are due before has started` : `${openQs.length} open questions`}>
                  {openQs.length}
                </span>
              )}
              {id === "documents" && stale > 0 && (
                <span class="cnt" title={`${stale} documents changed since sign-off or need validation`}>
                  {stale}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
      {/* At least a screen tall: a shorter tab does not pull the page up when it opens. */}
      <div class="tabbody" role="tabpanel">
      {tab === "documents" ? (
        <Documents slug={slug} detail={d} params={params} />
      ) : tab === "questions" ? (
        <QuestionsTab detail={d} />
      ) : tab === "tasks" ? (
        <Tasks detail={d} params={params} />
      ) : tab === "qa" ? (
        <QA detail={d} />
      ) : tab === "release" ? (
        <Release detail={d} />
      ) : tab === "costs" ? (
        <Costs detail={d} />
      ) : (
        <Flow detail={d} params={params} />
      )}
      </div>
    </>
  );
}

/** Every open question of the feature, and the answered ones; or why the tab is empty. */
function QuestionsTab({ detail }: { detail: FeatureDetail }) {
  if (!detail.state.questions.length)
    return <div class="lockbox">No open questions. The spec's "Open questions" and the open items of each team's sad.md show here, each with the step it must be settled before.</div>;
  return <QuestionsCard detail={detail} />;
}

function NowStrip({ f, detail, tab }: { f: Summary; detail: FeatureDetail; tab: string }) {
  const { me, project, go, saves } = useApp();
  if (f.released)
    return (
      <div class="now">
        <div class="now-m">
          <span class="k">Now</span>
          <span class="row">
            <Pill kind="ok">Released</Pill>
            <span>Nothing is waiting.</span>
          </span>
        </div>
      </div>
    );
  if (f.watch)
    return (
      <div class="now" id="now-watch">
        <div class="now-m">
          <span class="k">Now</span>
          <span class="row">
            <Pill kind="info">Watching</Pill>
            <WatchText w={f.watch} />
          </span>
        </div>
        <span class="muted">Nothing for you to do here now</span>
      </div>
    );
  const steps = project.flow.steps;
  const i = steps.findIndex((s) => s.id === f.current);
  const next = steps.slice(i + 1).find((s, k) => detail.state.steps[i + 1 + k]?.status !== "skipped");
  const role = f.role ?? steps[i]?.role ?? "";
  // The person's sign-off or return of this step is on its way to main: the step waits for the merge, not for them.
  const sent = sentDecision(saves, f.slug, f.current);
  // QA is done for now and a team fixes: the step is still QA's, the wait is not.
  const fixing = f.current === "verify" && f.waitingOn.length > 0 && f.waitingOn.every((u) => (f.bugWork ?? []).some((b) => !b.fixed && b.lead === u));
  const mine = !sent && (f.waitingOn.includes(me.user) || (!fixing && me.roles.includes(role) && !(f.status === "running" && f.waitingOn.length)));
  // A document of theirs built on an older spec: the person's move even when the current step is someone else's.
  const myRed = f.redCi.some((x) => x.lead === me.user);
  const myBugs = (f.bugWork ?? []).some((b) => (b.fixed ? me.roles.includes("qa") : b.lead === me.user));
  const myRecheck = f.rechecks.find((r) => recheckFor(me, project, r) === "owner");
  // An earlier step of theirs that came back: a changed document to sign again, or a return to rework.
  const cameBack = (f.earlier ?? []).filter((e) => !sentDecision(saves, f.slug, e.step));
  const myEarlier = cameBack.find((e) => e.waitingOn.includes(me.user));
  // Questions that name them wait for them too, whoever has the step.
  const myQuestions = detail.state.questions.filter(asksMe(me)).length;
  const lead = sent ? "" : fixing ? "Waits for " : f.status === "signoff" ? "Waiting for the sign-off of " : f.status === "returned" ? "Returned to " : "With ";
  // A gate that waits says whether one of the people is enough or each must sign.
  const gateBy = detail.awaiting.includes(f.current) ? (steps[i]?.gate?.by ?? "role") : undefined;
  const who = f.waitingOn.length ? (gateBy && !fixing ? signersText(project, f.waitingOn, gateBy) : names(project, f.waitingOn)) : f.by ? names(project, [f.by]) : "";
  return (
    <div class={`now${mine || myEarlier || myRed || myBugs || myRecheck || myQuestions ? " mine" : ""}`}>
      <div class="now-m">
        <span class="k">Now</span>
        <span class="row">
          <RoleChip role={role} />
          <b>
            step {i + 1} of {steps.length} · {f.current}
          </b>
          {f.changesAsked.length ? <Pill kind="bad">Changes asked</Pill> : <StatusPill status={f.status} />}
        </span>
        <span class="muted" id={sent ? "now-sent" : undefined}>
          {sent ? `Your ${sent.meta?.["decision"] === "return" ? "return" : "sign-off"} is waiting to merge` : `${lead}${roleOf(fixing ? "dev" : role).n}${who ? ` (${who})` : ""}`}
          {f.reason && !sent ? ` · ${f.reason}` : ""}
          {next && sent?.meta?.["decision"] !== "return" ? ` · then step ${steps.indexOf(next) + 1}, ${next.id}` : ""}
        </span>
        {f.redCi.map((x) => (
          <span key={x.team} class="waitline" data-red-ci={x.team}>
            {teamName(project, x.team)}'s latest pipeline is red{x.lead ? `: ${personName(project, x.lead)} fixes it` : ""}
            {x.url && (
              <>
                {" · "}
                <a href={x.url} target="_blank" rel="noopener noreferrer">
                  read the log ↗
                </a>
              </>
            )}
          </span>
        ))}
        {(f.bugWork ?? []).map((b) => (
          <span key={b.id} class="waitline" data-bug-work={b.id}>
            {b.id} {b.fixed ? "is fixed: QA retests it" : `is ${teamName(project, b.team)}'s to fix${b.lead ? `: ${personName(project, b.lead)}` : ""}`}
          </span>
        ))}
        {f.crossWaits.map((w) => (
          <span key={w.on} class="waitline">
            {waitText(project, w)}
          </span>
        ))}
        {cameBack.map((e) => (
          <span class="recheckline" key={e.step} data-came-back={e.step}>
            {"\u21BB"} {e.step} (step {steps.findIndex((s) => s.id === e.step) + 1}) {e.status === "signoff" ? "changed after its sign-off: it waits for" : "was returned to"} {names(project, e.waitingOn)}
          </span>
        ))}
        {f.rechecks.length > 0 && (
          <span class="recheckline" id="now-recheck">
            {"\u21BB"} To recheck: {recheckList(project, f.slug, f.rechecks)} · {causeText(project, f.slug, f.rechecks[0]!).split("; ")[0]}
          </span>
        )}
      </div>
      <div class="row">
        {myEarlier ? (
          <>
            <b>Your move</b>
            <button type="button" class="btn pri sm" id="now-came-back" onClick={() => go(`/features/${f.slug}`, { step: myEarlier.step })}>
              {myEarlier.status === "signoff" ? `Sign off ${myEarlier.step} again` : `Rework ${myEarlier.step}`}
            </button>
          </>
        ) : mine ? (
          <>
            <b>Your move</b>
            {tab !== "flow" && (
              <button type="button" class="btn pri sm" onClick={() => go(`/features/${f.slug}`, { step: f.current })}>
                Open the step
              </button>
            )}
          </>
        ) : myRed ? (
          <>
            <b>Your move</b>
            <span class="muted">Fix the red pipeline</span>
          </>
        ) : myBugs ? (
          <>
            <b>Your move</b>
            <button type="button" class="btn pri sm" id="now-bugs" onClick={() => go(`/features/${f.slug}/qa`)}>
              {me.roles.includes("qa") ? "Retest" : "Fix"} {(f.bugWork ?? []).filter((b) => (b.fixed ? me.roles.includes("qa") : b.lead === me.user)).map((b) => b.id).join(", ")}
            </button>
          </>
        ) : myRecheck ? (
          <>
            <b>Your move</b>
            <button type="button" class="btn pri sm" id="now-recheck-open" onClick={() => go(`/features/${f.slug}`, { step: myRecheck.step })}>
              Recheck {recheckDoc(project, f.slug, myRecheck)}
            </button>
          </>
        ) : sent ? (
          <>
            <SaveState save={sent} />
            {sent.state === "queued" ? <SaveNote save={sent} /> : <span class="muted">Nothing else is needed from you</span>}
          </>
        ) : myQuestions ? (
          <>
            <b>Your move</b>
            <button type="button" class="btn pri sm" id="now-questions" onClick={() => go(`/features/${f.slug}/questions`)}>
              Answer {myQuestions} question{myQuestions === 1 ? "" : "s"}
            </button>
          </>
        ) : (
          <span class="muted">Nothing for you to do here now</span>
        )}
      </div>
    </div>
  );
}

// --- Flow

/** How the flow map uses colour: by status (the default), by role with an icon per status, or as the path walked so far. */
export type FlowLook = "status" | "roles" | "path";
const LOOKS: [FlowLook, string, string][] = [
  ["status", "Status", "Each step's status in colour: grey is done, the strong colour is the step in progress, amber and red need someone"],
  ["roles", "Roles", "Each lane in its role's colour; an icon in each step shows its status"],
  ["path", "Path", "A thick line shows the path walked so far, a dashed one the steps ahead"],
];
const LOOK_KEY = "hub.flowlook";
/** An icon per status, for the Roles look (and done in the Status look). FE0E keeps them text, not emoji. */
/** Done, but built on an older version of what it depends on. */
const RECHECK_ICON = "\u21BB";
const ICON: Partial<Record<StepStatus, string>> = { done: "\u2713", running: "\u25B6\uFE0E", ready: "\u25B7\uFE0E", signoff: "\u2016", returned: "\u21A9\uFE0E", blocked: "\u2715", missed: "!", skipped: "\u2013" };

function FlowMap({ detail, selected, pick, look }: { detail: FeatureDetail; selected: string; pick: (id: string) => void; look: FlowLook }) {
  const { project } = useApp();
  const steps = project.flow.steps;
  const lanes = project.flow.lanes;
  const W = 540, rowH = 30, top = 26, numW = 20;
  const laneW = (W - numW - 6) / lanes.length;
  const H = top + steps.length * rowH + 8;
  // Room for the status icon in each step, in the looks that show one.
  const pad = look === "path" ? 0 : 12;
  const P = Object.fromEntries(Object.entries(layout(steps, lanes, numW, laneW, top, rowH)).map(([k, v]) => [k, k === "fix" ? v : { ...v, w: v.w + pad }]));
  const status = (id: string) => detail.state.steps.find((s) => s.id === id)?.status ?? "todo";
  const flowed = ["done", "running", "signoff", "blocked", "ready", "returned"];
  const icon = (st: StepStatus, recheck?: boolean) => (recheck && look !== "path" ? RECHECK_ICON : look === "roles" ? ICON[st] : look === "status" && st === "done" ? ICON.done : undefined);
  const rechecked = (id: string) => detail.state.steps.find((s) => s.id === id)?.recheck;
  const current = steps.find((s) => s.id === detail.state.current);
  // The lane whose role the popup explains, and where, in the map's own box.
  const [lane, setLane] = useState<{ r: string; x: number; y: number } | null>(null);
  const tip = (r: string, el: Element) => {
    const box = el.closest(".mapwrap");
    if (!box) return;
    const a = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    // Kept inside the box: the popup is up to 250px wide and centred on the lane.
    const x = Math.min(Math.max(a.left + a.width / 2 - b.left + box.scrollLeft, 129), box.scrollWidth - 129);
    setLane({ r, x, y: a.bottom - b.top + 4 });
  };
  return (
    <>
    {lane && (
      <div class="lanetip" id="lane-tip" role="tooltip" style={{ left: `${lane.x}px`, top: `${lane.y}px` }}>
        <b>{roleOf(lane.r).n}</b>
        <span>{ROLE_DOES[lane.r] ?? ""}</span>
        <span class="muted">
          Steps: {steps.filter((s) => s.role === lane.r).map((s) => s.id).join(", ")}
        </span>
      </div>
    )}
    <svg class={`flow look-${look}`} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`Flow of ${detail.state.slug}: ${steps.length} steps in ${lanes.length} role lanes`}>
      <defs>
        <marker id="fa" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M0 1L7.5 4L0 7Z" fill="var(--wire)" />
        </marker>
        <marker id="fd" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M0 1L7.5 4L0 7Z" fill={look === "path" ? "var(--accent)" : "var(--ink)"} />
        </marker>
        <marker id="fb" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M0 1L7.5 4L0 7Z" fill="var(--bad)" />
        </marker>
      </defs>
      {lanes.map((r, i) => (
        <g key={r}>
          <rect class={`band role-${roleOf(r).css}`} x={numW + i * laneW + 2} y="18" width={laneW - 4} height={H - 20} rx="7" />
          <g
            class="lanehd"
            data-lane={r}
            tabIndex={0}
            aria-label={`${roleOf(r).n}: ${ROLE_DOES[r] ?? ""}`}
            onMouseEnter={(e) => tip(r, e.currentTarget)}
            onFocus={(e) => tip(r, e.currentTarget)}
            onMouseLeave={() => setLane(null)}
            onBlur={() => setLane(null)}
          >
            <rect x={numW + i * laneW + 2} y="0" width={laneW - 4} height="17" fill="transparent" />
            <text class={`lanehead role-${roleOf(r).css}`} x={numW + (i + 0.5) * laneW} y="12" text-anchor="middle">
              {roleOf(r).s}
            </text>
          </g>
        </g>
      ))}
      {steps.map((s, i) => (
        <text key={`n${s.id}`} class="rownum" x={numW / 2} y={P[s.id]!.cy + 3} text-anchor="middle">
          {i + 1}
        </text>
      ))}
      {steps.slice(0, -1).map((s, i) => {
        const nx = steps[i + 1]!;
        const a = P[s.id]!, b = P[nx.id]!, y1 = a.cy + 11, y2 = b.cy - 12, my = (y1 + y2) / 2;
        // A step the route skipped is passed through, so the path walked does not break at it.
        const passed = (x: string) => status(x) === "done" || (status(x) === "skipped" && steps.slice(steps.indexOf(steps.find((y) => y.id === x)!) + 1).some((y) => status(y.id) !== "todo" && status(y.id) !== "skipped"));
        const done = passed(s.id) && (flowed.includes(status(nx.id)) || passed(nx.id));
        return <path key={`w${s.id}`} class={`wire${done ? " done" : ""}`} d={Math.abs(a.cx - b.cx) < 1 ? `M${a.cx} ${y1}V${y2}` : `M${a.cx} ${y1}V${my}H${b.cx}V${y2}`} marker-end={`url(#${done ? "fd" : "fa"})`} />;
      })}
      {P["fix"] && P["verify"] && <Loop v={P["verify"]} fx={P["fix"]} marker="fb" />}
      {steps.map((s, i) => {
        const p = P[s.id]!;
        const st = status(s.id);
        const ic = icon(st, rechecked(s.id));
        const x0 = p.cx - p.w / 2;
        return (
          <g
            key={s.id}
            class={`node st-${st} role-${roleOf(s.role).css}${s.id === current?.id ? " here" : ""}${rechecked(s.id) ? " recheck" : ""}`}
            data-step={s.id}
            tabIndex={0}
            role="button"
            aria-label={`Step ${i + 1}, ${STEP[s.id]?.title ?? s.id}, ${STATUS[st][1]}${rechecked(s.id) ? ", to recheck: something it is built on changed" : ""}`}
            onClick={() => pick(s.id)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), pick(s.id))}
          >
            {selected === s.id && <rect class="sel" x={x0 - 3.5} y={p.cy - 14.5} width={p.w + 7} height="29" rx="9" />}
            {s.id === current?.id && <rect class="pulse" x={x0 - 1} y={p.cy - 12} width={p.w + 2} height="24" rx={s.kind === "engine" ? 7 : 12} />}
            <rect class="b" x={x0} y={p.cy - 11} width={p.w} height="22" rx={s.kind === "engine" ? 6 : 11} />
            {ic && (
              <text class="ic" x={x0 + 10} y={p.cy + 3.8} text-anchor="middle">
                {ic}
              </text>
            )}
            <text x={p.cx + (ic ? pad / 2 : 0)} y={p.cy + 3.8} text-anchor="middle">
              {s.id}
            </text>
          </g>
        );
      })}
      {P["fix"] && (
        <g class="node st-todo role-dev">
          <rect class="b" x={P["fix"].cx - 20} y={P["fix"].cy - 11} width="40" height="22" rx="6" />
          <text x={P["fix"].cx} y={P["fix"].cy + 3.8} text-anchor="middle">
            fix
          </text>
        </g>
      )}
      {current && <NowMark detail={detail} at={P[current.id]!} lane={lanes.indexOf(current.role)} fixRow={current.id === "verify" && !!P["fix"]} look={look} width0={W} />}
    </svg>
    </>
  );
}

/** "now" beside the step in progress, pointing at it; on the free side of the row (the fix loop sits left of verify). */
function NowMark({ detail, at, lane, fixRow, look, width0 }: { detail: FeatureDetail; at: { cx: number; cy: number; w: number }; lane: number; fixRow: boolean; look: FlowLook; width0: number }) {
  const { project } = useApp();
  const st = detail.state.steps.find((x) => x.id === detail.state.current);
  const who = st?.waitingOn?.[0] ?? st?.by;
  const right = lane === 0 || fixRow;
  const edge = right ? at.cx + at.w / 2 + 5 : at.cx - at.w / 2 - 5;
  const width = (t: string) => t.length * 6.2 + 16;
  // The first name, when it fits beside the step.
  const named = look === "path" && who ? `now \u00B7 ${personName(project, who).split(" ")[0]}` : "now";
  const label = (right ? edge + 2 + width(named) <= width0 : edge - 2 - width(named) >= 0) ? named : "now";
  const w = width(label);
  const x = right ? edge + 2 : edge - 2 - w;
  return (
    <g class="nowmark" id="flow-now" aria-hidden="true">
      <rect x={x} y={at.cy - 9} width={w} height="18" rx="9" />
      <path d={right ? `M${edge + 3} ${at.cy - 4}L${edge - 2} ${at.cy}L${edge + 3} ${at.cy + 4}Z` : `M${edge - 3} ${at.cy - 4}L${edge + 2} ${at.cy}L${edge - 3} ${at.cy + 4}Z`} />
      <text x={x + w / 2} y={at.cy + 3.6} text-anchor="middle">
        {label}
      </text>
    </g>
  );
}

/** What the colours, lines and icons of the map mean, in the chosen look. */
function FlowLegend({ look, recheck }: { look: FlowLook; recheck: boolean }) {
  const items: [string, string][] =
    look === "status"
      ? [["done", "\u2713 done"], ["running", "in progress"], ["signoff", "waiting for sign-off"], ["bad", "blocked, returned or missed"], ["todo", "not started"], ["skipped", "skipped"]]
      : look === "roles"
        ? [["i", "\u2713 done"], ["i", "\u25B6\uFE0E running"], ["i", "\u2016 waiting for sign-off"], ["i", "\u21A9\uFE0E returned"], ["i", "\u2715 blocked"], ["i", "! missed"], ["i", "\u2013 skipped"]]
        : [["donepath", "the path so far"], ["ahead", "steps ahead"], ["signoff", "waiting for sign-off"], ["bad", "blocked, returned or missed"]];
  return (
    <div class={`legend look-${look}`} id="flow-legend">
      {items.map(([c, l]) =>
        c === "i" ? (
          <span key={l} class="lgi">
            {l}
          </span>
        ) : (
          <span key={l}>
            <i class={`lg ${c}`} />
            {l}
          </span>
        ),
      )}
      <span>
        <i class="lg nowlg">now</i>the step in progress
      </span>
      {recheck && (
        <span class="lgrecheck">
          <b>{"\u21BB"}</b> to recheck: something it is built on changed
        </span>
      )}
    </div>
  );
}

function useFlowLook(): [FlowLook, (l: FlowLook) => void] {
  const [look, setLook] = useState<FlowLook>(() => {
    try {
      const v = localStorage.getItem(LOOK_KEY);
      return LOOKS.some(([k]) => k === v) ? (v as FlowLook) : "status";
    } catch {
      return "status";
    }
  });
  const set = (l: FlowLook) => {
    setLook(l);
    try {
      localStorage.setItem(LOOK_KEY, l);
    } catch {
      /* kept for this visit only */
    }
  };
  return [look, set];
}

/** A step's rechecks: a developer sees their own team's, and the other teams' in one line. */
function StepRechecks({ detail, id }: { detail: FeatureDetail; id: string }) {
  const { me, project } = useApp();
  const all = detail.state.rechecks.filter((r) => r.step === id);
  const ownTeam = me.roles.includes("dev") && me.team && all.some((r) => r.team === me.team);
  const shown = ownTeam ? all.filter((r) => !r.team || r.team === me.team) : all.filter((r) => !r.team).length ? all.filter((r) => !r.team) : all.slice(0, 1);
  const others = all.filter((r) => !shown.includes(r));
  return (
    <>
      {shown.map((r) => (
        <RecheckCard key={r.team ?? r.file} slug={detail.state.slug} r={r} />
      ))}
      {others.length > 0 && (
        <p class="muted" id="recheck-others">
          Also to recheck: {others.map((r) => recheckDoc(project, detail.state.slug, r)).join(", ")}.
        </p>
      )}
    </>
  );
}

/** The command for a step, by its kind and state (revision 52: decide is the QA final check; return sends a step back). */
/** The feature's documents in product-specs a step's file names: the file itself, or each under a folder (contracts/*). */
export function docsFor(detail: FeatureDetail, file: string): string[] {
  const paths = detail.documents.map((d) => d.path);
  return file.endsWith("/*") ? paths.filter((p) => p.startsWith(file.slice(0, -1))) : paths.filter((p) => p === file);
}

export function stepCommand(a: Parameters<typeof hubCmd>[0], s: FlowStep, st: StepState, current: string, slug: string): string {
  if (s.id === "qa-final") return hubCmd(a, "decide", slug);
  if (st.status === "signoff" || (s.kind === "hub" && !s.llm && s.id !== "autotests")) return hubCmd(a, "signoff", `${s.id} ${slug}`);
  if (s.id === "autotests") return hubCmd(a, "test", slug);
  if (s.id === "verify") return hubCmd(a, "verify", slug);
  if (s.id === "release") return hubCmd(a, "release", slug);
  if (s.kind === "engine" && s.id === current && st.status !== "returned") return hubCmd(a, "next", slug);
  return hubCmd(a, "run", `${s.id} ${slug}`);
}

/**
 * A step's file in each team repository that runs it, once the team published it: its page on the git host, on the
 * feature's branch until the team's merge request merged, so a reviewer reads it without a clone.
 */
export function teamFileLinks(project: ReturnType<typeof useApp>["project"], detail: FeatureDetail, s: FlowStep, st: StepState, file: string): [string, string][] {
  const slug = detail.state.slug;
  if (s.kind !== "engine" || !s.in || s.in === "specs" || ["todo", "ready", "skipped"].includes(st.status)) return [];
  const ids = s.in === "contract" && detail.state.contractTeam ? [detail.state.contractTeam] : detail.state.teams.map((t) => t.id);
  const folder = file.endsWith("/*") ? file.slice(0, -1) : file.endsWith("/") ? file : undefined;
  return ids.flatMap((id): [string, string][] => {
    const t = detail.state.teams.find((x) => x.id === id);
    const repo = project.teams.find((x) => x.id === id)?.repo;
    // The review's name carries its date: the team's latest one.
    const path = file.includes("<date>") ? t?.snapshot?.review?.file : file;
    const has = path && t?.snapshot?.files.some((f) => (folder ? f.startsWith(folder) : f === path));
    if (!t || t.source !== "hub-state" || !repo || !has) return [];
    const ref = t.snapshot?.mr?.state === "merged" ? "main" : `feat/${slug}`;
    return [[id, hostFileUrl(project, repo, ref, `docs/features/${slug}/${path}`)]];
  });
}

/** Why Sign off waits, as the server would refuse it: epic approves the teams and their leads, so they come first. */
export function passWhyOf(step: string, detail: FeatureDetail): string | undefined {
  const st = detail.state.steps.find((s) => s.id === step);
  if (st?.source === "local-clone" && st.pushed) return "Pushed: Sign off opens when the team's pipeline has published it, usually in a minute or two.";
  if (st?.source === "local-clone") return `Push feat/${detail.state.slug} first: what you sign off is only in your clone, and the others must see it.`;
  const cells = detail.qa.matrix.open.length;
  if (step === "verify" && !detail.qa.matrix.complete) return `To sign off, every cell must be pass or n/a: ${cells} ${cells === 1 ? "is" : "are"} not yet${Object.keys(detail.qa.matrix.recheck).length ? ", counting the ones to check again after a bug" : ""}.`;
  // Returned with bugs: the retest comes before the sign-off. The save and the guard refuse it too (passBlocker).
  const left = detail.state.bugWork ?? [];
  if (step === "verify" && st?.status === "returned" && left.length) return `${left.map((b) => b.id).join(", ")} ${left.length === 1 ? "is" : "are"} not closed yet: retest and close first, or reject.`;
  return step === "epic" && !Object.keys(detail.feature?.teams ?? {}).length ? "Name the teams and their leads first, with Edit details: the sign-off approves them." : undefined;
}

/** The engine commands a step passes its stage to, and the prompt the hub hands over with them. */
export function stagePrompt(project: ReturnType<typeof useApp>["project"], assistant: ReturnType<typeof useApp>["assistant"], s: FlowStep, detail: FeatureDetail): { engine: string[]; prompt: string } {
  const slug = detail.state.slug;
  const hint = STEP[s.id]?.hint;
  // A review that asked for changes: the fixes come first, then the review again.
  const asked = detail.state.steps.find((x) => x.id === s.id)?.changesAsked?.length;
  const engine = [...(asked ? (project.flow.steps.find((x) => x.id === "implement")?.stages ?? []) : []), ...s.stages].map((stage) => engineCmd(project.engine.invoke[assistant], stage, slug));
  const prompt = s.llm ? [...engine, ...(hint ? ["", hint] : []), "", `Feature: ${detail.summary.title} (${slug}).${detail.feature?.links?.jira ? ` Jira: ${detail.feature.links.jira}.` : ""}${detail.feature?.links?.taskme ? ` TaskMe: ${detail.feature.links.taskme}.` : ""}`].join("\n").trim() : "";
  return { engine, prompt };
}

export function StepPanel({ detail, id }: { detail: FeatureDetail; id: string }) {
  const { project, me, assistant, go } = useApp();
  const steps = project.flow.steps;
  const s = steps.find((x) => x.id === id)!;
  const st = detail.state.steps.find((x) => x.id === id) ?? { id, role: s.role, status: "todo" as const };
  const text = STEP[id];
  const slug = detail.state.slug;
  const n = steps.indexOf(s) + 1;
  const cmd = stepCommand(assistant, s, st, detail.state.current, slug);
  const { engine, prompt } = stagePrompt(project, assistant, s, detail);
  const gateOwner = s.gate && s.gate.role !== "auto" && (st.signers ?? st.waitingOn ?? []).includes(me.user);
  const signs = detail.awaiting.includes(id) && !!gateOwner;
  // A step the lead gave to another developer of the team: theirs to run, not the lead's.
  const givenTo = detail.state.stepOwners.find((o) => o.step === id && o.team === me.team)?.owner;
  const gaveAway = givenTo && givenTo !== me.user && !(signs || (st.status === "signoff" && gateOwner)) && st.status !== "done" ? givenTo : undefined;
  // Their team finished this step before the others and goes on with the next one.
  const goOn = detail.state.ahead?.find((a) => a.team === me.team && a.from === id);
  // The assistant's command is the sign-off itself (epic, accept): it is a second way to the same thing.
  const sameAsSignoff = signs && cmd === hubCmd(assistant, "signoff", `${id} ${slug}`);
  // What the epic sign-off approves: the teams and their leads in feature.yaml.
  const teams = Object.entries(detail.feature?.teams ?? {});
  const editsDetails = me.roles.some((r) => r === "pm" || r === "admin");
  const time = detail.state.times.find((t) => t.step === id);
  // A stage of a team repository: the engine's command can start in the person's clone of it.
  const contract = project.teams.find((t) => t.api_contract);
  const teamOf = text?.where.startsWith("the contract team") ? contract : project.teams.find((t) => t.id === me.team);
  const teamRun = s.kind === "engine" && text && text.where !== "product-specs" && me.roles.includes("dev") && teamOf && !["done", "skipped"].includes(st.status) ? teamOf : undefined;
  // A step's files in a team repository, once the team published them: a link to each on the host, on the feature's
  // branch until the team's merge request merged, so a reviewer reads them without a clone.
  const teamLinks = (file: string) => teamFileLinks(project, detail, s, st, file);
  // The rollout is over and Ops watches it: the step is not running any more, nor done yet.
  const watching = id === "release" ? detail.summary.watch : null;
  // The person's own decision comes first once there is a result to decide on: what the step is built on and who did what
  // is below it. A stage that has still to run, or to run again, comes before its sign-off.
  const decideFirst = signs && (st.status === "signoff" || s.kind === "hub");
  const decision = signs && (
    <>
      {decideFirst && st.reason && (
        <p id="decide-why">
          <b>{st.status === "returned" ? "Returned" : "Why it waits for you"}:</b> {st.reason}
        </p>
      )}
      {id === "epic" && !passWhyOf(id, detail) && (
        <p id="epic-next">
          <b>What to do:</b> check the size ({detail.summary.size ?? "not set"}), the route ({detail.summary.route}) and the teams below. If they are right, Sign off: the feature moves on to {steps[steps.indexOf(s) + 1]?.id ?? "the next step"}. If the size or the route is wrong, Return it to the PO with the reason.
        </p>
      )}
      <SignoffBox slug={slug} step={id} passWhy={passWhyOf(id, detail)} detail={detail} />
    </>
  );
  return (
    <>
      <div class={`sd role-${roleOf(s.role).css}`}>
        <div class="row">
          <RoleChip role={s.role} text={roleOf(s.role).n} />
          <span class="muted">
            Step {n} of {steps.length}
          </span>
          <span class="tag">{s.kind === "engine" ? "engine stage" : "hub step"}</span>
          {!s.llm && <span class="tag">no LLM</span>}
          {watching ? <Pill kind="info">Watching</Pill> : st.changesAsked?.length ? <Pill kind="bad">Changes asked</Pill> : <StatusPill status={st.status} />}
        </div>
        <h3 id="steph">{text?.title ?? id}</h3>
        <p>{text?.what ?? ""}</p>
        {text && (
          <div class="row">
            <span class="k">Runs in</span>
            <span class="rl">{text.where}</span>
          </div>
        )}
      </div>
      {decideFirst && decision}
      <SharedFilesCard detail={detail} step={id} />
      <StepRechecks detail={detail} id={id} />
      <QuestionsCard detail={detail} only={(q) => dueBy(detail, steps, id).includes(q)} title="Open before this step" fold />
      <ContractCard detail={detail} step={id} />
      {me.roles.includes(s.role) && st.status !== "done" && st.status !== "skipped" && <ConnectCard step={id} compact />}
      <div class="kv">
        {time && (
          <>
            <span class="k">Time</span>
            <span data-time={id}>
              {duration(time.hours)}
              {time.finished ? `, ${day(time.started)} to ${day(time.finished)}` : `, started ${day(time.started)}`}
            </span>
          </>
        )}
        {watching && (
          <>
            <span class="k">Watch ends</span>
            <span id="watch-ends">
              {watching.until}, in {watching.left} day{watching.left === 1 ? "" : "s"}; then it becomes Released by itself
            </span>
          </>
        )}
        {st.by && (
          <>
            <span class="k">{st.status === "running" ? "Running" : st.status === "returned" ? "Returned by" : "Done by"}</span>
            <span>{personName(project, st.by)}</span>
          </>
        )}
        {st.waitingOn && st.waitingOn.length > 0 && (
          <>
            <span class="k">Waiting on</span>
            <span id="waiting-on">{detail.awaiting.includes(id) && !(id === "verify" && detail.state.bugWork?.some((b) => b.lead && st.waitingOn!.includes(b.lead))) ? signersText(project, st.waitingOn, s.gate?.by ?? "role", true) : names(project, st.waitingOn)}</span>
          </>
        )}
        {st.reason && !decideFirst && (
          <>
            <span class="k">{st.status === "returned" ? "Reason" : "Why"}</span>
            <span>{st.reason}</span>
          </>
        )}
        {st.source && (
          <>
            <span class="k">Evidence from</span>
            <span>{SOURCE[st.source]}</span>
          </>
        )}
        {s.gate && (
          <>
            <span class="k">Sign-off</span>
            <span>
              <b>{s.gate.role === "auto" ? "Automatic gate" : roleOf(s.gate.role).n}</b>
              {GATE_BY[s.gate.by] ? ` (${GATE_BY[s.gate.by]})` : ""} · {s.gate.text}
              {st.status === "done" && s.gate.role !== "auto" ? " · recorded" : ""}
              {st.stale ? " · the file changed since its sign-off" : ""}
            </span>
          </>
        )}
        {s.role === "dev" && id !== "implement" && s.in && s.in !== "specs" && (
          <>
            <span class="k">Runs it</span>
            <span id="step-runner">
              <StepRunners detail={detail} step={s} done={st.status === "done" || st.status === "skipped"} />
            </span>
          </>
        )}
        {id === "epic" && (
          <>
            <span class="k">Teams</span>
            <span id="epic-teams">
              {teams.length ? teams.map(([t, x]) => `${teamName(project, t)}: ${names(project, [x.lead])}`).join(" · ") : "None named yet"}
              {teams.length && detail.feature?.ui === false ? " · no user interface" : ""}
              {editsDetails && st.status !== "done" && (
                <>
                  {" "}
                  <button type="button" class="linkbtn" id="epic-teams-edit" onClick={() => go(`/features/${slug}`, { step: id, edit: "details" })}>
                    {teams.length ? "Change" : "Name them"}
                  </button>
                </>
              )}
            </span>
          </>
        )}
        {text && (
          <>
            <span class="k">Files</span>
            <span class="chips">
              {text.files.map((x) =>
                docsFor(detail, x).length ? (
                  docsFor(detail, x).map((p) => (
                    <button type="button" key={p} class="filechip" onClick={() => go(`/features/${slug}/documents`, { doc: p })}>
                      {p}
                    </button>
                  ))
                ) : teamLinks(x).length ? (
                  teamLinks(x).map(([team, url]) => (
                    <a key={`${team}:${x}`} class="filechip" href={url} target="_blank" rel="noopener noreferrer" data-team-file={`${team}:${x}`} title={`${x} in the ${team} repository, on its branch for this feature`}>
                      {teamLinks(x).length > 1 ? `${team}: ` : ""}
                      {x} ↗
                    </a>
                  ))
                ) : (
                  <code key={x}>{x}</code>
                ),
              )}
            </span>
          </>
        )}
      </div>
      <ReplyBox detail={detail} id={id} />
      {SCREEN[id] && (
        <div class="row">
          <button type="button" class="btn" data-screen={SCREEN[id]![0]} onClick={() => go(`/features/${slug}/${SCREEN[id]![0]}`)}>
            {SCREEN[id]![1]}
          </button>
          <span class="muted">This step is recorded there.</span>
        </div>
      )}
      {/* The command is for the people who run or sign the step; the others see whose it is. A step that waits for
          someone else's sign-off has no command for the person who ran it. */}
      {gaveAway ? (
        <div class="card" id="step-assistant">
          <span class="k">Your part</span>
          <p>
            You gave {id} to {personName(project, gaveAway)}: they run it{st.unpublished ? ", and finished it in their clone; it shows here once they push it" : ""}. Take it back in Runs it above.
          </p>
        </div>
      ) : me.team && st.teamsDone?.includes(me.team) ? (
        <div class="card" id="step-assistant">
          <span class="k">Your part</span>
          <p>
            Done. {id} still waits for {names(project, st.waitingOn ?? [])}
            {goOn ? (
              <>
                . Your team goes on with{" "}
                <button type="button" class="linkbtn" id="go-on" onClick={() => go(`/features/${slug}`, { step: goOn.step })}>
                  {goOn.step}
                </button>
                {goOn.owner && goOn.owner !== me.user ? `, which is ${personName(project, goOn.owner)}'s` : ""}.
              </>
            ) : (
              ": nothing to run now."
            )}
          </p>
        </div>
      ) : st.status === "signoff" && !gateOwner && me.roles.includes(s.role) && s.gate && s.gate.role !== "auto" ? (
        <div class="card" id="step-assistant">
          <span class="k">Your part</span>
          <p>
            Done. {id} waits for the sign-off of {roleOf(s.gate.role).n}
            {st.waitingOn?.length ? ` (${signersText(project, st.waitingOn, s.gate.by)})` : ""}: nothing to run now. If it comes back, it is yours again.
          </p>
        </div>
      ) : me.roles.includes(s.role) || gateOwner || (s.gate && s.gate.role !== "auto" && me.roles.includes(s.gate.role)) ? (
        <div class="card" id="step-assistant">
          <span class="k">{sameAsSignoff ? "Or in your assistant" : "In your assistant"}</span>
          {s.kind === "engine" && ["ready", "todo", "returned"].includes(st.status) && me.roles.includes(s.role) && <DueWarning detail={detail} step={id} />}
          <Cmd text={cmd} />
          {st.status === "signoff" && s.gate && s.gate.role !== "auto" && <Cmd text={hubCmd(assistant, "return", `${id} ${slug} "<reason>"`)} />}
          <p class="muted">
            {sameAsSignoff
              ? "The same as Sign off above, from your assistant: one of the two is enough. It does not call the LLM."
              : st.status === "signoff"
              ? "The evidence is there and the gate waits for the sign-off. The first command records it, the second sends the step back with a reason. No LLM is involved."
              : !s.llm
                ? "This command records a result. It does not call the LLM."
                : engine.length
                  ? `The hub checks the gate, then passes the stage to ${engine.join(" and ")} with the prompt below.`
                  : "A hub step: the hub runs it with the prompt below."}
          </p>
          {teamRun && (
            <div id="team-run">
              <span class="k">Or straight in your clone of {teamRun.repo}</span>
              {engine.map((e) => (
                <div class="cmd" key={e}>
                  <RunButton text={e} assistant={assistant} team={teamRun} />
                  <code>{e}</code>
                </div>
              ))}
              <p class="muted">The console starts your assistant in that clone with the engine's command. The hub runs it only while this step is yours, and records that it started.</p>
            </div>
          )}
          {prompt && (
            <details class="more">
              <summary>Prompt the hub passes</summary>
              <div>
                <pre class="wrap">{prompt}</pre>
                <div>
                  <CopyButton text={prompt} label="copy prompt" />
                </div>
              </div>
            </details>
          )}
        </div>
      ) : (
        <p class="muted" id="not-your-step">
          {roleOf(s.role).n} runs this step in their assistant. The command for each step is in <Link to="/help#help-commands">Help</Link>.
        </p>
      )}
      {!decideFirst && decision}
    </>
  );
}

/** The steps as a list, for a phone, where the role-lane map does not fit. */
function FlowList({ detail, selected }: { detail: FeatureDetail; selected: string }) {
  const { go, project } = useApp();
  const pick = (x: string) => {
    go(`/features/${detail.state.slug}`, { step: x });
    setTimeout(() => document.getElementById("steppanel")?.scrollIntoView({ block: "start" }), 60);
  };
  return (
    <ol class="flowlist" aria-label={`Steps of ${detail.state.slug}`}>
      {project.flow.steps.map((s, i) => {
        const st = detail.state.steps.find((x) => x.id === s.id)?.status ?? "todo";
        return (
          <li key={s.id}>
            <button type="button" data-flow-item={s.id} aria-current={s.id === selected ? "step" : undefined} class={`st-${st}`} onClick={() => pick(s.id)}>
              <span class="num">{i + 1}</span>
              <span class="nm">
                <b>{STEP[s.id]?.title ?? s.id}</b>
                <code>{s.id}</code>
              </span>
              <RoleChip role={s.role} />
              {st !== "todo" && <StatusPill status={st} />}
              {detail.state.steps.find((x) => x.id === s.id)?.recheck && <Pill kind="warn">{"\u21BB"} recheck</Pill>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Flow({ detail, params }: { detail: FeatureDetail; params: URLSearchParams }) {
  const { go, project } = useApp();
  const ids = project.flow.steps.map((s) => s.id);
  const asked = params.get("step");
  const id = asked && ids.includes(asked) ? asked : detail.state.current === "released" ? ids[ids.length - 1]! : detail.state.current;
  const [look, setLook] = useFlowLook();
  return (
    <div class="flowgrid">
      <div class="card">
        <div class="lookbar">
          <span class="k">Highlight</span>
          <div class="seg sm" role="group" aria-label="What the map highlights">
            {LOOKS.map(([k, l, t]) => (
              <button type="button" key={k} data-flowlook={k} aria-pressed={look === k} title={t} onClick={() => setLook(k)}>
                {l}
              </button>
            ))}
          </div>
        </div>
        <div class="mapwrap">
          <FlowMap detail={detail} selected={id} look={look} pick={(x) => go(`/features/${detail.state.slug}`, { step: x })} />
        </div>
        <FlowList detail={detail} selected={id} />
        <FlowLegend look={look} recheck={detail.state.rechecks.length > 0} />
        <LeadTime detail={detail} />
      </div>
      <div class="card" id="steppanel">
        <StepPanel detail={detail} id={id} />
      </div>
    </div>
  );
}

const LINKS = [
  ["jira", "Jira"],
  ["taskme", "TaskMe"],
  ["confluence", "Confluence"],
  ["figma", "Figma"],
  ["staging", "Staging"],
] as const;

/** The PM's light edits: the title and the links, saved to feature.yaml through a merge request. */
function DetailsForm({ slug, title, links, teams, ui, jira, close }: { slug: string; title: string; links: Partial<Record<(typeof LINKS)[number][0], string>>; teams: Record<string, { lead: string }>; ui: boolean; jira: { url?: string; project_key?: string } | undefined; close: () => void }) {
  const { run, busy, problem } = useAction();
  const { project } = useApp();
  // The engineers of each team; its lead first.
  const crew = (team: string) => project.people.filter((p) => p.roles.includes("dev") && p.team === team).sort((a, b) => Number(b.lead) - Number(a.lead));
  const [tm, setTm] = useState<Record<string, string>>(Object.fromEntries(Object.entries(teams).map(([id, t]) => [id, t.lead])));
  const [hasUi, setHasUi] = useState(ui);
  const teamsChanged = JSON.stringify(Object.entries(tm).sort()) !== JSON.stringify(Object.entries(teams).map(([id, t]) => [id, t.lead]).sort());
  const [t, setT] = useState(title);
  const [l, setL] = useState<Record<string, string>>(Object.fromEntries(LINKS.map(([k]) => [k, links[k] ?? ""])));
  const key = jira?.url ? `${jira.project_key ?? "SHOP"}-123` : undefined;
  const changedLinks = Object.fromEntries(LINKS.filter(([k]) => l[k]!.trim() !== (links[k] ?? "")).map(([k]) => [k, l[k]!.trim()]));
  const edit = {
    ...(t.trim() !== title ? { title: t.trim() } : {}),
    ...(Object.keys(changedLinks).length ? { links: changedLinks } : {}),
    ...(teamsChanged ? { teams: Object.fromEntries(Object.entries(tm).map(([id, lead]) => [id, { lead }])) } : {}),
    ...(hasUi !== ui ? { ui: hasUi } : {}),
  };
  const changed = Object.keys(edit).length > 0;
  return (
    <div class="card" id="details-form">
      <div class="form">
        <label class="fld full">
          <span>Title</span>
          <input type="text" id="df-title" value={t} onInput={(e) => setT((e.target as HTMLInputElement).value)} />
        </label>
        {LINKS.filter(([k]) => (k !== "jira" && k !== "taskme") || !!links[k] || project.tracker.type === k || (k === "jira" && project.tracker.type === "none")).map(([k, label]) => (
          <label class="fld" key={k}>
            <span>{label}</span>
            <input type="text" inputMode="url" id={`df-${k}`} value={l[k]} placeholder={k === "jira" && key ? `${key} or https://` : k === "taskme" ? "https://app.taskme.pro/list?id=…" : "https://"} onInput={(e) => setL({ ...l, [k]: (e.target as HTMLInputElement).value })} />
          </label>
        ))}
      </div>
      <fieldset class="fld" id="df-teams">
        <span>Teams and leads</span>
        {project.teams.map((team) => {
          const people = crew(team.id);
          const on = team.id in tm;
          return (
            <div class="row" key={team.id}>
              <label class="check-inline">
                <input type="checkbox" data-team={team.id} checked={on} disabled={!people.length} onChange={(e) => {
                  const next = { ...tm };
                  if ((e.target as HTMLInputElement).checked) next[team.id] = people[0]!.user;
                  else delete next[team.id];
                  setTm(next);
                }} />{" "}
                {team.name}
              </label>
              {on && (
                <select aria-label={`Lead of ${team.name}`} data-lead={team.id} value={tm[team.id]} onChange={(e) => setTm({ ...tm, [team.id]: e.currentTarget.value })}>
                  {people.map((p) => (
                    <option key={p.user} value={p.user}>
                      {p.name}
                      {p.lead ? " · team lead" : ""}
                    </option>
                  ))}
                </select>
              )}
              {!people.length && <span class="reason">No engineer in {team.name} yet: add one on the Team page.</span>}
            </div>
          );
        })}
        <label class="check-inline">
          <input type="checkbox" id="df-ui" checked={hasUi} onChange={(e) => setHasUi((e.target as HTMLInputElement).checked)} /> It has a user interface (without one, ux-flows and screens are skipped)
        </label>
      </fieldset>
      <p class="note">
        The PM names the teams and their leads, and whether there is a user interface, at the epic step. Each link opens this feature's own page: {project.tracker.type === "taskme" ? "its TaskMe list" : "its Jira issue"}, its Confluence page, its Figma file, its staging address.
        {key && (
          <>
            {" "}
            For Jira, the issue key is enough (<code>{key}</code>): the hub makes it a link on <code>{jira!.url}</code>, and a link to another Jira is refused.
          </>
        )}
      </p>
      <div class="row">
        <button type="button" class="btn pri" id="df-save" disabled={!changed || !t.trim() || busy} onClick={() => void run("details", { slug, edit }).then((ok) => ok && close())}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" class="btn" onClick={close}>
          Cancel
        </button>
        {!changed && <span class="reason">Change something first.</span>}
      </div>
      {problem}
    </div>
  );
}

/**
 * The designer's one field of feature.yaml: the feature's page in the product's Figma file, named by the hub so people
 * and the assistant find it. hub-guard lets the designer change links.figma and nothing else there.
 */
function FigmaPageForm({ slug, title, page, close }: { slug: string; title: string; page: string; close: () => void }) {
  const { run, busy, problem } = useAction();
  const { project } = useApp();
  const [v, setV] = useState(page);
  const ok = /^https:\/\/([\w-]+\.)?figma\.com\/(file|design|proto|board)\//.test(v.trim());
  const why = !v.trim() ? "Paste the page's link first." : !ok ? "That is not a Figma link: in Figma, right-click the page and copy its link." : v.trim() === page ? "This is the page saved already." : "";
  return (
    <div class="card" id="figma-form">
      <label class="fld full">
        <span>The feature's Figma page</span>
        <input type="text" inputMode="url" id="ff-figma" value={v} placeholder="https://www.figma.com/design/…?node-id=…" onInput={(e) => setV((e.target as HTMLInputElement).value)} />
      </label>
      <p class="note">
        One page per feature in {project.settings.links.figma ? <a href={project.settings.links.figma} target="_blank" rel="noopener noreferrer">the product's Figma file</a> : "the product's Figma file"}, named{" "}
        <code>
          {slug} — {title}
        </code>
        , with the sections <code>Flows</code>, <code>Screens</code> and <code>Archive</code>. Every later step gets this link: the screens, implementation and QA read its frames.
      </p>
      <div class="row">
        <button type="button" class="btn pri" id="ff-save" disabled={!!why || busy} onClick={() => void run("details", { slug, edit: { links: { figma: v.trim() } } }).then((x) => x && close())}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" class="btn" onClick={close}>
          Cancel
        </button>
        {why && <span class="reason">{why}</span>}
      </div>
      {problem}
    </div>
  );
}

/** How long the feature and each step took, from the stage events the plugin records. */
function LeadTime({ detail }: { detail: FeatureDetail }) {
  const { project } = useApp();
  const { leadTime, times } = detail.state;
  const waited =
    detail.state.waited.length > 0 && detail.state.contractTeam ? (
      <p id="waited">
        <span class="k">Waited for {teamName(project, detail.state.contractTeam)}</span>{" "}
        {detail.state.waited.map((w) => `${teamName(project, w.team)} ${w.days} day${w.days === 1 ? "" : "s"}${w.waiting ? ", still waiting" : ""}`).join(" · ")}
      </p>
    ) : null;
  if (!leadTime)
    return (
      <div id="leadtime">
        <p class="muted">No stage events yet: the time per step appears once someone runs a stage with the hub's plugin.</p>
        {waited}
      </div>
    );
  const longest = Math.max(...times.map((t) => t.hours), 1 / 60);
  return (
    <div id="leadtime">
      <p>
        <span class="k">Lead time</span> <b>{leadTime.days} days</b> {leadTime.finished ? `from ${day(leadTime.started)} to the release` : `since ${day(leadTime.started)}`}
      </p>
      <div class="times">
        {times.map((t) => (
          <div class="time" key={t.step} data-step-time={t.step}>
            <code>{t.step}</code>
            <i style={{ width: `${Math.max(1, Math.round((t.hours / longest) * 100))}%` }} />
            <span class="v">
              {duration(t.hours)}
              {t.finished ? "" : " so far"}
            </span>
          </div>
        ))}
      </div>
      {waited}
    </div>
  );
}

const day = (iso: string) => iso.slice(0, 10);
/** Hours under two days, days above. */
const duration = (hours: number) => (hours < 1 ? `${Math.max(1, Math.round(hours * 60))} min` : hours < 48 ? `${Math.round(hours * 10) / 10} h` : `${Math.round((hours / 24) * 10) / 10} days`);

// --- Tasks

export interface TaskNode {
  team: string;
  id: string;
  key: string;
  title: string;
  layer: string;
  acs: string[];
  status: string;
  deps: string[];
  d: number;
  row: number;
  /** The tracker's Owner column. */
  owner?: string;
}

export const TASK_LABEL: Record<string, [string, string]> = {
  done: ["ok", "done"],
  in_progress: ["info", "in progress"],
  review: ["info", "in review"],
  blocked: ["bad", "blocked"],
  todo: ["mute", "to do"],
};

/** Every task of every team of a feature, joined from tasks.json and the tracker, with team-qualified dependencies. */
export function collectTasks(st: FeatureDetail["state"]): TaskNode[] {
  const all: TaskNode[] = [];
  for (const t of st.teams) {
    const snap = t.snapshot;
    if (!snap) continue;
    const rows = new Map((snap.tracker ?? []).map((r) => [r.id, r]));
    const ids = snap.tasks?.map((x) => x.id) ?? [...rows.keys()];
    for (const id of ids) {
      const task = snap.tasks?.find((x) => x.id === id);
      const row = rows.get(id);
      const deps = [...new Set([...(task?.deps ?? []), ...(row?.blocked_by ?? [])])].map((x) => (x.includes(":") ? x : `${t.id}:${x}`));
      all.push({ team: t.id, id, key: `${t.id}:${id}`, title: task?.title ?? row?.title ?? id, layer: task?.layer ?? "", acs: task?.acs ?? [], status: row?.status ?? "todo", deps, d: 0, row: 0, ...(row?.owner ? { owner: row.owner } : {}) });
    }
  }
  return all;
}

/** The tasks of other teams a task waits for and that are not done. */
export function waitsOf(x: TaskNode, all: TaskNode[]): string[] {
  return x.deps.filter((k) => k.split(":")[0] !== x.team && all.find((y) => y.key === k)?.status !== "done");
}

function Tasks({ detail, params }: { detail: FeatureDetail; params: URLSearchParams }) {
  const { project, go } = useApp();
  const st = detail.state;
  const teamName = (id: string) => project.teams.find((t) => t.id === id)?.name ?? id;
  const all = collectTasks(st);
  if (!all.length)
    return (
      <div class="lockbox">
        {st.current === "released" ? "This feature is released. No task lists were published for it." : "No tasks yet. Tasks appear after step 9, when each team runs the tasks stage in its own repository."}
        <SourceNote detail={detail} />
      </div>
    );
  const pick = params.get("team");
  const teamIds = st.teams.filter((t) => t.snapshot).map((t) => t.id);
  const shown = all.filter((x) => !pick || x.team === pick);
  const by = new Map(all.map((x) => [x.key, x]));
  const seen = new Set<string>();
  const depth = (x: TaskNode): number => {
    if (seen.has(x.key)) return x.d;
    seen.add(x.key);
    x.d = x.deps.length ? Math.max(...x.deps.map((k) => (by.has(k) ? depth(by.get(k)!) + 1 : 0))) : 0;
    return x.d;
  };
  all.forEach(depth);
  const teams = pick ? [pick] : teamIds;
  const cols = Math.max(...shown.map((x) => x.d)) + 1;
  const cw = 196, nw = 170, nh = 44, left = 78;
  const laneH: Record<string, number> = {}, laneY: Record<string, number> = {};
  let y = 8;
  for (const t of teams) {
    const per: Record<number, number> = {};
    for (const x of shown.filter((z) => z.team === t)) {
      per[x.d] = (per[x.d] ?? 0) + 1;
      x.row = per[x.d]! - 1;
    }
    laneH[t] = Math.max(1, ...Object.values(per)) * (nh + 10) + 14;
    laneY[t] = y;
    y += laneH[t]! + 6;
  }
  const W = left + cols * cw + 8, H = y + 4;
  const pos = (x: TaskNode) => ({ x: left + x.d * cw, y: laneY[x.team]! + 10 + x.row * (nh + 10) });
  const waitsOn = (x: TaskNode) => x.deps.filter((k) => k.split(":")[0] !== x.team && by.get(k)?.status !== "done");
  const label = (x: TaskNode) => (x.status !== "done" && waitsOn(x).length ? `waiting for ${waitsOn(x).map((k) => k.split(":")[0]).join(", ")}` : TASK_LABEL[x.status]?.[1] ?? x.status);
  const unknown = st.waits.filter((w) => !w.known);
  const waiting = shown.filter((x) => x.status !== "done" && waitsOn(x).length).length;
  return (
    <>
      <div class="row sp">
        <div class="fpick">
          {["", ...teamIds].map((t) => (
            <button type="button" key={t || "all"} class="chipbtn" data-team={t || "all"} aria-pressed={(pick ?? "") === t} onClick={() => go(`/features/${st.slug}/tasks`, { team: t || undefined })}>
              {t ? teamName(t) : "All teams"}
            </button>
          ))}
        </div>
        <div class="legend">
          <span>
            <svg width="26" height="8" aria-hidden="true">
              <path d="M0 4H26" stroke="var(--wire)" stroke-width="1.3" />
            </svg>
            depends on
          </span>
          <span>
            <svg width="26" height="8" aria-hidden="true">
              <path d="M0 4H26" stroke="var(--bad)" stroke-width="1.6" stroke-dasharray="5 3" />
            </svg>
            waits for another team
          </span>
        </div>
      </div>
      {waiting > 0 && <p class="note bad">{waiting} tasks wait for another team. The order between teams comes from these references; the PM confirms it at the sprint step.</p>}
      {unknown.map((w) => (
        <p class="note warn" key={`${w.team}${w.task}`}>
          {teamName(w.team)} {w.task} waits for <code>{w.on}</code>, which is not a known task. Check the Blocked by column of that team's tracker.
        </p>
      ))}
      <div class="scroll" style={{ padding: "8px" }}>
        <svg class="dag" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`Task dependency graph of ${st.slug}`}>
          <defs>
            <marker id="ta" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M0 1L7.5 4L0 7Z" fill="var(--wire)" />
            </marker>
            <marker id="tb" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
              <path d="M0 1L7.5 4L0 7Z" fill="var(--bad)" />
            </marker>
          </defs>
          {teams.map((t) => (
            <g key={t}>
              <rect class="laneband" x="0" y={laneY[t]} width={W} height={laneH[t]} rx="8" />
              <text class="lanelab" x="10" y={laneY[t]! + 18}>
                {teamName(t).toUpperCase()}
              </text>
            </g>
          ))}
          {shown.flatMap((x) =>
            x.deps.map((k) => {
              const dx = by.get(k);
              if (!dx || !teams.includes(dx.team)) return null;
              const a = pos(dx), b = pos(x), cross = dx.team !== x.team;
              const x1 = a.x + nw, y1 = a.y + nh / 2, x2 = b.x - 2, y2 = b.y + nh / 2, mx = (x1 + x2) / 2;
              return <path key={`${k}>${x.key}`} class={`edge${cross ? " x" : ""}`} d={`M${x1} ${y1}C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`} marker-end={`url(#${cross ? "tb" : "ta"})`} />;
            }),
          )}
          {shown.map((x) => {
            const b = pos(x);
            const t = x.title.length > 25 ? `${x.title.slice(0, 24)}…` : x.title;
            return (
              <g key={x.key} class={`tnode s-${x.status}`}>
                <title>{`${x.id} · ${x.title} · ${label(x)}`}</title>
                <rect x={b.x} y={b.y} width={nw} height={nh} rx="8" />
                <text class="id" x={b.x + 10} y={b.y + 17}>
                  {x.id}
                </text>
                <text class="st" x={b.x + nw - 10} y={b.y + 17} text-anchor="end">
                  {label(x).length > 18 ? TASK_LABEL[x.status]?.[1] : label(x)}
                </text>
                <text x={b.x + 10} y={b.y + 34}>
                  {t}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>Team</th>
              <th>Task</th>
              <th>Layer</th>
              <th>Criteria</th>
              <th>Depends on</th>
              <th>Status</th>
              <th>Owner</th>
              <th>Lead's check</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((x) => (
              <tr key={x.key}>
                <td class="nw">
                  <span class="rl">{project.teams.find((t) => t.id === x.team)?.repo.split("/").pop() ?? x.team}</span>
                </td>
                <td class="wide">
                  <code>{x.id}</code> {x.title}
                </td>
                <td class="nw">{x.layer || "—"}</td>
                <td class="nw">{x.acs.join(", ") || "—"}</td>
                <td class="nw">{x.deps.map((k) => (k.startsWith(`${x.team}:`) ? k.split(":")[1] : k)).join(", ") || "—"}</td>
                <td class="nw">
                  <Pill kind={x.status !== "done" && waitsOn(x).length ? "bad" : (TASK_LABEL[x.status]?.[0] ?? "mute")}>{label(x)}</Pill>
                </td>
                <td class="nw" data-owner={`${x.team}:${x.id}`}>
                  <OwnerPick detail={detail} team={x.team} task={x.id} done={x.status === "done"} />
                </td>
                <td data-check={`${x.team}:${x.id}`}>
                  <TaskCheck slug={st.slug} d={st.delegated.find((d) => d.team === x.team && d.task === x.id)} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SourceNote detail={detail} />
    </>
  );
}

/**
 * For whoever reworks a returned step: when nothing has to change, they answer the return with why, and the gate asks
 * its signers again. A rework itself needs no answer: once published, it asks them again by itself.
 */
export function ReplyBox({ detail, id }: { detail: FeatureDetail; id: string }) {
  const { me, project } = useApp();
  const [open, setOpen] = useState(false);
  const [why, setWhy] = useState("");
  const { run, busy, problem } = useAction();
  const st = detail.state.steps.find((x) => x.id === id);
  const pending = usePending(detail.state.slug, "signoff").filter((x) => x.meta?.["step"] === id && x.meta?.["decision"] === "reply");
  if (st?.status !== "returned" || !(st.waitingOn ?? []).includes(me.user)) return null;
  const signers = st.signers?.length ? names(project, st.signers) : "the signers";
  return (
    <div class="card" id="reply-box">
      <span class="k">Nothing to change?</span>
      <p class="muted">
        {st.by ? personName(project, st.by) : "The signer"} sent it back: "{st.reason}". If you rework it, it goes back to {signers} once it is published. If nothing has to change, answer the return and say why: {signers} read it and sign it or return it again.
      </p>
      {pending.length ? (
        <PendingList saves={pending} />
      ) : (
        <>
          <button type="button" class="btn" id="reply-open" aria-expanded={open} onClick={() => setOpen(!open)}>
            No change needed…
          </button>
          {open && (
            <div class="returnform">
              <label class="k" for="reply-why">
                Why nothing has to change
              </label>
              <textarea id="reply-why" value={why} onInput={(e) => setWhy((e.target as HTMLTextAreaElement).value)} placeholder="For example: AC-03's limit is in §4.2 of sad.md, as the spec asks" />
              <div class="row">
                <button type="button" class="btn pri" id="reply-send" disabled={!why.trim() || busy} onClick={() => void run("signoff", { slug: detail.state.slug, step: id, decision: "reply", reason: why }).then((ok) => ok && setOpen(false))}>
                  Send the answer
                </button>
                {!why.trim() && <span class="reason">Write why first: {signers} read it.</span>}
              </div>
            </div>
          )}
        </>
      )}
      {problem}
    </div>
  );
}

/**
 * Who runs a step of Engineering, for each team that runs it: the lead, or the developer the lead gave it to. The
 * lead of the team picks; the gate stays with the leads.
 */
function StepRunners({ detail, step, done }: { detail: FeatureDetail; step: FlowStep; done: boolean }) {
  const { me, project } = useApp();
  const { run, busy, problem } = useAction();
  const slug = detail.state.slug;
  const pending = usePending(slug, "assign").filter((x) => x.meta?.["step"] === step.id);
  const teams = step.in === "contract" && detail.state.contractTeam ? [detail.state.contractTeam] : detail.state.teams.map((t) => t.id);
  const leadOf = (team: string) => detail.feature?.teams?.[team]?.lead ?? project.people.find((p) => p.team === team && p.lead && p.roles.includes("dev"))?.user;
  return (
    <span class="runners">
      {teams.map((team) => {
        const lead = leadOf(team);
        const owner = detail.state.stepOwners.find((o) => o.step === step.id && o.team === team)?.owner;
        const label = teams.length > 1 ? `${teamName(project, team)}: ` : "";
        if (me.user !== lead || done)
          return (
            <span key={team} data-runner={team}>
              {label}
              {owner ? personName(project, owner) : lead ? `${personName(project, lead)} (lead)` : "—"}
            </span>
          );
        const devs = project.people.filter((p) => p.roles.includes("dev") && p.team === team && p.user !== lead);
        return (
          <span key={team} data-runner={team} class="ownerpick">
            {label}
            <select aria-label={`Who runs ${step.id} for ${teamName(project, team)}`} data-assign-step={`${step.id}:${team}`} value={owner ?? ""} disabled={busy || pending.length > 0 || !devs.length} onChange={(e) => void run("assign", { slug, team, step: step.id, owner: e.currentTarget.value || null })}>
              <option value="">{personName(project, lead!)} (you)</option>
              {devs.map((p) => (
                <option key={p.user} value={p.user}>
                  {p.name}
                </option>
              ))}
            </select>
            {!devs.length && <span class="reason">No other developer in {teamName(project, team)} to give it to</span>}
          </span>
        );
      })}
      <PendingList saves={pending} />
      {problem}
      <span class="muted small">The sign-off stays with the leads.</span>
    </span>
  );
}

/**
 * Who has a task: the lead of its team picks a developer of the team, or keeps it; everyone else reads the name.
 * The choice is saved in assignments.yaml through a merge request and counts over the tracker's Owner column.
 */
function OwnerPick({ detail, team, task, done }: { detail: FeatureDetail; team: string; task: string; done: boolean }) {
  const { me, project } = useApp();
  const { run, busy, problem } = useAction();
  const slug = detail.state.slug;
  const pending = usePending(slug, "assign").filter((s) => s.meta?.["team"] === team && s.meta?.["task"] === task);
  const o = detail.state.owners.find((x) => x.team === team && x.task === task);
  const lead = detail.feature?.teams?.[team]?.lead ?? project.people.find((p) => p.team === team && p.lead && p.roles.includes("dev"))?.user;
  const owner = o?.owner && o.owner !== lead ? o.owner : undefined;
  const accepted = detail.state.delegated.some((d) => d.team === team && d.task === task && d.check === "accepted");
  const hint = o?.tracker ? <span class="muted small"> tracker: {o.tracker}</span> : null;
  if (me.user !== lead || accepted || (done && !owner))
    return (
      <span>
        {owner ? personName(project, owner) : lead ? `${personName(project, lead)} (lead)` : "—"}
        {hint}
      </span>
    );
  const devs = project.people.filter((p) => p.roles.includes("dev") && p.team === team && p.user !== lead);
  return (
    <span class="ownerpick">
      <select aria-label={`Who does ${team} ${task}`} data-assign={`${team}:${task}`} value={owner ?? ""} disabled={busy || pending.length > 0} onChange={(e) => void run("assign", { slug, team, task, owner: e.currentTarget.value || null })}>
        <option value="">{personName(project, lead!)} (you)</option>
        {devs.map((p) => (
          <option key={p.user} value={p.user}>
            {p.name}
          </option>
        ))}
      </select>
      {hint}
      <PendingList saves={pending} />
      {problem}
    </span>
  );
}

const CHECK: Record<DelegatedTask["check"], string> = { working: "mute", awaits: "warn", returned: "bad", accepted: "ok" };

/**
 * The lead's check of a task a developer of the team did: accept it, or return it with the reason; the developer
 * asks for the check again once a returned task is fixed. A task the lead keeps needs no check.
 */
export function TaskCheck({ slug, d }: { slug: string; d: DelegatedTask | undefined }) {
  const { me, project } = useApp();
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");
  const { run, busy, problem } = useAction();
  const pending = usePending(slug, "task-check").filter((s) => d && s.meta?.["team"] === d.team && s.meta?.["task"] === d.task);
  if (!d) return <span class="muted">—</span>;
  const lead = d.lead ? personName(project, d.lead) : "the lead";
  const text = { working: `with ${personName(project, d.owner)}`, awaits: `waits for ${lead}`, returned: "returned", accepted: "accepted" }[d.check];
  const send = (decision: "accept" | "return" | "ready") => void run("task-check", { slug, team: d.team, task: d.task, decision, ...(decision === "return" ? { reason } : {}) }).then((ok) => ok && setReturning(false));
  return (
    <div class="taskcheck">
      <Pill kind={CHECK[d.check]}>{text}</Pill>
      {d.check === "returned" && d.reason && <span class="muted"> {d.reason}</span>}
      {pending.length > 0 ? (
        <PendingList saves={pending} />
      ) : me.user === d.lead && d.check === "awaits" ? (
        <div class="row">
          <button type="button" class="btn sm pri" data-accept={`${d.team}:${d.task}`} disabled={busy} onClick={() => send("accept")}>
            Accept
          </button>
          <button type="button" class="btn sm" data-return={`${d.team}:${d.task}`} disabled={busy} aria-expanded={returning} onClick={() => setReturning(!returning)}>
            Return…
          </button>
        </div>
      ) : me.user === d.owner && d.check === "returned" ? (
        <div class="row">
          <button type="button" class="btn sm pri" data-ready={`${d.team}:${d.task}`} disabled={busy} onClick={() => send("ready")}>
            Fixed: check again
          </button>
        </div>
      ) : null}
      {returning && (
        <div class="returnform">
          <label class="k" for={`why-${d.team}-${d.task}`}>
            What has to change
          </label>
          <textarea id={`why-${d.team}-${d.task}`} value={reason} onInput={(e) => setReason((e.target as HTMLTextAreaElement).value)} placeholder="For example: T1 needs a test for an empty export" />
          <div class="row">
            <button type="button" class="btn sm" data-send-return={`${d.team}:${d.task}`} disabled={!reason.trim() || busy} onClick={() => send("return")}>
              Send back to {personName(project, d.owner)}
            </button>
            {!reason.trim() && <span class="reason">Write the reason first: {personName(project, d.owner)} reads it.</span>}
          </div>
        </div>
      )}
      {problem}
    </div>
  );
}

function SourceNote({ detail }: { detail: FeatureDetail }) {
  const { project } = useApp();
  const from = { "hub-state": "From hub-state", "local-clone": "From your local copy", none: "No data yet" } as const;
  const groups = (["hub-state", "local-clone", "none"] as const).map((s) => [s, detail.state.teams.filter((t) => t.source === s).map((t) => project.teams.find((x) => x.id === t.id)?.name ?? t.id)] as const).filter(([, n]) => n.length);
  return (
    <p class="muted srcnote" title="Each team's tasks.json and tasks/tracker.md. hub-report publishes them to hub-state; a local copy of the team repository is the fallback.">
      {groups.map(([s, n]) => `${from[s]}: ${n.join(", ")}.`).join(" ")}
    </p>
  );
}

