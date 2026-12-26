// The QA screen of a feature: the verdict per criterion and platform, the bugs, the test runs and the final decision.
// QA records verdicts, files and edits bugs and decides; the team that owns a bug changes its status.

import { useState } from "preact/hooks";
import type { FeatureDetail, VerdictRecord } from "./api.ts";
import { SignoffBox, PendingList, useAction, usePending } from "./saves.tsx";
import { passWhyOf } from "./feature.tsx";
import { Cases } from "./cases.tsx";
import { WhereToTest } from "./servers.tsx";
import { RunHere, TestReport } from "./testreport.tsx";
import { RunResult } from "./task.tsx";
import { Info, Pill, StatusPill, teamName, useApp } from "./ui.tsx";

const SEVERITY: Record<string, string> = { critical: "bad", high: "bad", medium: "warn", low: "mute" };
const BUG_STATUS: Record<string, string> = { open: "bad", fixing: "warn", retest: "info", closed: "ok", rejected: "mute" };
const STATUSES = ["open", "fixing", "retest", "closed", "rejected"];
const VERDICT: Record<string, [string, string]> = { pass: ["ok", "pass"], fail: ["bad", "fail"], na: ["mute", "n/a"] };

function Cell({ v, again }: { v: VerdictRecord | null; again?: string[] }) {
  if (!v) return <span class="muted">—</span>;
  if (again)
    return (
      <span data-again title={`Passed on ${v.at.slice(0, 10)}, before ${again.join(", ")} was found`}>
        <Pill kind="warn">check again</Pill> {again.join(", ")}
      </span>
    );
  const [kind, label] = VERDICT[v.verdict]!;
  return (
    <span title={`${v.user}, ${v.at.slice(0, 10)}`}>
      <Pill kind={kind}>{label}</Pill> {v.bugs?.join(", ")}
    </span>
  );
}

function stepOf(detail: FeatureDetail, id: string) {
  return detail.state.steps.find((s) => s.id === id);
}

