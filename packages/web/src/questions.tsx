// Open questions of a feature: spec.md's "Open questions" (the PO answers them here, saved in spec.md through a merge
// request) and the open items of each team's sad.md risks table (a developer of the team settles them here, pushed to
// feat/<slug> of the team's repository). Each says who owns it and the step it must be settled before, and turns red
// once that step has started.

import { useState } from "preact/hooks";
import { api, type FeatureDetail, type OpenQuestion } from "./api.ts";
import { answersFor } from "./answer-match.ts";
import { hubCmd } from "./text.ts";
import { PendingList, useAction, usePending } from "./saves.tsx";
import { Info, InlineText, hostFileUrl, personName, Pill, useApp } from "./ui.tsx";

/** Where a group of questions comes from, with a link to read it, and who settles them. */
function Source({ detail, from, file = "sad.md" }: { detail: FeatureDetail; from: string; file?: string }) {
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
      <b>
        {team?.name ?? from}'s {file === "sad.md" ? "design" : "contract"}
      </b>{" "}
      {team?.repo ? (
        <a class="muted" href={hostFileUrl(project, team.repo, ref, `docs/features/${detail.state.slug}/${file}`)} target="_blank" rel="noopener noreferrer">
          {file === "sad.md" ? "sad.md, risks" : `${file.split("/").pop()}, open questions`} ↗
        </a>
      ) : (
        <span class="muted">{file}</span>
      )}{" "}
      <span class="muted">· a developer of the team settles them here, or in its repository</span>
    </span>
  );
}

/**
 * The open questions that were to be settled before a step: due before it, or before an earlier step and still open
 * (questionsDueBy in packages/core/src/next.ts).
 */
export function dueBy(detail: FeatureDetail, steps: { id: string }[], stepId: string): OpenQuestion[] {
  const at = (id: string) => steps.findIndex((s) => s.id === id);
  const i = at(stepId);
  return i < 0 ? [] : detail.state.questions.filter((q) => q.open && !!q.before && at(q.before) >= 0 && at(q.before) <= i);
}

/** The open questions this person is to settle: those that name them, and the spec's for the PO when nobody is named. */
export const asksMe = (me: { user: string; roles: string[] }) => (q: OpenQuestion) => q.open && (q.user === me.user || (q.from === "spec" && !q.user && me.roles.includes("po")));

/** Many questions in one line: how many are overdue, and how many each person answers. */
export function whoAnswers(list: OpenQuestion[], name: (user: string) => string): string {
  const late = list.filter((q) => q.overdue).length;
  const by = new Map<string, number>();
  for (const q of list) {
    const who = q.user ? name(q.user) : "nobody told";
    by.set(who, (by.get(who) ?? 0) + 1);
  }
  const people = [...by].sort(([a], [b]) => Number(a === "nobody told") - Number(b === "nobody told")).map(([who, n]) => `${who} ${n}`);
  return [...(late ? [`${late} overdue`] : []), people.join(", ")].join(" · ");
}

/** Before a step starts: how many questions it would build on as they stand, with the way to settle them. */
export function DueWarning({ detail, step, open }: { detail: FeatureDetail; step: string; open?: (path: string) => void }) {
  const { project, go } = useApp();
  const due = dueBy(detail, project.flow.steps, step);
  if (!due.length) return null;
  const late = due.filter((q) => q.overdue).length;
  return (
    <div class="caution" data-due={step}>
      <p>
        <b>
          {due.length} open question{due.length === 1 ? " was" : "s were"} to be settled before {step}
        </b>
        {late ? `, ${late} overdue` : ""}. The stage would build on {due.length === 1 ? "it as it stands" : "them as they stand"}: settle {due.length === 1 ? "it" : "them"} first, or go on knowingly.
      </p>
      <button type="button" class="linkbtn line" onClick={() => (open ?? go)(`/features/${detail.state.slug}/questions`)}>
        Open the questions
      </button>
    </div>
  );
}

/** Items this browser settled, until the team's pipeline publishes a snapshot made after them. */
type Settled = { team: string; text: string; at: string };
const settledKey = (slug: string) => `hub-settled:${slug}`;
function settledOf(slug: string): Settled[] {
  try {
    return (JSON.parse(localStorage.getItem(settledKey(slug)) ?? "[]") as Settled[]).filter((x) => x && typeof x.text === "string");
  } catch {
    return [];
  }
}
function keepSettled(slug: string, list: Settled[]) {
  try {
    localStorage.setItem(settledKey(slug), JSON.stringify(list));
  } catch {
    // Storage blocked: the item shows as open until the pipeline publishes, which is still true.
  }
}

