// Open questions of a feature: spec.md's "Open questions" (the PO answers them here, saved in spec.md through a merge
// request) and the open items of each team's sad.md risks table (settled in that repository; read here). Each says
// who owns it and the step it must be settled before, and turns red once that step has started.

import { useState } from "preact/hooks";
import type { FeatureDetail, OpenQuestion } from "./api.ts";
import { PendingList, useAction, usePending } from "./saves.tsx";
import { hostFileUrl, Pill, useApp } from "./ui.tsx";

/** Where a question comes from, with a link to read it. */
function Source({ detail, q }: { detail: FeatureDetail; q: OpenQuestion }) {
  const { project } = useApp();
  if (q.from === "spec") return <span class="muted">spec.md, open questions</span>;
  const repo = project.teams.find((t) => t.id === q.from)?.repo;
  const t = detail.state.teams.find((x) => x.id === q.from);
  const ref = t?.snapshot?.mr?.state === "merged" ? "main" : `feat/${detail.state.slug}`;
  return repo ? (
    <a class="muted" href={hostFileUrl(project, repo, ref, `docs/features/${detail.state.slug}/sad.md`)} target="_blank" rel="noopener noreferrer">
      sad.md of {project.teams.find((x) => x.id === q.from)?.name ?? q.from}, risks ↗
    </a>
  ) : (
    <span class="muted">sad.md of {q.from}</span>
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
  return (
    <div class="card questions" id="open-questions">
      <span class="k">
        {title} · {open.length} open
      </span>
      <ul class="qlist">
        {open.map((q, i) => (
          <li key={`${q.from}-${q.n ?? i}`} data-question={q.from === "spec" ? `spec:${q.n}` : `${q.from}:${i}`}>
            <span>{q.text}</span>
            <span class="row">
              {q.overdue ? <Pill kind="bad">overdue: {q.before} has started</Pill> : q.before ? <Pill kind="warn">before {stepName(q.before)}</Pill> : q.due ? <Pill kind="mute">{q.due}</Pill> : null}
              {q.owner && <span class="muted">owner: {q.owner}</span>}
              <Source detail={detail} q={q} />
            </span>
            {q.from === "spec" && answers && <Answer slug={detail.state.slug} q={q} />}
            {q.from !== "spec" && <span class="muted small">Settled in the team's sad.md, by its owner.</span>}
          </li>
        ))}
      </ul>
      {!only && answered.length > 0 && (
        <details class="more">
          <summary>{answered.length} answered</summary>
          <ul class="qlist">
            {answered.map((q) => (
              <li key={`a-${q.n}`}>
                <span>{q.text}</span>
                {q.answer && <span class="muted">Answer: {q.answer}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
