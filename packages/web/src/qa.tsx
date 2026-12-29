// The QA screen of a feature: one row per criterion with its tests, its bug and QA's check, and one bar with the next
// step. The bugs, test cases and test runs fold under it. The team that owns a bug changes its status.

import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { FeatureDetail } from "./api.ts";
import { SignoffBox, PendingList, useAction, usePending } from "./saves.tsx";
import { passWhyOf } from "./feature.tsx";
import { CaseDialog, Cases, testsOf } from "./cases.tsx";
import { SendFix } from "./fix.tsx";
import { WhereToTest } from "./servers.tsx";
import { RunHere, TestReport, when } from "./testreport.tsx";
import { RunResult } from "./task.tsx";
import { Info, personName, Pill, teamName, useApp } from "./ui.tsx";

const SEVERITY: Record<string, string> = { critical: "bad", high: "bad", medium: "warn", low: "mute" };
const BUG_STATUS: Record<string, string> = { open: "bad", fixing: "warn", retest: "info", closed: "ok", rejected: "mute" };
const STATUSES = ["open", "fixing", "retest", "closed", "rejected"];
const VERDICT: Record<string, [string, string]> = { pass: ["ok", "Pass"], fail: ["bad", "Fail"], na: ["mute", "N/A"] };
const ACTIVE = (b: { status: string }) => b.status !== "closed" && b.status !== "rejected";

function stepOf(detail: FeatureDetail, id: string) {
  return detail.state.steps.find((s) => s.id === id);
}

/** "Given an order under $50 When … Then they read: Delivery: $5" as what is done and what must happen. */
export function splitCriterion(text: string): { when: string; then: string } {
  const m = /^(.*?)[\s,;]*\bThen\b[\s,]*(.+)$/s.exec(text.trim());
  if (!m?.[1] || !m[2]) return { when: "", then: text.trim() };
  const up = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  return { when: up(m[1].replace(/^Given\s+/, "").replace(/[\s,;]*\bWhen\b[\s,]*/, ". When ").replace(/^\. /, "")), then: up(m[2].replace(/^they read:\s*/i, "Reads: ")) };
}

/** A part that is looked up now and then: closed until somebody opens it. */
function Fold({ id, title, note, open, children }: { id: string; title: string; note: ComponentChildren; open?: boolean; children: ComponentChildren }) {
  return (
    <details class="qafold" id={id} open={open}>
      <summary>
        <b>{title}</b> <span class="muted">{note}</span>
      </summary>
      <div class="stack">{children}</div>
    </details>
  );
}

