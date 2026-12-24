// What a sign-off approves, shown before it is saved: the gate's rule, who did the step and when, how a return was
// answered, each document of the step with a way to read it, and what happens next. Sign off here saves it.

import { useLayoutEffect, useRef } from "preact/hooks";
import type { FeatureDetail } from "./api.ts";
import { docsFor, teamFileLinks } from "./feature.tsx";
import { dueBy } from "./questions.tsx";
import { DesignCard } from "./design.tsx";
import { STEP } from "./text.ts";
import { InlineText, hostCompareUrl, personName, Pill, useApp } from "./ui.tsx";

const SIGNED: Record<string, [string, string]> = { current: ["ok", "signed as it is"], stale: ["warn", "changed since its last sign-off"], none: ["mute", "not signed yet"] };

export function SignoffReview({ detail, step, busy, onConfirm, onClose }: { detail: FeatureDetail; step: string; busy: boolean; onConfirm: () => void; onClose: () => void }) {
  const { project, go } = useApp();
  const ref = useRef<HTMLButtonElement>(null);
  // At once on render, not after paint: an Escape pressed right away still closes it.
  useLayoutEffect(() => {
    ref.current?.focus();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  const slug = detail.state.slug;
  const steps = project.flow.steps;
  const i = steps.findIndex((x) => x.id === step);
  const s = steps[i]!;
  const st = detail.state.steps.find((x) => x.id === step) ?? { id: step, role: s.role, status: "todo" as const };
  const next = steps.slice(i + 1).find((x, k) => detail.state.steps[i + 1 + k]?.status !== "skipped");
  const time = detail.state.times.find((t) => t.step === step);
  // What the sign-off passes on: the questions that were to be settled before the step it lets start.
  const due = next ? dueBy(detail, steps, next.id) : [];
  const text = STEP[step];
  const docs = new Map(detail.documents.map((d) => [d.path, d]));
  // Every change of the feature's branch in each team repository that ran the step, while it is not merged.
  const compares = s.in && s.in !== "specs"
    ? (s.in === "contract" && detail.state.contractTeam ? [detail.state.contractTeam] : detail.state.teams.map((t) => t.id)).flatMap((id) => {
        const t = detail.state.teams.find((x) => x.id === id);
        const repo = project.teams.find((x) => x.id === id)?.repo;
        return t?.source === "hub-state" && repo && t.snapshot?.mr?.state !== "merged" ? [[id, hostCompareUrl(project, repo, "main", `feat/${slug}`)] as const] : [];
      })
    : [];
  const open = (doc: string) => {
    onClose();
    go(`/features/${slug}/documents`, { doc });
  };
  return (
    <div id="dlg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="dlg" role="dialog" aria-modal="true" aria-labelledby="review-h" id="signoff-review" onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onClose())}>
        <div class="sheet-top">
          <span class="k">Review before you sign off</span>
          <button type="button" class="btn sm" onClick={onClose}>
            Close ✕
          </button>
        </div>
        <div class="fhead">
          <h2 class="dlg-h" id="review-h">
            Sign off {step} of {detail.summary.title}
          </h2>
          {s.gate && (
            <p>
              <b>You approve:</b> {s.gate.text}.
            </p>
          )}
        </div>
        <div class="kv">
          {text && (
            <>
              <span class="k">Step</span>
              <span>{text.title}</span>
            </>
          )}
          {st.by && (
            <>
              <span class="k">Done by</span>
              <span>
                {personName(project, st.by)}
                {time?.finished ? `, ${time.finished.slice(0, 10)}` : ""}
              </span>
            </>
          )}
          {st.reason && (
            <>
              <span class="k">Note</span>
              <span id="review-note">{st.reason}</span>
            </>
          )}
        </div>
        {text && text.files.length > 0 && (
          <div>
            <span class="k">What to read</span>
            <ul class="reviewdocs" id="review-docs">
              {text.files.flatMap((f) => {
                // In product-specs: each document the file names (contracts/* is the whole folder), read on the site.
                const inSpecs = docsFor(detail, f);
                if (inSpecs.length)
                  return inSpecs.map((p) => {
                    const d = docs.get(p)!;
                    return (
                      <li key={p} data-review-doc={p}>
                        <code>{p}</code>
                        <Pill kind={SIGNED[d.signoff]![0]}>{SIGNED[d.signoff]![1]}</Pill>
                        <button type="button" class="linkbtn" onClick={() => open(p)}>
                          Read it
                        </button>
                        {d.changes && <DocChanges changes={d.changes} />}
                      </li>
                    );
                  });
                const d = docs.get(f);
                const links = teamFileLinks(project, detail, s, st, f);
                return (
                  <li key={f} data-review-doc={f}>
                    <code>{f}</code>
                    {d ? (
                      <>
                        <Pill kind={SIGNED[d.signoff]![0]}>{SIGNED[d.signoff]![1]}</Pill>
                        <button type="button" class="linkbtn" onClick={() => open(f)}>
                          Read it
                        </button>
                        {d.changes && <DocChanges changes={d.changes} />}
                      </>
                    ) : links.length ? (
                      links.map(([team, url]) => (
                        <a key={team} href={url} target="_blank" rel="noopener noreferrer">
                          {links.length > 1 ? `${team} ` : ""}on the host ↗
                        </a>
                      ))
                    ) : (
                      <span class="muted">{f.includes(" ## ") ? "not used in this feature" : f.endsWith("/") || f.includes("<") ? "shown on the QA tab" : "not published yet"}</span>
                    )}
                  </li>
                );
              })}
            </ul>
            {compares.map(([team, url]) => (
              <p key={team}>
                <a href={url} target="_blank" rel="noopener noreferrer" data-review-compare={team}>
                  Every change on feat/{slug} in {project.teams.find((t) => t.id === team)?.name ?? team} ↗
                </a>
              </p>
            ))}
          </div>
        )}
        {/* At screens, the design itself: what the sign-off approves is screens.md with these snapshots. */}
        {text?.files.includes("screens.md") && detail.design && <DesignCard detail={detail} compact />}
        {s.role === "dev" && !!detail.state.redCi?.length && (
          <div class="caution" id="review-red">
            <p>
              <b>The latest pipeline of {detail.state.redCi.map((x) => project.teams.find((t) => t.id === x.team)?.name ?? x.team).join(" and ")} is red.</b> The tests that pass on a laptop fail there. Read the log before you sign.
            </p>
          </div>
        )}
        {next && due.length > 0 && (
          <div class="caution" id="review-due">
            <p>
              <b>
                Open before {next.id}: {due.length} question{due.length === 1 ? "" : "s"}
              </b>
              . Your sign-off lets {next.id} start with {due.length === 1 ? "it" : "them"} still open.
            </p>
            <ul class="findings">
              {due.map((q, k) => (
                <li key={k}>
                  <InlineText text={q.text} />
                  {q.owner ? <span class="muted"> · owner: {q.owner}</span> : null}
                  {q.overdue ? <> <Pill kind="bad">overdue</Pill></> : null}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p class="muted">
          Your sign-off is saved in signoffs.yaml through a merge request in your name, and merges by itself when hub-guard passes.
          {next && step === detail.state.current ? ` Then ${next.id} can start.` : ""} If something has to change, close this and use Return instead.
        </p>
        <div class="row">
          <button type="button" class="btn pri" id="signoff-confirm" ref={ref} disabled={busy} onClick={onConfirm}>
            {busy ? "Saving…" : "Sign off"}
          </button>
          <button type="button" class="btn" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/** What a person signs again: each changed place as it was and as it is now, so they do not reread the document. */
function DocChanges({ changes }: { changes: NonNullable<FeatureDetail["documents"][number]["changes"]> }) {
  const { project } = useApp();
  return (
    <div class="specdiff" id="doc-changes">
      <p>
        <b>
          {changes.total} change{changes.total === 1 ? "" : "s"}
        </b>{" "}
        since {personName(project, changes.user)} signed it on {changes.at.slice(0, 10)}
      </p>
      {changes.lines.map((c, i) => (
        <div class="sd-change" key={i}>
          {!c.was ? <Pill kind="ok">added</Pill> : !c.now ? <Pill kind="bad">removed</Pill> : null}
          {c.was && (
            <p class="sd-was">
              <span class="k">Was</span> <InlineText text={c.was} />
            </p>
          )}
          {c.now && (
            <p class="sd-now">
              <span class="k">Now</span> <InlineText text={c.now} />
            </p>
          )}
        </div>
      ))}
      {changes.total > changes.lines.length && <p class="muted">And {changes.total - changes.lines.length} more: read the document.</p>}
    </div>
  );
}
