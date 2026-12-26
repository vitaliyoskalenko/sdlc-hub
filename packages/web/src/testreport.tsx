// The test report of a feature: the latest run of each repository with its tests, the failed first, for everyone; and
// the run on the person's own computer.

import { useState } from "preact/hooks";
import { api, type FeatureDetail, type TestRun } from "./api.ts";
import { personName, Dialog, Info, Pill, useApp } from "./ui.tsx";

type TestLine = NonNullable<TestRun["tests"]>[number];

function Tests({ list }: { list: TestLine[] }) {
  return (
    <ul class="tests">
      {list.map((t, i) => (
        <li key={i} class={t.result} data-test={t.result}>
          <span aria-hidden="true">{t.result === "passed" ? "✓" : t.result === "failed" ? "✕" : "–"}</span>
          <span>
            <span class="sr">{t.result}: </span>
            {t.name}
            {t.message && <pre>{t.message}</pre>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The time as the reader's clock has it. */
export const when = (at: string) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function TestReport({ runs, nameOf }: { runs: TestRun[]; nameOf: (team: string) => string }) {
  const { project } = useApp();
  const withTests = runs.filter((r) => r.tests?.length).sort((a, b) => Number(a.source === "local") - Number(b.source === "local"));
  if (!withTests.length)
    return (
      <p class="muted" id="no-report">
        No list of tests yet. <Info label="How to get it">The tests write a JUnit XML file, and the hub shows it here. Ask the team's lead or QA: the Settings guide says how.</Info>
      </p>
    );
  return (
    <>
      {withTests.map((r) => {
        const of = (result: TestLine["result"]) => r.tests!.filter((t) => t.result === result);
        const bad = of("failed"), good = of("passed"), skipped = of("skipped");
        const total = (r.passed ?? good.length) + (r.failed ?? bad.length);
        return (
          <div class="card" key={`${r.team}-${r.source}`} data-report={`${r.team}:${r.source}`}>
            <div class="row sp">
              <span class="row">
                <b>{nameOf(r.team)}</b>
                <Pill kind={r.result === "failed" ? "bad" : "ok"}>{r.failed ? `${r.failed} of ${total} failed` : `${total} passed`}</Pill>
                {r.source === "local" && <Pill kind="mute">local</Pill>}
              </span>
              <span class="muted">
                {r.source === "local" ? `${r.user ? personName(project, r.user) : "someone"}${r.server ? ` on ${r.server}` : ""} · ` : ""}
                {when(r.at)}{" "}
                {r.url && (
                  <a href={r.url} target="_blank" rel="noopener noreferrer">
                    CI ↗
                  </a>
                )}
              </span>
            </div>
            {bad.length > 0 && <Tests list={bad} />}
            {good.length + skipped.length > 0 && (
              <details class="more">
                <summary>
                  {good.length > 0 && `${r.passed ?? good.length} passed`}
                  {skipped.length > 0 && `${good.length ? ", " : ""}${r.skipped ?? skipped.length} skipped`}
                </summary>
                <Tests list={[...skipped, ...good]} />
              </details>
            )}
            {(r.passed ?? 0) + (r.failed ?? 0) + (r.skipped ?? 0) > r.tests!.length && <span class="muted">The first {r.tests!.length} are listed. CI has them all.</span>}
          </div>
        );
      })}
    </>
  );
}

/** Runs the tests of a team or a QA group from the clone on this computer; the result is saved as a local run. */
export function RunHere({ detail }: { detail: FeatureDetail }) {
  const { me, project, session } = useApp();
  const [open, setOpen] = useState(false);
  const inIt = (t: string) => detail.state.teams.some((x) => x.id === t);
  const qa = me.roles.includes("qa");
  const places = [
    ...(project.qaGroups ?? []).filter((g) => g.repo && g.checks.some(inIt) && (qa || me.roles.includes("admin"))).map((g) => ({ id: g.id, name: `QA ${g.name}`, test: g.test })),
    ...project.teams.filter((t) => inIt(t.id) && (qa || me.roles.includes("admin") || t.id === me.team)).map((t) => ({ id: t.id, name: t.name, test: t.test ?? undefined })),
  ];
  const ready = places.filter((p) => p.test);
  const [team, setTeam] = useState("");
  const [server, setServer] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ ok: boolean; text: string } | null>(null);
  if (!places.length) return null;
  const chosen = ready.find((p) => p.id === team) ?? ready[0];
  const go = async () => {
    setBusy(true);
    setAnswer(null);
    setAnswer(await api.runTests(session.demo ? me.user : undefined, { slug: detail.state.slug, team: chosen!.id, ...(server ? { server } : {}) }));
    setBusy(false);
  };
  return (
    <>
      <button type="button" class="btn sm" id="run-here" onClick={() => (setAnswer(null), setOpen(true))}>
        Run on this computer
      </button>
      {open && (
        <Dialog id="run-dialog" title="Run the tests here" close={() => setOpen(false)}>
          {!chosen ? (
            <p>
              No test command yet. The admin adds it in Settings, Teams: <b>{places.map((p) => p.name).join(", ")}</b>.
            </p>
          ) : (
            <>
              {ready.length > 1 && (
                <label class="fld full">
                  <span>Tests of</span>
                  <select id="run-team" value={chosen.id} disabled={busy} onChange={(e) => setTeam(e.currentTarget.value)}>
                    {ready.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label class="fld full">
                <span>
                  Server <Info label="What it does">The tests read the server's address in HUB_TEST_URL.</Info>
                </span>
                <select id="run-server" value={server} disabled={busy} onChange={(e) => setServer(e.currentTarget.value)}>
                  <option value="">As the tests set it</option>
                  {(project.servers ?? []).filter((s) => s.kind !== "production").map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.id}
                    </option>
                  ))}
                </select>
              </label>
              <p class="muted">
                Runs in your copy of the repository. Everyone sees the result; only CI opens the Autotests step.{" "}
                <Info label="What runs">
                  <code>{chosen.test}</code>
                </Info>
              </p>
            </>
          )}
          {answer && (
            <div class={answer.ok ? "note" : "problem"} role="status" id="run-answer">
              <b>{answer.ok ? "All passed." : /: failed/.test(answer.text) ? "Some tests failed." : "The tests did not run."}</b> {/: (passed|failed)/.test(answer.text) && "The report has the list."}
              <details class="more" open={!answer.ok && !/: failed/.test(answer.text)}>
                <summary>Output</summary>
                <pre>{answer.text}</pre>
              </details>
            </div>
          )}
          <div class="row">
            {chosen && (
              <button type="button" class="btn pri" id="run-go" disabled={busy} onClick={() => void go()}>
                {busy ? "Running…" : answer ? "Run again" : "Run"}
              </button>
            )}
            <button type="button" class="btn" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