export function QA({ detail }: { detail: FeatureDetail }) {
  const { me, project } = useApp();
  const slug = detail.state.slug;
  const qa = me.roles.includes("qa");
  const { matrix, decisions } = detail.qa;
  const steps = ["verify", "autotests", "qa-final"].map((id) => ({ id, st: stepOf(detail, id) }));
  const owner = (id: string) => detail.awaiting.includes(id) && (stepOf(detail, id)?.signers ?? stepOf(detail, id)?.waitingOn ?? []).includes(me.user);
  // The teams, and the QA groups that keep tests of these teams in their own repository.
  const groups = (project.qaGroups ?? []).filter((g) => g.repo && g.checks.some((c) => detail.state.teams.some((t) => t.id === c)));
  const nameOf = (id: string) => groups.find((g) => g.id === id)?.name.replace(/^/, "QA ") ?? teamName(project, id);
  const latestCi = [...detail.state.teams.map((t) => t.id), ...groups.map((g) => g.id)].map((id) => ({ team: id, run: [...detail.state.testRuns].filter((r) => r.team === id && r.source === "ci").sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1) }));

  // The newest run of each team and source shows; the earlier ones fold away.
  const runs = [...detail.state.testRuns].sort((a, b) => (a.at < b.at ? 1 : -1));
  const seen = new Set<string>();
  const latestRuns = runs.filter((r) => !seen.has(`${r.team}|${r.source}`) && seen.add(`${r.team}|${r.source}`));
  const earlierRuns = runs.filter((r) => !latestRuns.includes(r));
  const runRow = (r: (typeof runs)[number], k: number) => (
    <tr key={k} data-run={r.source}>
      <td class="nw">{r.source === "ci" ? (r.url ? <a href={r.url} target="_blank" rel="noopener noreferrer">CI ↗</a> : "CI") : `local${r.user ? ` · ${r.user}` : ""}`}</td>
      <td class="nw">{nameOf(r.team)}</td>
      <td class="nw">
        <RunResult run={r} />
      </td>
      <td class="nw">
        <code>{r.ref ?? ""}</code>
      </td>
      <td class="nw muted">{r.at.replace("T", " ").slice(0, 16)}</td>
    </tr>
  );

  return (
    <div class="stack" id="qa">
      <div class="row">
        {steps.map(({ id, st }) => (
          <span class="row" key={id}>
            <code>{id}</code> {st && <StatusPill status={st.status} />}
          </span>
        ))}
        <span class="muted">cycle {detail.state.cycle}</span>
      </div>

      <WhereToTest detail={detail} />

      <section>
        <h2>Criteria by platform</h2>
        <Criteria detail={detail} qa={qa} />
        <p class="muted">{matrix.complete ? "Every criterion passes or does not apply on every platform: QA can sign off verify." : `Still open: ${matrix.open.length} of ${matrix.criteria.length * matrix.platforms.length} cells.`} <Info label="How verdicts count"><span>The newest verdict of a cell counts; earlier ones stay in <code>hub/verification.yaml</code>.</span><span>A pass older than a bug on the same criterion is checked again.</span></Info></p>
        {!qa && <p class="reason">QA records the verdicts, with /hub:verify in the assistant or here.</p>}
        {owner("verify") && <SignoffBox slug={slug} step="verify" detail={detail} passWhy={passWhyOf("verify", detail)} />}
      </section>

      <Cases detail={detail} />

      <Bugs detail={detail} />

      <section>
        <div class="row sp">
          <h2>
            Test report <Info label="Which runs count">The autotests step counts only the latest CI run of each repository. A run on somebody's machine is shown as local.</Info>
          </h2>
          <RunHere detail={detail} />
        </div>
        <div class="row">
          {latestCi.map(({ team, run }) => (
            <span class="row" key={team}>
              {nameOf(team)} {run ? <RunResult run={run} /> : <Pill kind="mute">no CI run</Pill>}
            </span>
          ))}
        </div>
        <TestReport runs={latestRuns} nameOf={nameOf} />
        <div class="scroll">
          <table id="runs">
            <thead>
              <tr>
                <th>Source</th>
                <th>Team</th>
                <th>Result</th>
                <th>Commit</th>
                <th>When</th>
              </tr>
            </thead>
            <tbody>{latestRuns.map(runRow)}</tbody>
          </table>
        </div>
        {earlierRuns.length > 0 && (
          <details class="more" id="earlier-runs">
            <summary>
              Earlier runs ({earlierRuns.length})
            </summary>
            <div class="scroll">
              <table>
                <tbody>{earlierRuns.map(runRow)}</tbody>
              </table>
            </div>
          </details>
        )}
      </section>

      <section>
        <h2>Final check</h2>
        {decisions.filter((d) => d.step === "qa-final").length ? (
          <ul class="history">
            {decisions
              .filter((d) => d.step === "qa-final")
              .map((d, i) => (
                <li key={i}>
                  <Pill kind={d.decision === "pass" ? "ok" : "bad"}>{d.decision === "pass" ? "passed" : `returned, cycle ${d.cycle ?? ""}`}</Pill> {d.user}, {d.at.slice(0, 10)}
                  {d.reason ? ` · ${d.reason}` : ""}
                  {d.bugs?.length ? ` · ${d.bugs.join(", ")}` : ""}
                </li>
              ))}
          </ul>
        ) : (
          <p class="muted">No decision yet.</p>
        )}
        {detail.state.warnings
          .filter((w) => w.startsWith("The CI result of"))
          .map((w) => (
            <p class="note warn" key={w} data-ci-stale>
              {w}
            </p>
          ))}
        {owner("qa-final") ? <Decision detail={detail} /> : <p class="reason">{qa ? "The final check opens when autotests are green." : "QA records the final decision."}</p>}
      </section>
    </div>
  );
}

type Draft = Record<string, { verdict: Mark; bug?: string }>;
type Mark = "pass" | "fail" | "na";
type Matrix = FeatureDetail["qa"]["matrix"];
type Bug = FeatureDetail["state"]["bugs"][number];

/** What the marks of a draft say, and why they cannot be saved yet. A failed criterion always names its bug. */
export function verdictsOf(matrix: Matrix, draft: Draft): { verdicts: { ac: string; platform: string; verdict: Mark; bugs?: string[] }[]; reason: string } {
  const verdicts = matrix.criteria.flatMap((c) =>
    matrix.platforms.flatMap((platform) => {
      const d = draft[`${c.id}|${platform}`];
      return d ? [{ ac: c.id, platform, verdict: d.verdict, ...(d.verdict === "fail" && d.bug ? { bugs: [d.bug] } : {}) }] : [];
    }),
  );
  const noBug = [...new Set(verdicts.filter((v) => v.verdict === "fail" && !v.bugs).map((v) => v.ac))];
  return { verdicts, reason: noBug.length ? `Choose the bug of ${noBug.join(", ")}. If it is not filed yet, file it below first.` : "" };
}

