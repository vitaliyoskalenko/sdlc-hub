// Open questions of a feature: spec.md's "Open questions" (the PO answers them here, saved in spec.md through a merge
// request) and the open items of each team's sad.md risks table (settled in that repository; read here). Each says
// who owns it and the step it must be settled before, and turns red once that step has started.

import { useState } from "preact/hooks";
import type { FeatureDetail, OpenQuestion } from "./api.ts";
import { PendingList, useAction, usePending } from "./saves.tsx";
import { hostFileUrl, Pill, useApp } from "./ui.tsx";

/** Where a group of questions comes from, with a link to read it, and who settles them. */
function Source({ detail, from }: { detail: FeatureDetail; from: string }) {
  const { project } = useApp();
  if (from === "spec")
    return (
      <span class="qsrc">
        <b>The spec</b> <span class="muted">spec.md, Open questions · the PO answers them here</span>
      </span>
    );
  const team = project.teams.find((t) => t.id === from);
  const t = detail.state.teams.find((x) => x.id === from);
  const ref = t?.snapshot?.mr?.state === "merged" ? "main" : `feat/${detail.state.slug}`;
  return (
    <span class="qsrc">
      <b>{team?.name ?? from}'s design</b>{" "}
      {team?.repo ? (
        <a class="muted" href={hostFileUrl(project, team.repo, ref, `docs/features/${detail.state.slug}/sad.md`)} target="_blank" rel="noopener noreferrer">
          sad.md, risks ↗
        </a>
      ) : (
        <span class="muted">sad.md, risks</span>
      )}{" "}
      <span class="muted">· settled there, by each item's owner</span>
    </span>
  );
}

function Answer({ slug, q }: { slug: string; q: OpenQuestion }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const { run, busy, problem } = useAction();
  const pending = usePending(slug, "answer").filter((s) => s.meta?.["n"] === String(q.n));
  if (pending.length) return <PendingList saves={pending} />;
  return (
    <div>
      <button type="button" class="btn sm" data-answer={q.n} aria-expanded={open} onClick={() => setOpen(!open)}>
        Answer…
      </button>
      {open && (
        <div class="returnform">
          <label class="k" for={`answer-${q.n}`}>
            The answer
          </label>
          <textarea id={`answer-${q.n}`} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} placeholder="For example: per product, on its total available stock" />
          <div class="row">
            <button type="button" class="btn pri" data-send-answer={q.n} disabled={!text.trim() || busy} onClick={() => void run("answer", { slug, n: q.n, answer: text }).then((ok) => ok && setOpen(false))}>
              Save the answer in the spec
            </button>
            <span class="reason">It closes the question in spec.md through a merge request. If the answer changes a criterion, change the criterion too.</span>
          </div>
        </div>
      )}
      {problem}
    </div>
  );
}

/** The feature's open questions; only: a subset (a step's, or one person's). */
export function QuestionsCard({ detail, only, title = "Open questions" }: { detail: FeatureDetail; only?: (q: OpenQuestion) => boolean; title?: string }) {
  const { me, project } = useApp();
  const all = detail.state.questions.filter((q) => (only ? only(q) : true));
  const open = all.filter((q) => q.open);
  const answered = all.filter((q) => !q.open);
  if (!open.length && (only || !answered.length)) return null;
  // The PO keeps the spec, so the PO answers its questions; the admin may too.
  const answers = me.roles.includes("po") || me.roles.includes("admin");
  const stepName = (id: string | undefined) => (id ? `${id} (step ${project.flow.steps.findIndex((s) => s.id === id) + 1})` : "");
  // One group per source, the spec first, so each question is read with where it is settled.
  const sources = [...new Set(open.map((q) => q.from))].sort((x, y) => (x === "spec" ? -1 : y === "spec" ? 1 : x.localeCompare(y)));
  const item = (q: OpenQuestion) => {
    const i = open.indexOf(q);
    const state = q.overdue ? "bad" : q.before ? "warn" : "mute";
    return (
      <li key={`${q.from}-${q.n ?? i}`} class={`qitem ${state}`} data-question={q.from === "spec" ? `spec:${q.n}` : `${q.from}:${i}`}>
        <span class="qtext">{q.text}</span>
        <span class="row">
          {q.overdue ? <Pill kind="bad">overdue: {q.before} has started</Pill> : q.before ? <Pill kind="warn">before {stepName(q.before)}</Pill> : q.due ? <Pill kind="mute">{q.due}</Pill> : null}
          {q.owner && <span class="muted">owner: {q.owner}</span>}
        </span>
        {q.from === "spec" && answers && <Answer slug={detail.state.slug} q={q} />}
      </li>
    );
  };
  return (
    <div class="card questions" id="open-questions">
      <span class="k">
        {title} · {open.length} open
      </span>
      {sources.map((from) => (
        <section class="qgroup" key={from} data-qsource={from}>
          <Source detail={detail} from={from} />
          <ul class="qlist">{open.filter((q) => q.from === from).map(item)}</ul>
        </section>
      ))}
      {!only && answered.length > 0 && (
        <details class="more">
          <summary>{answered.length} answered</summary>
          <ul class="qlist">
            {answered.map((q) => (
              <li key={`a-${q.n}`} class="qitem done">
                <span class="qtext">{q.text}</span>
                {q.answer && <span class="muted">Answer: {q.answer}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