export function QA({ detail }: { detail: FeatureDetail }) {
  const { me, project } = useApp();
  const { matrix } = detail.qa;
  // The teams, and the QA groups that keep tests of these teams in their own repository.
  const groups = (project.qaGroups ?? []).filter((g) => g.repo && g.checks.some((c) => detail.state.teams.some((t) => t.id === c)));
  const nameOf = (id: string) => groups.find((g) => g.id === id)?.name.replace(/^/, "QA ") ?? teamName(project, id);
  const latestCi = [...detail.state.teams.map((t) => t.id), ...groups.map((g) => g.id)].map((id) => ({ team: id, run: [...detail.state.testRuns].filter((r) => r.team === id && r.source === "ci").sort((a, b) => (a.at < b.at ? -1 : 1)).at(-1) }));

  // The newest run of each team and source is in the report; all of them fold away.
  const runs = [...detail.state.testRuns].sort((a, b) => (a.at < b.at ? 1 : -1));
  const seen = new Set<string>();
  const latestRuns = runs.filter((r) => !seen.has(`${r.team}|${r.source}`) && seen.add(`${r.team}|${r.source}`));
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
      <td class="nw muted">{when(r.at)}</td>
    </tr>
  );
  const bugs = detail.state.bugs.filter(ACTIVE);
  // A developer comes here for the bugs of the team; QA sees each one beside its criterion.
  const mine = me.roles.includes("dev") && bugs.some((b) => b.team === me.team);
  const cases = detail.cases ?? [];
  const bare = matrix.criteria.filter((c) => !cases.some((x) => x.ac === c.id)).length;
  const red = latestCi.filter((x) => x.run?.result === "failed").map((x) => nameOf(x.team));
  const decided = detail.qa.decisions.filter((d) => d.step === "qa-final" || (d.step === "verify" && d.decision === "return"));

  return (
    <div class="stack" id="qa">
      <div class="row sp">
        <h2 class="big">
          {matrix.criteria.length === 1 ? "Check 1 thing" : `Check ${matrix.criteria.length} things`}
          {detail.state.cycle > 1 && <span class="muted"> · round {detail.state.cycle}</span>}
        </h2>
        <WhereToTest detail={detail} />
      </div>
      <Criteria detail={detail} />

      <div class="folds">
        <Fold id="fold-bugs" title="Bugs" note={bugs.length ? `${bugs.length} open` : detail.state.bugs.length ? "All closed" : "None"} open={mine}>
          <Bugs detail={detail} />
        </Fold>
        <Fold id="fold-cases" title="Test cases" note={cases.length ? `${cases.length}${bare ? `, missing for ${bare} ${bare === 1 ? "criterion" : "criteria"}` : ""}` : "None"}>
          <Cases detail={detail} />
        </Fold>
        <Fold id="fold-runs" title="Test runs" note={red.length ? <span class="bad-text">{red.join(", ")} failed</span> : latestCi.some((x) => x.run) ? "The last ones passed" : "None yet"}>
          <div class="row sp">
            <div class="row">
              {latestCi.map(({ team, run }) => (
                <span class="row" key={team}>
                  {nameOf(team)} {run ? run.url ? <a href={run.url} target="_blank" rel="noopener noreferrer" aria-label={`${nameOf(team)}: the CI run`}><RunResult run={run} /></a> : <RunResult run={run} /> : <Pill kind="mute">no CI run</Pill>}
                </span>
              ))}
              <Info label="Which runs count">The autotests step counts only the latest CI run of each repository. A run on somebody's machine is shown as local.</Info>
            </div>
            <RunHere detail={detail} />
          </div>
          <TestReport runs={latestRuns} nameOf={nameOf} />
          {runs.length > 0 && (
            <details class="more" id="all-runs">
              <summary>All runs ({runs.length})</summary>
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
                  <tbody>{runs.map(runRow)}</tbody>
                </table>
              </div>
            </details>
          )}
        </Fold>
        {decided.length > 0 && (
          <Fold id="fold-decisions" title="Decisions" note={decided.length}>
            <ul class="history">
              {decided.map((d, i) => (
                <li key={i}>
                  <Pill kind={d.decision === "return" ? "bad" : "ok"}>{d.decision === "return" ? `returned${d.cycle ? `, round ${d.cycle}` : ""}` : "passed"}</Pill> {personName(project, d.user)}, {d.at.slice(0, 10)}
                  {d.reason ? ` · ${d.reason}` : ""}
                  {d.bugs?.length ? ` · ${d.bugs.join(", ")}` : ""}
                </li>
              ))}
            </ul>
          </Fold>
        )}
      </div>
    </div>
  );
}

type Mark = "pass" | "fail" | "na";
/** bug: one that is filed already, or "new" with what QA saw. */
type Draft = Record<string, { verdict: Mark; bug?: string | undefined; seen?: string; severity?: string; team?: string }>;
type Matrix = FeatureDetail["qa"]["matrix"];
type Bug = FeatureDetail["state"]["bugs"][number];
type Sent = { ac: string; platform: string; verdict: Mark; bugs?: string[]; newBug?: { title: string; severity: string; team: string } };

/** What the marks of a draft say, and why they cannot be saved yet. A failed criterion always has its bug: one that is filed, or a new one. */
export function verdictsOf(matrix: Matrix, draft: Draft): { verdicts: Sent[]; reason: string } {
  const verdicts = matrix.criteria.flatMap((c) =>
    matrix.platforms.flatMap((platform): Sent[] => {
      const d = draft[`${c.id}|${platform}`];
      if (!d) return [];
      const bug = d.verdict !== "fail" ? {} : d.bug === "new" ? (d.seen?.trim() && d.team ? { newBug: { title: d.seen.trim(), severity: d.severity ?? "high", team: d.team } } : {}) : d.bug ? { bugs: [d.bug] } : {};
      return [{ ac: c.id, platform, verdict: d.verdict, ...bug }];
    }),
  );
  const noBug = [...new Set(verdicts.filter((v) => v.verdict === "fail" && !v.bugs && !v.newBug).map((v) => v.ac))];
  return { verdicts, reason: noBug.length ? `Write what you saw for ${noBug.join(", ")}.` : "" };
}

