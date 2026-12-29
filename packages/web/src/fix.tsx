// Send the fix: for a developer of the team that owns an open bug. The changes in their own copy of the team's
// repository become a merge request in their name; when it merges, the bug moves to retest by itself.

import { useEffect, useState } from "preact/hooks";
import { api, type FeatureDetail, type FixInfo, type TestRun } from "./api.ts";
import { Dialog, Info, listOf, useApp } from "./ui.tsx";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export type FixStep = "tests" | "failed" | "merge" | "retest";

/** Where a sent fix is: by whether main has it, and by the CI run of the commit that was pushed. */
export function fixStep(state: "pending" | "merged", runs: TestRun[], team: string, slug: string, head?: string): FixStep {
  if (state === "merged") return "retest";
  const run = head ? runs.filter((r) => r.source === "ci" && r.team === team && r.ref === `feat/${slug}@${head}`).sort((a, b) => (a.at < b.at ? 1 : -1))[0] : undefined;
  return !run ? "tests" : run.result === "failed" ? "failed" : "merge";
}

function FixProgress({ sent, step, github, repo, request }: { sent: NonNullable<FixInfo["sent"]>; step: FixStep; github: boolean; repo: string; request: string }) {
  const at = { tests: 1, failed: 1, merge: 2, retest: 3 }[step];
  const names = ["Sent", step === "failed" ? "Tests failed" : at > 1 ? "Tests passed" : "Tests running", at > 2 ? "Merged" : "Merge", "Retest"];
  const now = {
    tests: `The tests of ${repo} run on ${github ? "GitHub" : "GitLab"}.`,
    failed: "Change the code and send it again.",
    merge: sent.merge ? "The tests passed. It merges in a moment." : `The tests passed. Someone has to merge it on ${github ? "GitHub" : "GitLab"}.`,
    retest: `Merged. ${listOf(sent.bugs)} moves to retest in a minute or two.`,
  }[step];
  return (
    <div data-fix-sent={step}>
      <ol class="fixsteps" aria-label="Where the fix is">
        {names.map((n, i) => (
          <li key={i} class={i < at ? "done" : i === at ? (step === "failed" ? "bad" : "on-now") : ""} aria-current={i === at ? "step" : undefined}>
            <span aria-hidden="true">{i < at ? "✓" : i === at && step === "failed" ? "✕" : i + 1}</span>
            {n}
          </li>
        ))}
      </ol>
      <div class="row">
        <span role="status">{now}</span>
        {sent.mr && (
          <a href={sent.mr.url} target="_blank" rel="noopener noreferrer">
            {github ? "#" : "!"}
            {sent.mr.iid} ↗
          </a>
        )}
        <Info label="What happens while you wait">
          You can leave this page. The {request} {sent.merge ? "merges by itself when the tests pass, if the repository allows it" : "waits for a person to merge it"}. Then your hub moves {listOf(sent.bugs)} to retest. If the tests fail, change the code and send it again: the same {request} takes it.
        </Info>
      </div>
    </div>
  );
}