/** A developer of the team settles an item of its sad.md: the outcome, and whether the row stays, marked settled. */
function Settle({ detail, q }: { detail: FeatureDetail; q: OpenQuestion }) {
  const { me, session, project, assistant } = useApp();
  const slug = detail.state.slug;
  const team = project.teams.find((t) => t.id === q.from);
  const published = detail.state.teams.find((t) => t.id === q.from)?.snapshot?.generated_at ?? "";
  const [sent, setSent] = useState(() => settledOf(slug).find((x) => x.team === q.from && x.text === q.text && x.at > published));
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState("");
  const [remove, setRemove] = useState(false);
  // Once the tasks are split, an answer that asks for work has to reach them: the person says which it is.
  const split = (detail.state.teams.find((t) => t.id === q.from)?.snapshot?.tasks?.length ?? 0) > 0;
  const [work, setWork] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const id = `settle-${q.from}-${detail.state.questions.indexOf(q)}`;
  if (sent) return <span class="muted small" data-settled="waiting">Settled by you: waiting for the {team?.name ?? q.from} pipeline to publish it, usually a minute or two.</span>;
  // Only the spec's answers this item is about: a team's design often repeats a spec question as its own item.
  const answers = answersFor(q.text, detail.state.questions.filter((x) => x.from === "spec" && !x.open));
  const send = async () => {
    setBusy(true);
    setProblem("");
    const r = await api.settle(session.demo ? me.user : undefined, { slug, team: q.from, text: q.text, outcome, ...(work ? { work: true } : remove ? { remove: true } : {}) });
    setBusy(false);
    if (!r.ok) return setProblem(r.error);
    const mark = { team: q.from, text: q.text, at: r.at };
    keepSettled(slug, [...settledOf(slug).filter((x) => x.at > published), mark]);
    setSent(mark);
  };
  return (
    <div>
      <button type="button" class="btn sm" data-settle={q.text} aria-expanded={open} onClick={() => setOpen(!open)}>
        Settle…
      </button>
      {open && (
        <div class="returnform">
          <label class="k" for={id}>
            The outcome
          </label>
          <textarea id={id} value={outcome} onInput={(e) => setOutcome((e.target as HTMLTextAreaElement).value)} placeholder="What was decided, by whom, for example: confirmed by the email service owner, resends carry the delivery key" />
          {answers.map((a) => (
            <div class="specanswer" key={a.n} data-spec-answer={a.n}>
              <span class="muted small">The spec answered this, in its question {a.n}:</span>
              <span>{a.answer}</span>
              <button type="button" class="btn sm" onClick={() => setOutcome(`Answered in the spec: ${a.answer}`)}>
                Use this answer
              </button>
            </div>
          ))}
          {split && (
            <fieldset class="settlehow" data-after-tasks={q.from}>
              <legend class="k">The {team?.name ?? q.from} tasks are split already. Does this answer ask for work?</legend>
              <label>
                <input type="radio" name={`${id}-work`} data-work="no" checked={work === false} onChange={() => setWork(false)} /> No, what is built or planned stays as it is
              </label>
              <label>
                <input type="radio" name={`${id}-work`} data-work="yes" checked={work === true} onChange={() => (setWork(true), setRemove(false))} /> Yes, it needs a task: the team's lead gets the tasks to recheck, with <code>{hubCmd(assistant, "run", `tasks ${slug}`)}</code>
              </label>
            </fieldset>
          )}
          <fieldset class="settlehow" disabled={work === true}>
            <label>
              <input type="radio" name={`${id}-how`} checked={!remove} onChange={() => setRemove(false)} /> Keep the row, marked settled with this outcome
            </label>
            <label>
              <input type="radio" name={`${id}-how`} checked={remove} onChange={() => setRemove(true)} /> Remove the row: it no longer applies
            </label>
          </fieldset>
          <div class="row">
            <button type="button" class="btn pri" data-send-settle={q.text} disabled={!outcome.trim() || busy || (split && work === null)} onClick={() => void send()}>
              Save to feat/{slug}
            </button>
            <span class="reason">{busy ? "Pushing…" : split && work === null && outcome.trim() ? "Say whether it asks for work." : `Pushed to feat/${slug} in your name.`} <Info label="What is saved">It changes this row of sad.md in {team?.name ?? q.from}'s repository. If it changes a decision, update its ADR through the assistant too.</Info></span>
          </div>
          {problem && (
            <div class="problem" role="alert">
              <p>{problem}</p>
            </div>
          )}
        </div>
      )}
    </div>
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
export function QuestionsCard({ detail, only, title = "Open questions", fold = false }: { detail: FeatureDetail; only?: (q: OpenQuestion) => boolean; title?: string; /** More than two are one line that opens, so what the page is for stays in view. */ fold?: boolean }) {
  const { me, project } = useApp();
  const all = detail.state.questions.filter((q) => (only ? only(q) : true));
  const open = all.filter((q) => q.open);
  const answered = all.filter((q) => !q.open);
  if (!open.length && (only || !answered.length)) return null;
  // The PO keeps the spec, so the PO answers its questions; the admin may too.
  const answers = me.roles.includes("po") || me.roles.includes("admin");
  // A developer of the team settles its design's items, in its repository.
  const settles = (team: string) => me.roles.includes("dev") && me.team === team;
  const teamName = (id: string) => project.teams.find((t) => t.id === id)?.name ?? id;
  const stepName = (id: string | undefined) => (id ? `${id} (step ${project.flow.steps.findIndex((s) => s.id === id) + 1})` : "");
  // One group per source, the spec first, so each question is read with where it is settled.
  // A team's design and its contract's report are two places, so two groups.
  const where = (q: OpenQuestion) => (q.from === "spec" ? "spec" : `${q.from}|${q.file ?? "sad.md"}`);
  const sources = [...new Set(open.map(where))].sort((x, y) => (x === "spec" ? -1 : y === "spec" ? 1 : x.localeCompare(y)));
  const item = (q: OpenQuestion) => {
    const i = open.indexOf(q);
    const state = q.overdue ? "bad" : q.before ? "warn" : "mute";
    return (
      <li key={`${q.from}-${q.n ?? i}`} class={`qitem ${state}`} data-question={q.from === "spec" ? `spec:${q.n}` : `${q.from}:${i}`}>
        <span class="qtext"><InlineText text={q.text} /></span>
        <span class="row">
          {q.overdue ? <Pill kind="bad">overdue: {q.before} has started</Pill> : q.before ? <Pill kind="warn">before {stepName(q.before)}</Pill> : q.due ? <Pill kind="mute">{q.due}</Pill> : null}
          {q.owner && <span class="muted">owner: {q.owner}</span>}
        </span>
        {q.from === "spec" && answers && <Answer slug={detail.state.slug} q={q} />}
        {q.from !== "spec" && settles(q.from) && <Settle detail={detail} q={q} />}
        {q.from !== "spec" && q.owner && !q.user && <span class="muted small">Nobody here is told about it: {q.owner} is not a person in roles.yaml. The {teamName(q.from)} team settles it once it is decided.</span>}
      </li>
    );
  };
  const groups = sources.map((key) => {
    const [from, file] = key.split("|") as [string, string | undefined];
    return (
      <section class="qgroup" key={key} data-qsource={from} {...(file ? { "data-qfile": file } : {})}>
        <Source detail={detail} from={from} {...(file ? { file } : {})} />
        <ul class="qlist">{open.filter((q) => where(q) === key).map(item)}</ul>
      </section>
    );
  });
  return (
    <div class="card questions" id="open-questions">
      <span class="k">
        {title} · {open.length} open
      </span>
      {fold && open.length > 2 ? (
        <details class="more" id="questions-fold">
          <summary>{whoAnswers(open, (u) => personName(project, u))}</summary>
          {groups}
        </details>
      ) : (
        groups
      )}
      {!only && answered.length > 0 && (
        <details class="more">
          <summary>{answered.length} answered</summary>
          <ul class="qlist">
            {answered.map((q) => (
              <li key={`a-${q.n}`} class="qitem done">
                <span class="qtext"><InlineText text={q.text} /></span>
                {q.answer && <span class="muted">Answer: {q.answer}</span>}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
