// Saving from the site: Sign off and Return on a gate, and what became of each save. A save is a merge request that
// merges by itself when hub-guard passes; until then it is pending, and a refusal shows the path and the rule.

import { Fragment } from "preact";
import { useState } from "preact/hooks";
import type { ActionResult } from "./api.ts";
import { api, type FeatureDetail, type Finding, type Save } from "./api.ts";
import { SignoffReview } from "./review.tsx";
import { roleOf } from "./text.ts";
import { Info, Pill, useApp } from "./ui.tsx";

const STATE: Record<Save["state"], [string, string]> = { queued: ["warn", "queued: offline"], pending: ["warn", "waiting to merge"], merged: ["ok", "merged"], refused: ["bad", "refused"], conflict: ["bad", "conflicts"] };

/** Someone else's change to the same lines merged first: the person keeps their version or takes the newer one. */
function Conflict({ save }: { save: Save }) {
  const { me, session } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (save.state !== "conflict") return null;
  const choose = async (choice: "mine" | "newer") => {
    setBusy(true);
    setError("");
    const r = await api.resolve(session.demo ? me.user : undefined, save.branch, choice);
    setBusy(false);
    // The server announces the change; the list of saves reloads by itself.
    if (!r.ok) setError(r.error ?? "");
  };
  return (
    <div class="conflict" data-conflict={save.branch}>
      <p>
        Someone else changed the same lines of {(save.conflict ?? save.paths).map((p, i) => (
          <Fragment key={p}>
            {i > 0 && ", "}
            <code>{p}</code>
          </Fragment>
        ))} and it merged first. Choose which version stays.
      </p>
      <div class="row">
        <button type="button" class="btn" data-choose="mine" disabled={busy} onClick={() => void choose("mine")}>
          Keep mine
        </button>
        <button type="button" class="btn" data-choose="newer" disabled={busy} onClick={() => void choose("newer")}>
          Use the newer one
        </button>
        {busy && <span class="reason">Saving…</span>}
      </div>
      <p class="muted">Keep mine puts your version on the newest main as a new request; the newer one drops your save.</p>
      {error && <p class="bad-text">{error}</p>}
    </div>
  );
}

export function SaveState({ save }: { save: Save }) {
  const { session } = useApp();
  const [kind, label] = save.state === "queued" && save.waits === "key" ? ["bad", "not sent: key not accepted"] : STATE[save.state];
  return (
    <span class="row">
      <Pill kind={kind}>{label}</Pill>
      {save.warnings?.length && save.state !== "refused" ? <Pill kind="warn">with warnings</Pill> : null}
      {save.mr?.url ? (
        <a href={save.mr.url} target="_blank" rel="noopener noreferrer">
          {session.demo ? "" : "!"}
          {save.mr.iid} ↗
        </a>
      ) : (
        <code>{save.branch}</code>
      )}
    </span>
  );
}

/** What happens next with a save on its way, and what the person does when it could not leave this machine. */
export function SaveNote({ save }: { save: Save }) {
  const host = useApp().project.project.provider === "github" ? "GitHub" : "GitLab";
  if (save.state !== "queued") return <p class="muted">It merges by itself when hub-guard passes, and the step moves on then. Nothing else is needed from you.</p>;
  if (save.waits !== "key") return <p class="muted">{host} does not answer. Your answer is kept on this machine, and the site sends it when it can.</p>;
  return (
    <p class="bad-text">
      {host} answers but does not accept this machine's key: it is missing, expired or was revoked. Your answer is kept here. Run your setup script again to give a new key; the site sends it then.
    </p>
  );
}

/** What hub-guard warned about in advisory mode: the save merges anyway. */
function Warnings({ save }: { save: Save }) {
  if (!save.warnings?.length || save.state === "refused") return null;
  return (
    <div class="warnings" data-warnings>
      <span class="muted">hub-guard is in advisory mode. In enforce mode it would refuse this:</span>
      <Findings findings={save.warnings} />
    </div>
  );
}