export function SendFix({ detail }: { detail: FeatureDetail }) {
  const { me, session, project, savesEnabled, savesWhy, version } = useApp();
  const slug = detail.state.slug;
  const as = session.demo ? me.user : undefined;
  const mine = detail.state.bugs.filter((b) => b.team === me.team && (b.status === "open" || b.status === "fixing"));
  const shown = me.roles.includes("dev") && !!me.team && mine.length > 0;
  const [info, setInfo] = useState<FixInfo | null>(null);
  const [open, setOpen] = useState(false);
  const pending = info?.sent?.state === "pending";
  const load = () => api.fix(as, slug).then(setInfo);
  useEffect(() => {
    if (!shown) return;
    let live = true;
    const look = () => void api.fix(as, slug).then((x) => live && setInfo(x));
    look();
    // The host says nothing by itself: look while the fix waits to merge.
    const timer = pending ? setInterval(look, 10_000) : undefined;
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [shown, slug, as, version, pending]);
  if (!shown || !info) return null;

  const github = project.project.provider === "github";
  const request = github ? "pull request" : "merge request";
  // A bug filed after the last fix is not on its way.
  const sent = info.sent?.bugs.some((id) => mine.some((b) => b.id === id)) ? info.sent : undefined;
  const has = info.files.length > 0 || info.commits.length > 0;
  const more = !sent || info.files.length > 0 || !!info.newer || sent.bugs.length < mine.length;
  const why = !savesEnabled ? (savesWhy ?? "This checkout has no remote to send to.") : (info.why ?? (has ? undefined : `Nothing to send yet. Change the code in ${info.repo} first.`));
  const what = [info.files.length ? count(info.files.length, "changed file") : "", info.commits.length ? count(info.commits.length, "commit") : ""].filter(Boolean).join(", ");
  return (
    <div class="card" data-send-fix={sent?.state ?? "none"}>
      <span class="k">Your fix</span>
      {sent && (
        <FixProgress sent={sent} step={fixStep(sent.state, detail.state.testRuns, me.team!, slug, info.head)} github={github} repo={info.repo} request={request} />
      )}
      {more && (
        <div class="row">
          <button type="button" class={`btn${sent ? "" : " pri"}`} data-fix-open disabled={!!why} onClick={() => setOpen(true)}>
            {sent ? "Send more…" : "Send the fix…"}
          </button>
          <span class="reason">{why ?? `${what} in ${info.repo}`}</span>
        </div>
      )}
      {open && <FixDialog info={info} bugs={mine} request={request} slug={slug} as={as} close={() => setOpen(false)} done={() => (setOpen(false), void load())} />}
    </div>
  );
}

function FixDialog({ info, bugs, request, slug, as, close, done }: { info: FixInfo; bugs: FeatureDetail["state"]["bugs"]; request: string; slug: string; as: string | undefined; close: () => void; done: () => void }) {
  const [message, setMessage] = useState(bugs.length === 1 ? `fix: ${bugs[0]!.title} (${bugs[0]!.id})`.slice(0, 200) : "");
  // A new file may be private or left over: the person adds it themselves.
  const [files, setFiles] = useState(info.files.filter((f) => !f.isNew).map((f) => f.path));
  const [ids, setIds] = useState(bugs.length === 1 ? [bugs[0]!.id] : []);
  const [merge, setMerge] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const flip = (list: string[], x: string, on: boolean) => (on ? [...list, x] : list.filter((y) => y !== x));
  const missing = !ids.length ? "Choose the bug it fixes." : !message.trim() ? "Say what you fixed." : !files.length && !info.commits.length ? "Choose at least one file." : "";
  const send = async () => {
    setBusy(true);
    setError("");
    const r = await api.sendFix(as, { slug, message, files, bugs: ids, merge });
    setBusy(false);
    if (r.ok) done();
    else setError(r.error);
  };
  return (
    <Dialog id="fix-dialog" title="Send the fix" close={close}>
      {bugs.length > 1 && (
        <fieldset class="fld full">
          <span>Which bugs it fixes</span>
          {bugs.map((b) => (
            <label class="check" key={b.id}>
              <input type="checkbox" data-fix-bug={b.id} checked={ids.includes(b.id)} disabled={busy} onChange={(e) => setIds(flip(ids, b.id, e.currentTarget.checked))} />
              <div>
                {b.id} {b.title}
              </div>
            </label>
          ))}
        </fieldset>
      )}
      <label class="fld full">
        <span>What you fixed</span>
        <input type="text" id="fix-message" maxLength={200} value={message} disabled={busy} onInput={(e) => setMessage(e.currentTarget.value)} />
      </label>
      {info.files.length > 0 && (
        <fieldset class="fld full">
          <span>Changed files in {info.repo}</span>
          {info.files.map((f) => (
            <label class="check" key={f.path}>
              <input type="checkbox" data-fix-file={f.path} checked={files.includes(f.path)} disabled={busy} onChange={(e) => setFiles(flip(files, f.path, e.currentTarget.checked))} />
              <div>
                <code>{f.path}</code>
                {f.isNew && <span>New file: tick it if it belongs to the fix.</span>}
              </div>
            </label>
          ))}
        </fieldset>
      )}
      {info.commits.length > 0 && (
        <details class="more" open={!info.files.length} id="fix-commits">
          <summary>{count(info.commits.length, "commit")} already made</summary>
          <ul>
            {info.commits.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </details>
      )}
      <label class="check">
        <input type="checkbox" id="fix-merge" checked={merge} disabled={busy} onChange={(e) => setMerge(e.currentTarget.checked)} />
        <div>
          Merge it when the tests pass
          <span>Untick it when someone should review it first.</span>
        </div>
      </label>
      <p class="muted">
        Opens a {request} in your name. The bug moves to retest when it merges.
      </p>
      {error && (
        <p class="bad-text" role="alert">
          {error}
        </p>
      )}
      <div class="row">
        <button type="button" class="btn pri" id="fix-send" disabled={!!missing || busy} onClick={() => void send()}>
          {busy ? "Sending…" : "Send the fix"}
        </button>
        <button type="button" class="btn" disabled={busy} onClick={close}>
          Cancel
        </button>
        {missing && <span class="reason">{missing}</span>}
      </div>
    </Dialog>
  );
}