/** What the last CI run says of one criterion: its tests, or what is missing. */
function Tested({ detail, ac, add }: { detail: FeatureDetail; ac: string; add: () => void }) {
  const { me } = useApp();
  const cases = (detail.cases ?? []).filter((c) => c.ac === ac);
  const tests = testsOf(detail, [ac, ...cases.map((c) => c.id)]);
  const failed = tests.filter((t) => t.result === "failed").length;
  const passed = tests.filter((t) => t.result === "passed").length;
  if (failed) return <span class="tested bad-text">✕ {failed} of {failed + passed} failed</span>;
  if (passed) return <span class="tested ok-text">✓ {passed} passed</span>;
  if (cases.length) return <span class="muted">{cases.some((c) => c.run === "autotest") ? "No result yet" : "By hand"}</span>;
  return me.roles.includes("qa") ? (
    <button type="button" class="linkish" data-add-case={ac} onClick={add}>
      Add a case
    </button>
  ) : (
    <span class="muted">No case</span>
  );
}

/** The criteria, each with its tests, its bugs and the check per platform. QA marks what they checked and saves once. */
function Criteria({ detail }: { detail: FeatureDetail }) {
  const { me, project } = useApp();
  const qa = me.roles.includes("qa");
  const slug = detail.state.slug;
  const { matrix } = detail.qa;
  const openBugs = detail.state.bugs.filter(ACTIVE);
  const [draft, setDraft] = useState<Draft>({});
  const [full, setFull] = useState<string[]>([]);
  const [caseFor, setCaseFor] = useState<string | null>(null);
  const { run, busy, problem } = useAction();
  const pending = usePending(slug, "verdicts");
  const waiting = pending.some((p) => p.state === "pending");
  const teams = detail.state.teams.map((t) => t.id);
  // The platform's own team most likely owns a new bug.
  const teamFor = (platform: string) => teams.find((id) => project.teams.find((t) => t.id === id)?.kind === platform) ?? teams[0] ?? project.teams[0]?.id ?? "";
  const about = (b: Bug, platform: string) => !b.platforms?.length || b.platforms.includes(platform);
  const mark = (ac: string, platform: string, verdict: Mark) => {
    const key = `${ac}|${platform}`;
    const { [key]: was, ...rest } = draft;
    const saved = matrix.criteria.find((c) => c.id === ac)?.cells[platform];
    const again = saved?.verdict === verdict && verdict !== "fail" && !matrix.recheck[key];
    const own = openBugs.filter((b) => b.ac === ac && about(b, platform));
    setDraft(was?.verdict === verdict || again ? rest : { ...rest, [key]: { verdict, ...(verdict === "fail" ? { bug: own.length === 1 ? own[0]!.id : own.length ? undefined : "new", severity: "high", team: teamFor(platform) } : {}) } });
  };
  const set = (key: string, change: Partial<Draft[string]>) => setDraft({ ...draft, [key]: { ...draft[key]!, ...change } });
  const platformName = (p: string) => project.teams.find((t) => t.kind === p && teams.includes(t.id))?.name ?? p;
  const columns = 2 + matrix.platforms.length;
  return (
    <>
      <div class="scroll">
        <table id="matrix">
          <thead>
            <tr>
              <th>What must happen</th>
              <th>Autotests</th>
              {matrix.platforms.map((p) => (
                <th key={p} data-platform={p}>
                  {matrix.platforms.length === 1 && qa ? "Your check: " : ""}
                  {platformName(p)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.criteria.map((c) => {
              const { when, then } = splitCriterion(c.text);
              const bugs = openBugs.filter((b) => b.ac === c.id);
              const failing = matrix.platforms.filter((p) => draft[`${c.id}|${p}`]?.verdict === "fail");
              const more = bugs.length > 0 || failing.length > 0;
              const wide = full.includes(c.id);
              return [
                <tr key={c.id} data-ac={c.id} class={more ? "has-more" : ""}>
                  <td class="wide">
                    <button type="button" class={`crit${wide ? " full" : ""}`} aria-expanded={wide} title={wide ? "Show less" : "Show the whole criterion"} onClick={() => setFull(wide ? full.filter((x) => x !== c.id) : [...full, c.id])}>
                      {when && <span class="crit-when">{when}</span>} <b>{then}</b> <span class="crit-id">{c.id}</span>
                    </button>
                  </td>
                  <td class="nw">
                    <Tested detail={detail} ac={c.id} add={() => setCaseFor(c.id)} />
                  </td>
                  {matrix.platforms.map((p) => {
                    const key = `${c.id}|${p}`;
                    const v = c.cells[p];
                    const again = matrix.recheck[key];
                    const d = draft[key];
                    const shown = d?.verdict ?? (again ? undefined : v?.verdict);
                    const by = v ? `${personName(project, v.user)}, ${v.at.slice(0, 10)}${again ? `, before ${again.join(", ")}` : ""}` : "";
                    return (
                      <td class="nw" key={p} data-cell={key} data-name={platformName(p)} title={by}>
                        {qa ? (
                          <span class={`vpick${d ? " unsaved" : ""}`} role="group" aria-label={`${c.id} on ${platformName(p)}`}>
                            {(["pass", "fail", "na"] as const).map((x) => (
                              <button type="button" key={x} data-verdict={x} aria-pressed={shown === x} disabled={busy || waiting} onClick={() => mark(c.id, p, x)}>
                                {VERDICT[x]![1]}
                              </button>
                            ))}
                          </span>
                        ) : again ? (
                          <Pill kind="warn">Check again</Pill>
                        ) : v ? (
                          <Pill kind={VERDICT[v.verdict]![0]}>{VERDICT[v.verdict]![1]}</Pill>
                        ) : (
                          <span class="muted">Not yet</span>
                        )}
                      </td>
                    );
                  })}
                </tr>,
                more && (
                  <tr key={`${c.id}-more`} class="ac-more">
                    <td colSpan={columns}>
                      <div class="stack">
                        {bugs.map((b) => (
                          <div key={b.id} class={`bugline${b.status === "retest" ? " again" : ""}`} data-strip={b.id}>
                            <b>{b.status === "retest" ? "Check again" : "Open bug"}</b>
                            <span>
                              <code>{b.id}</code> {b.title}
                            </span>
                            <span class="muted">{b.status === "retest" ? (qa ? (b.platforms && b.platforms.length > 1 ? "Fixed. Closes when every platform passes." : "Fixed. Pass closes it.") : "Fixed, QA checks it.") : `${teamName(project, b.team)} fixes it`}</span>
                          </div>
                        ))}
                        {failing.map((p) => {
                          const key = `${c.id}|${p}`;
                          const d = draft[key]!;
                          const own = openBugs.filter((b) => b.ac === c.id);
                          return (
                            <div class="failform" key={p} data-fail={key}>
                              {openBugs.length > 0 && (
                                <label class="fld">
                                  <span>Which bug{matrix.platforms.length > 1 ? `, ${platformName(p)}` : ""}?</span>
                                  <select data-verdict-bug value={d.bug ?? ""} onChange={(e) => set(key, { bug: e.currentTarget.value || undefined })}>
                                    {!d.bug && <option value="">Choose…</option>}
                                    <option value="new">A new one</option>
                                    {[...own, ...openBugs.filter((b) => !own.includes(b))].map((b) => (
                                      <option key={b.id} value={b.id}>
                                        {b.id} {b.title.length > 40 ? `${b.title.slice(0, 40)}…` : b.title}
                                      </option>
                                    ))}
                                  </select>
                                </label>
                              )}
                              {d.bug === "new" && (
                                <>
                                  <label class="fld seen">
                                    <span>What did you see{matrix.platforms.length > 1 ? ` on ${platformName(p)}` : ""}?</span>
                                    <input type="text" data-seen maxLength={200} value={d.seen ?? ""} onInput={(e) => set(key, { seen: e.currentTarget.value })} />
                                  </label>
                                  <label class="fld">
                                    <span>How bad?</span>
                                    <select data-severity value={d.severity} onChange={(e) => set(key, { severity: e.currentTarget.value })}>
                                      {["critical", "high", "medium", "low"].map((x) => (
                                        <option key={x} value={x}>
                                          {x}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  {teams.length > 1 && (
                                    <label class="fld">
                                      <span>Who fixes it?</span>
                                      <select data-owner value={d.team} onChange={(e) => set(key, { team: e.currentTarget.value })}>
                                        {teams.map((t) => (
                                          <option key={t} value={t}>
                                            {teamName(project, t)}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                  )}
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </td>
                  </tr>
                ),
              ];
            })}
          </tbody>
        </table>
      </div>
      {!matrix.criteria.length && <p class="muted">The spec has no acceptance criteria yet.</p>}
      {caseFor && <CaseDialog detail={detail} ac={caseFor} close={() => setCaseFor(null)} />}
      {matrix.criteria.length > 0 && (
        <QaBar
          detail={detail}
          draft={verdictsOf(matrix, draft)}
          busy={busy}
          waiting={waiting}
          problem={problem}
          clear={() => setDraft({})}
          save={async (verdicts) => {
            if (await run("verdicts", { slug, verdicts, with_bugs: true })) setDraft({});
          }}
        />
      )}
      {pending.length > 0 && <PendingList saves={pending} />}
    </>
  );
}

/** The one bar of the page: how far the check is, and the next step: save, sign off, or pass to release. */
function QaBar({ detail, draft, busy, waiting, problem, save, clear }: { detail: FeatureDetail; draft: { verdicts: Sent[]; reason: string }; busy: boolean; waiting: boolean; problem: ComponentChildren; save: (v: Sent[]) => Promise<void>; clear: () => void }) {
  const { me, project } = useApp();
  const qa = me.roles.includes("qa");
  const slug = detail.state.slug;
  const { matrix, decisions } = detail.qa;
  const st = (id: string) => stepOf(detail, id);
  const owner = (id: string) => detail.awaiting.includes(id) && (st(id)?.signers ?? st(id)?.waitingOn ?? []).includes(me.user);
  const cells = matrix.criteria.length * matrix.platforms.length;
  const left = matrix.criteria.flatMap((c) => matrix.platforms.filter((p) => !c.cells[p] || matrix.recheck[`${c.id}|${p}`])).length;
  const fails = [...new Set(matrix.criteria.filter((c) => matrix.platforms.some((p) => c.cells[p]?.verdict === "fail")).map((c) => c.id))];
  const signed = st("verify")?.status === "done";
  const passed = st("qa-final")?.status === "done";
  const stale = detail.state.warnings.filter((w) => w.startsWith("The CI result of"));
  const n = draft.verdicts.length, filed = draft.verdicts.filter((v) => v.newBug).length;
  const testers = [...new Set(st("verify")?.signers ?? st("verify")?.waitingOn ?? [])].map((u) => personName(project, u)).join(", ");
  const count = `${cells - left} of ${cells} checked`;

  const say = (title: ComponentChildren, note: ComponentChildren, action?: ComponentChildren) => (
    <div class="qabar-in">
      <div class="qabar-say">
        <b>{title}</b>
        {note && <span class="muted">{note}</span>}
      </div>
      {action}
    </div>
  );
  let body;
  if (n > 0 || waiting)
    body = say(
      waiting ? "Saving your checks" : `${n} ${n === 1 ? "check" : "checks"} not saved`,
      waiting ? "It takes a minute or two. You can leave this page." : draft.reason || (filed ? `Files ${filed === 1 ? "a bug" : `${filed} bugs`} too.` : ""),
      !waiting && (
        <div class="row">
          <button type="button" class="btn big" disabled={busy} onClick={clear}>
            Clear
          </button>
          <button type="button" class="btn pri big" id="vf-save" disabled={!!draft.reason || busy} onClick={() => void save(draft.verdicts)}>
            {busy ? "Saving…" : `Save ${n} ${n === 1 ? "check" : "checks"}`}
          </button>
        </div>
      ),
    );
  else if (owner("verify"))
    body = say(count, fails.length ? `${fails.join(", ")} ${fails.length === 1 ? "fails" : "fail"}. The team fixes it, or you return it.` : left ? `${left === 1 ? "1 more" : `${left} more`} to sign off.` : "Everything passes.", <SignoffBox plain slug={slug} step="verify" detail={detail} passWhy={matrix.complete ? passWhyOf("verify", detail) : ""} />);
  else if (owner("qa-final")) body = say("Final check", stale.length ? "" : "Signed off, and the autotests passed.", <Decision detail={detail} />);
  else if (passed) body = say(<span class="ok-text">✓ Passed to release</span>, "The PO accepts it next, on the Release tab.");
  else if (signed) body = say("Signed off", "The final check opens when the autotests pass in CI.");
  else body = say(count, qa ? "You sign off when this step is open." : testers ? `${testers} ${st("verify")?.status === "blocked" ? "will check" : "checks"} it.` : "QA checks it.");
  return (
    <div class={`card qabar${n > 0 ? " sticky" : ""}`} id="qa-bar">
      {body}
      {stale.map((w) => (
        <p class="note warn" key={w} data-ci-stale>
          {w}
        </p>
      ))}
      {problem}
    </div>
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
      <div class="row">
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
      <SendFix detail={detail} />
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
    <div class="savebox" id="decision">
      <div class="row">
        <button type="button" class="btn pri big" id="decide-pass" disabled={busy} onClick={() => void run("signoff", { slug, step: "qa-final", decision: "pass" })}>
          Pass to release
        </button>
        <button type="button" class="btn big" id="decide-return" aria-expanded={returning} onClick={() => setReturning(!returning)}>
          Return…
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