/** The criteria with a verdict per platform. QA marks as many cells as they checked and saves them together, in one merge request. */
function Criteria({ detail, qa }: { detail: FeatureDetail; qa: boolean }) {
  const slug = detail.state.slug;
  const { matrix } = detail.qa;
  const openBugs = detail.state.bugs.filter((b) => b.status !== "closed" && b.status !== "rejected");
  const [draft, setDraft] = useState<Draft>({});
  const [full, setFull] = useState<string[]>([]);
  const { run, busy, problem } = useAction();
  const pending = usePending(slug, "verdicts");
  const waiting = pending.some((p) => p.state === "pending");
  const { verdicts, reason } = verdictsOf(matrix, draft);
  const mark = (ac: string, key: string, verdict: Mark) => {
    const { [key]: was, ...rest } = draft;
    const own = openBugs.filter((b: Bug) => b.ac === ac);
    setDraft(was?.verdict === verdict ? rest : { ...rest, [key]: { verdict, ...(verdict === "fail" && own.length === 1 ? { bug: own[0]!.id } : {}) } });
  };
  const save = async () => {
    if (await run("verdicts", { slug, verdicts })) setDraft({});
  };
  return (
    <>
      <div class="scroll">
        <table id="matrix">
          <thead>
            <tr>
              <th>Criterion</th>
              {matrix.platforms.map((p) => (
                <th key={p}>{p}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.criteria.map((c) => (
              <tr key={c.id} data-ac={c.id}>
                <td class="wide">
                  <button type="button" class={`crit${full.includes(c.id) ? " full" : ""}`} aria-expanded={full.includes(c.id)} title={full.includes(c.id) ? "Show less" : "Show the whole criterion"} onClick={() => setFull(full.includes(c.id) ? full.filter((x) => x !== c.id) : [...full, c.id])}>
                    <code>{c.id}</code> {c.kind && <span class="kind">{c.kind}</span>} {c.text}
                  </button>
                </td>
                {matrix.platforms.map((p) => {
                  const key = `${c.id}|${p}`;
                  const d = draft[key];
                  return (
                    <td class="nw" key={p} data-cell={key}>
                      <div class="row">
                        {(!qa || c.cells[p]) && <Cell v={c.cells[p] ?? null} again={matrix.recheck[key]} />}
                        {qa && (
                          <span class="fpick" role="group" aria-label={`Verdict of ${c.id} on ${p}`}>
                            {(["pass", "fail", "na"] as const).map((v) => (
                              <button type="button" key={v} class="chipbtn" data-verdict={v} aria-pressed={d?.verdict === v} disabled={busy || waiting} onClick={() => mark(c.id, key, v)}>
                                {VERDICT[v]![1]}
                              </button>
                            ))}
                          </span>
                        )}
                        {d?.verdict === "fail" && openBugs.length > 0 && (
                          <select data-verdict-bug value={d.bug ?? ""} onChange={(e) => setDraft({ ...draft, [key]: { verdict: "fail", bug: e.currentTarget.value || undefined } })} aria-label={`Bug of ${c.id} on ${p}`}>
                            <option value="">choose its bug</option>
                            {openBugs.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.id} {b.title.length > 40 ? `${b.title.slice(0, 40)}…` : b.title}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!matrix.criteria.length && <p class="muted">The spec has no acceptance criteria yet.</p>}
      {qa && matrix.criteria.length > 0 && (
        <div class="card verdict-bar" id="verdict-bar">
          <div class="row">
            <button type="button" class="btn pri" id="vf-save" disabled={!verdicts.length || !!reason || busy || waiting} onClick={() => void save()}>
              {verdicts.length ? `Save ${verdicts.length} ${verdicts.length === 1 ? "verdict" : "verdicts"}` : "Save verdicts"}
            </button>
            {verdicts.length > 0 && (
              <button type="button" class="btn" disabled={busy} onClick={() => setDraft({})}>
                Clear
              </button>
            )}
            <span class="reason">{waiting ? "Waiting for your last verdicts to merge" : reason || (verdicts.length ? "Saved together, in one merge request." : "Mark what you checked, then save once.")}</span>
          </div>
          {problem}
          <PendingList saves={pending} />
        </div>
      )}
    </>
  );
}

/** A bug's title; its steps, expected and actual unfold under it. */
export function BugTitle({ b, open }: { b: Pick<Bug, "title" | "body">; open?: boolean }) {
  return b.body ? (
    <details class="bugsteps" open={open}>
      <summary>{b.title}</summary>
      <p>{b.body}</p>
    </details>
  ) : (
    <>{b.title}</>
  );
}

function Bugs({ detail }: { detail: FeatureDetail }) {
  const { me, project } = useApp();
  const slug = detail.state.slug;
  const qa = me.roles.includes("qa");
  const [adding, setAdding] = useState(false);
  const { run, busy, problem } = useAction();
  const pending = usePending(slug, "bug");
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null);
  const mayStatus = (team: string) => qa || (me.roles.includes("dev") && me.team === team);
  return (
    <section>
      <div class="row sp">
        <h2>Bugs</h2>
        {!adding && (
          <span class="row">
            <button type="button" class="btn" id="add-bug" disabled={!qa} onClick={() => setAdding(true)}>
              File a bug
            </button>
            {!qa && <span class="reason">QA files bugs.</span>}
          </span>
        )}
      </div>
      {adding && <BugForm detail={detail} close={() => setAdding(false)} />}
      {detail.state.bugs.length ? (
        <div class="scroll">
          <table id="bugs">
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
              {detail.state.bugs.map((b) => (
                <tr key={b.id} data-bug={b.id}>
                  <td class="nw">
                    <code>{b.id}</code>
                  </td>
                  <td class="wide">
                    <BugTitle b={b} />
                    {b.status === "rejected" && b.reason && <p class="muted">Rejected: {b.reason}</p>}
                  </td>
                  <td class="nw">{b.ac ?? "—"}</td>
                  <td class="nw">{teamName(project, b.team)}</td>
                  <td class="nw">
                    <Pill kind={SEVERITY[b.severity] ?? "mute"}>{b.severity}</Pill>
                  </td>
                  <td class="nw">
                    {mayStatus(b.team) ? (
                      <select aria-label={`Status of ${b.id}`} data-bug-status={b.id} value={b.status} disabled={busy} onChange={(e) => (e.currentTarget.value === "rejected" ? setRejecting({ id: b.id, reason: "" }) : void run("bug-edit", { slug, id: b.id, edit: { status: e.currentTarget.value } }))}>
                        {STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <Pill kind={BUG_STATUS[b.status] ?? "mute"}>{b.status}</Pill>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p class="muted">No bugs.</p>
      )}
      {rejecting && (
        <div class="card" id="bug-reject">
          <label class="field">
            <span class="k">Why is {rejecting.id} not a bug?</span>
            <textarea id="bug-reject-reason" value={rejecting.reason} placeholder="Name the line of the spec, the design or the contract it does not agree with" onInput={(e) => setRejecting({ ...rejecting, reason: e.currentTarget.value })} />
          </label>
          <div class="row">
            <button type="button" class="btn pri" id="bug-reject-save" disabled={!rejecting.reason.trim() || busy} onClick={() => void run("bug-edit", { slug, id: rejecting.id, edit: { status: "rejected", reason: rejecting.reason } }).then((ok) => ok && setRejecting(null))}>
              Reject {rejecting.id}
            </button>
            <button type="button" class="btn" onClick={() => setRejecting(null)}>
              Cancel
            </button>
            {!rejecting.reason.trim() && <span class="reason">QA reads the reason and can open the bug again.</span>}
          </div>
        </div>
      )}
      {problem}
      <PendingList saves={pending} />
      <p class="muted">QA changes a bug; its team changes only the status.</p>
    </section>
  );
}

function BugForm({ detail, close }: { detail: FeatureDetail; close: () => void }) {
  const { project } = useApp();
  const slug = detail.state.slug;
  const { matrix } = detail.qa;
  const teams = detail.state.teams.map((t) => t.id);
  const [f, setF] = useState({ title: "", ac: matrix.criteria[0]?.id ?? "", team: teams[0] ?? project.teams[0]?.id ?? "", severity: "high", platforms: [] as string[], body: "" });
  const { run, busy, problem } = useAction();
  const missing = !f.title.trim() ? "Give the bug a title" : !f.team ? "Choose the team that owns it" : "";
  const save = async () => {
    if (await run("bug", { slug, bug: { title: f.title, team: f.team, severity: f.severity, ...(f.ac ? { ac: f.ac } : {}), ...(f.platforms.length ? { platforms: f.platforms } : {}), ...(f.body.trim() ? { body: f.body } : {}) } })) close();
  };
  return (
    <div class="card" id="bug-form">
      <div class="form">
        <label class="fld full">
          <span>Title</span>
          <input type="text" id="bf-title" value={f.title} onInput={(e) => setF({ ...f, title: e.currentTarget.value })} />
        </label>
        <label class="fld">
          <span>Criterion</span>
          <select id="bf-ac" value={f.ac} onChange={(e) => setF({ ...f, ac: e.currentTarget.value })}>
            <option value="">none</option>
            {matrix.criteria.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id}
              </option>
            ))}
          </select>
        </label>
        <label class="fld">
          <span>Team that owns it</span>
          <select id="bf-team" value={f.team} onChange={(e) => setF({ ...f, team: e.currentTarget.value })}>
            {project.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label class="fld">
          <span>Severity</span>
          <select id="bf-severity" value={f.severity} onChange={(e) => setF({ ...f, severity: e.currentTarget.value })}>
            {["critical", "high", "medium", "low"].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <fieldset class="fld">
          <span>Platforms</span>
          <div class="fpick">
            {matrix.platforms.map((p) => (
              <button type="button" key={p} class="chipbtn" aria-pressed={f.platforms.includes(p)} onClick={() => setF({ ...f, platforms: f.platforms.includes(p) ? f.platforms.filter((x) => x !== p) : [...f.platforms, p] })}>
                {p}
              </button>
            ))}
          </div>
        </fieldset>
        <label class="fld full">
          <span>Steps, expected and actual</span>
          <textarea id="bf-body" value={f.body} onInput={(e) => setF({ ...f, body: e.currentTarget.value })} />
        </label>
      </div>
      <div class="row">
        <button type="button" class="btn pri" id="bf-save" disabled={!!missing || busy} onClick={() => void save()}>
          File the bug
        </button>
        <button type="button" class="btn" onClick={close}>
          Cancel
        </button>
        {missing && <span class="reason">{missing}</span>}
      </div>
      {problem}
    </div>
  );
}

function Decision({ detail }: { detail: FeatureDetail }) {
  const slug = detail.state.slug;
  const openBugs = detail.state.bugs.filter((b) => b.status !== "closed" && b.status !== "rejected");
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");
  const [bugs, setBugs] = useState<string[]>([]);
  const { run, busy, problem } = useAction();
  const pending = usePending(slug, "signoff").filter((s) => s.meta?.["step"] === "qa-final");
  if (pending.length) return <PendingList saves={pending} />;
  return (
    <div class="card" id="decision">
      <div class="row">
        <button type="button" class="btn pri" id="decide-pass" disabled={busy} onClick={() => void run("signoff", { slug, step: "qa-final", decision: "pass" })}>
          Pass to release
        </button>
        <button type="button" class="btn" id="decide-return" aria-expanded={returning} onClick={() => setReturning(!returning)}>
          Return to development…
        </button>
      </div>
      {returning && (
        <div class="returnform">
          <label class="k" for="decide-reason">
            Why it goes back
          </label>
          <textarea id="decide-reason" value={reason} onInput={(e) => setReason(e.currentTarget.value)} />
          <div class="fpick">
            {openBugs.map((b) => (
              <button type="button" key={b.id} class="chipbtn" data-decide-bug={b.id} aria-pressed={bugs.includes(b.id)} onClick={() => setBugs(bugs.includes(b.id) ? bugs.filter((x) => x !== b.id) : [...bugs, b.id])}>
                {b.id}
              </button>
            ))}
          </div>
          <div class="row">
            <button type="button" class="btn" id="decide-send" disabled={!reason.trim() || busy} onClick={() => void run("signoff", { slug, step: "qa-final", decision: "return", reason, bugs })}>
              Send back to verify
            </button>
            {!reason.trim() && <span class="reason">Write the reason first.</span>}
          </div>
        </div>
      )}
      {problem}
    </div>
  );
}