function Findings({ findings }: { findings: Finding[] }) {
  return (
    <ul class="findings">
      {findings.map((f, i) => (
        <li key={i}>
          <code>
            {f.path}
            {f.line ? `:${f.line}` : ""}
          </code>{" "}
          — {f.reason}
        </li>
      ))}
    </ul>
  );
}

/** Sign off or return a gate that waits for me; then its save until it merges. */
/** passWhy: why Sign off is not possible yet; Return stays open. */
/** detail: the feature, to review what the sign-off approves in a dialog before it is saved. */
/** plain: inside another box, with what each answer does behind an "i". An empty passWhy closes Sign off without a line of its own. */
export function SignoffBox({ slug, step, passWhy, detail, plain }: { slug: string; step: string; passWhy?: string | undefined; detail?: FeatureDetail; plain?: boolean }) {
  const { me, session, saves, savesEnabled, savesWhy, addSave, project } = useApp();
  // What each answer does, in the flow's own words: what a sign-off approves, what starts next, where a return goes.
  const steps = project.flow.steps;
  const at = steps.findIndex((s) => s.id === step);
  const gate = steps[at]?.gate;
  const next = steps[at + 1];
  const back = steps.find((s) => s.id === (gate?.returns_to ?? step));
  const backTo = back ? `${back.id} (${roleOf(back.role).n})` : step;
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ error: string; findings?: Finding[] } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const mine = saves.filter((x) => x.meta?.["slug"] === slug && x.meta?.["step"] === step);
  const pending = mine.find((x) => x.state === "pending" || x.state === "queued");
  const refused = mine[0]?.state === "refused" ? mine[0] : undefined;

  if (pending)
    return (
      <div class={`savebox${plain ? "" : " card"}`} data-save="pending">
        <span class="k">Your {pending.meta?.["decision"] === "return" ? "return" : "sign-off"}</span>
        <SaveState save={pending} />
        <SaveNote save={pending} />
      </div>
    );

  const send = async (decision: "pass" | "return") => {
    setBusy(true);
    setProblem(null);
    const r = await api.signoff(session.demo ? me.user : undefined, { slug, step, decision, ...(decision === "return" ? { reason } : {}) });
    setBusy(false);
    if (r.ok) {
      addSave(r.save);
      setReturning(false);
      setReviewing(false);
      setReason("");
      return;
    }
    // The reason shows on the page: a dialog over it would hide it.
    setReviewing(false);
    setProblem({ error: r.error, ...(r.findings ? { findings: r.findings } : {}) });
  };

  const choices = [
    `approve it.${gate?.text ? ` ${gate.text.replace(/\.$/, "")}.` : ""}${next ? ` Then ${next.id} can start.` : ""}`,
    `it is not ready. It goes back to ${backTo} with what has to change.`,
  ];
  return (
    <div class={`savebox${plain ? "" : " card"}`}>
      {reviewing && detail && <SignoffReview detail={detail} step={step} busy={busy} onConfirm={() => void send("pass")} onClose={() => setReviewing(false)} />}
      {refused && (
        <div data-save="refused">
          <span class="row">
            <span class="k">Your last save was refused</span>
            <SaveState save={refused} />
          </span>
          {refused.findings && <Findings findings={refused.findings} />}
        </div>
      )}
      <div class="row">
        <button type="button" class={`btn pri${plain ? " big" : ""}`} id="signoff" disabled={!savesEnabled || busy || passWhy !== undefined} onClick={() => (detail ? setReviewing(true) : void send("pass"))}>
          Sign off
        </button>
        <button type="button" class={`btn${plain ? " big" : ""}`} id="return" disabled={!savesEnabled || busy} aria-expanded={returning} onClick={() => setReturning(!returning)}>
          Return…
        </button>
        {plain && (
          <Info label="What each answer does">
            <span>
              <b>Sign off</b>: {choices[0]}
            </span>
            <span>
              <b>Return</b>: {choices[1]}
            </span>
          </Info>
        )}
        {!savesEnabled && <span class="reason">{savesWhy ?? "This checkout has no remote to save to."}</span>}
        {savesEnabled && passWhy && <span class="reason">{passWhy}</span>}
        {busy && <span class="reason">Saving…</span>}
      </div>
      {returning && (
        <div class="returnform">
          <label for="reason" class="k">
            What has to change
          </label>
          <textarea id="reason" value={reason} onInput={(e) => setReason((e.target as HTMLTextAreaElement).value)} placeholder="For example: AC-03 needs a time limit" />
          <div class="row">
            <button type="button" class="btn" id="send-return" disabled={!reason.trim() || busy} onClick={() => void send("return")}>
              Send back
            </button>
            {!reason.trim() && <span class="reason">Write the reason first: the owner of the step reads it.</span>}
          </div>
        </div>
      )}
      {problem && (
        <div class="problem" role="alert">
          <p>{problem.error}</p>
          {problem.findings && <Findings findings={problem.findings} />}
        </div>
      )}
      {!plain && (
        <>
          <ul class="choices" id="signoff-choices">
            <li>
              <b>Sign off</b>: {choices[0]}
            </li>
            <li>
              <b>Return</b>: {choices[1]}
            </li>
          </ul>
          <p class="muted small">Either one is saved in signoffs.yaml through a merge request in your name, and merges by itself when hub-guard passes.</p>
        </>
      )}
    </div>
  );
}

/** My saves that are not merged yet, or were refused, for Home. */
export function YourSaves() {
  const { saves, go } = useApp();
  const open = saves.filter((x) => x.state !== "merged");
  if (!open.length) return null;
  return (
    <section>
      <h2>Your saves</h2>
      <div class="card">
        <table>
          <tbody>
            {open.map((x) => (
              <tr key={x.branch} data-save={x.state}>
                <td class="wide">
                  {x.meta?.["slug"] ? (
                    <button type="button" class="linkbtn" onClick={() => go(`/features/${x.meta!["slug"]}`, { step: x.meta!["step"] })}>
                      {x.title}
                    </button>
                  ) : (
                    x.title
                  )}
                  {x.state === "refused" && x.findings && <Findings findings={x.findings} />}
                  <Warnings save={x} />
                  <Conflict save={x} />
                </td>
                <td class="nw">
                  <SaveState save={x} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Runs one save from the site: busy while it runs, the reason when it is refused, the save when it is made. */
export function useAction() {
  const { me, session, addSave } = useApp();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ error: string; findings?: Finding[] } | null>(null);
  const run = async (name: Parameters<typeof api.act>[0], body: unknown): Promise<boolean> => {
    setBusy(true);
    setProblem(null);
    const r: ActionResult = await api.act(name, session.demo ? me.user : undefined, body);
    setBusy(false);
    if (r.ok) addSave(r.save);
    else setProblem({ error: r.error, ...(r.findings ? { findings: r.findings } : {}) });
    return r.ok;
  };
  const view = problem ? (
    <div class="problem" role="alert">
      <p>{problem.error}</p>
      {problem.findings && <Findings findings={problem.findings} />}
    </div>
  ) : null;
  return { run, busy, problem: view };
}

/** My sign-off or return of a step that is on its way to main: the step waits for it to merge, not for me. */
export function sentDecision(saves: Save[], slug: string, step: string): Save | undefined {
  return saves.find((x) => (x.state === "pending" || x.state === "queued") && x.meta?.["kind"] === "signoff" && x.meta?.["slug"] === slug && x.meta?.["step"] === step && x.meta?.["decision"] !== "confirm");
}

/** My saves of one kind in a feature that are not merged yet. */
export function usePending(slug: string, kind: string) {
  const { saves } = useApp();
  return saves.filter((s) => s.meta?.["kind"] === kind && s.meta?.["slug"] === slug && s.state !== "merged");
}

export function PendingList({ saves }: { saves: Save[] }) {
  if (!saves.length) return null;
  return (
    <div class="pendinglist">
      {saves.map((s) => (
        <div class="row" key={s.branch} data-save={s.state}>
          <span class="muted">{s.title}</span>
          <SaveState save={s} />
          {s.findings && <Findings findings={s.findings} />}
          <Warnings save={s} />
          <Conflict save={s} />
        </div>
      ))}
    </div>
  );
}
