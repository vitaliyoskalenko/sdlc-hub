// The test cases on a feature's QA tab: what is checked for each criterion, added by hand or with the assistant.

import { useState } from "preact/hooks";
import type { FeatureDetail, TestCase } from "./api.ts";
import { PendingList, useAction, usePending } from "./saves.tsx";
import { hubCmd } from "./text.ts";
import { Cmd, Dialog, Info, personName, Pill, useApp } from "./ui.tsx";

type Draft = { title: string; ac: string; on: string[]; steps: string; expect: string; run: "person" | "autotest"; test: string; from: string };
const draftOf = (c?: TestCase): Draft => ({ title: c?.title ?? "", ac: c?.ac ?? "", on: c?.on ?? [], steps: c?.steps ?? "", expect: c?.expect ?? "", run: c?.run ?? "person", test: c?.test ?? "", from: c?.from ?? "" });

/** The tests of the latest CI run of each repository that name one of these numbers (TC-0001 or AC-01), each once. */
export function testsOf(detail: FeatureDetail, ids: string[]) {
  const newest = new Map<string, FeatureDetail["state"]["testRuns"][number]>();
  for (const r of detail.state.testRuns) if (r.source === "ci" && !(newest.get(r.team)?.at! > r.at)) newest.set(r.team, r);
  const names = ids.map((id) => new RegExp(`\\b${id}\\b`));
  return [...newest.values()].flatMap((r) => r.tests ?? []).filter((t) => names.some((n) => n.test(t.name)));
}

export function CaseDialog({ detail, was, ac, close }: { detail: FeatureDetail; was?: TestCase; /** The criterion of a new case. */ ac?: string; close: () => void }) {
  const { me, project, savesEnabled } = useApp();
  const { run, busy, problem } = useAction();
  const [f, setF] = useState<Draft>(was || !ac ? draftOf(was) : { ...draftOf(), ac });
  const slug = detail.state.slug;
  const { matrix } = detail.qa;
  const qa = me.roles.includes("qa") || me.roles.includes("admin");
  const why = !savesEnabled ? "This checkout has no remote to save to." : !f.title.trim() ? "Write what you check." : !f.expect.trim() ? "Write what must happen." : "";
  const body = { title: f.title, expect: f.expect, run: f.run, ...(f.ac ? { ac: f.ac } : {}), ...(f.on.length ? { on: f.on } : {}), ...(f.steps.trim() ? { steps: f.steps } : {}), ...(f.run === "autotest" && f.test.trim() ? { test: f.test } : {}), ...(f.from ? { from: f.from } : {}) };
  const save = (more: boolean) => void run("cases", { slug, ...(was ? { id: was.id, edit: body } : { add: [body] }) }).then((ok) => ok && (more ? setF({ ...draftOf(), ac: f.ac, on: f.on, run: f.run }) : close()));
  return (
    <Dialog id="case-dialog" title={was ? `${was.id}` : "Add a test case"} close={close}>
      <fieldset class="fld full" disabled={!qa || busy}>
        <label class="fld full">
          <span>What do you check?</span>
          <input type="text" id="tc-title" maxLength={200} value={f.title} onInput={(e) => setF({ ...f, title: e.currentTarget.value })} />
        </label>
        <label class="fld full">
          <span>Criterion</span>
          <select id="tc-ac" value={f.ac} onChange={(e) => setF({ ...f, ac: e.currentTarget.value })}>
            <option value="">None yet</option>
            {matrix.criteria.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id} {c.text.slice(0, 70)}
              </option>
            ))}
          </select>
        </label>
        <label class="fld full">
          <span>Steps</span>
          <textarea id="tc-steps" rows={3} placeholder={"1. Sign out\n2. Open the order"} value={f.steps} onInput={(e) => setF({ ...f, steps: e.currentTarget.value })} />
        </label>
        <label class="fld full">
          <span>What must happen</span>
          <textarea id="tc-expect" rows={2} value={f.expect} onInput={(e) => setF({ ...f, expect: e.currentTarget.value })} />
        </label>
        <label class="fld full">
          <span>Who runs it</span>
          <select id="tc-run" value={f.run} onChange={(e) => setF({ ...f, run: e.currentTarget.value as Draft["run"] })}>
            <option value="person">A person</option>
            <option value="autotest">An autotest</option>
          </select>
        </label>
        {f.run === "autotest" && (
          <label class="fld full">
            <span>The autotest, when it is written</span>
            <input type="text" id="tc-test" maxLength={300} value={f.test} placeholder="tests/orders/unread.spec.ts, or its address" onInput={(e) => setF({ ...f, test: e.currentTarget.value })} />
          </label>
        )}
        <details class="more" open={!!f.on.length || !!f.from}>
          <summary>More</summary>
          <div class="stack">
            <div class="checks">
              {matrix.platforms.map((p) => (
                <label key={p}>
                  <input type="checkbox" checked={f.on.includes(p)} onChange={(e) => setF({ ...f, on: e.currentTarget.checked ? [...f.on, p] : f.on.filter((x) => x !== p) })} /> {p}
                </label>
              ))}
              <span class="muted">None ticked means everywhere.</span>
            </div>
            <label class="fld full">
              <span>Comes from a bug</span>
              <select value={f.from} onChange={(e) => setF({ ...f, from: e.currentTarget.value })}>
                <option value="">No</option>
                {detail.state.bugs.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.id} {b.title}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </details>
      </fieldset>
      <div class="row">
        {qa && (
          <button type="button" class="btn pri" id="tc-save" disabled={!!why || busy} onClick={() => save(false)}>
            {busy ? "Saving…" : "Save"}
          </button>
        )}
        {qa && !was && (
          <button type="button" class="btn" disabled={!!why || busy} onClick={() => save(true)}>
            Save and add another
          </button>
        )}
        <button type="button" class="btn" onClick={close}>
          {qa ? "Cancel" : "Close"}
        </button>
        {qa && was && (
          <button type="button" class="btn" id="tc-remove" disabled={busy || !savesEnabled} onClick={() => void run("cases", { slug, id: was.id, edit: null }).then((ok) => ok && close())}>
            Remove
          </button>
        )}
        <span class="reason">{qa ? why : "QA changes the test cases."}</span>
      </div>
      {was && (
        <span class="muted">
          {personName(project, was.by)}, {was.at.slice(0, 10)}
        </span>
      )}
      {problem}
    </Dialog>
  );
}

export function Cases({ detail }: { detail: FeatureDetail }) {
  const { me, assistant } = useApp();
  const slug = detail.state.slug;
  const [open, setOpen] = useState<TestCase | "new" | null>(null);
  const [asking, setAsking] = useState(false);
  const pending = usePending(slug, "case");
  const cases = detail.cases ?? [];
  // A test whose name has the case's number gives the case its result.
  const resultOf = (id: string) => {
    const mine = testsOf(detail, [id]);
    return mine.some((t) => t.result === "failed") ? "failed" : mine.some((t) => t.result === "passed") ? "passed" : undefined;
  };
  const qa = me.roles.includes("qa") || me.roles.includes("admin");
  const bare = detail.qa.matrix.criteria.filter((c) => !cases.some((x) => x.ac === c.id));
  return (
    <section class="card flush" id="cases">
      <div class="row sp cardhead">
        <span class="muted">
          What QA checks for each criterion{" "}
          <Info label="About test cases">
            <span>By hand or with an autotest. Your check of each criterion is in the table above.</span>
            <span>Each case is a small file in the feature's folder, so it has a history.</span>
          </Info>
        </span>
        {qa && (
          <span class="row">
            <button type="button" class="btn sm" id="cases-ask" aria-expanded={asking} onClick={() => setAsking(!asking)}>
              Ask the assistant
            </button>
            <button type="button" class="btn sm" id="case-add" onClick={() => setOpen("new")}>
              Add a case
            </button>
          </span>
        )}
      </div>
      {asking && (
        <div class="limit-row" id="cases-command">
          <span>It finds what is missing. You pick what to add.</span>
          <Cmd text={hubCmd(assistant, "cases", slug)} />
        </div>
      )}
      {cases.map((c) => (
        <div class="rel-item" key={c.id} data-case={c.id}>
          <button type="button" class="linkish" onClick={() => setOpen(c)}>
            {c.title}
          </button>
          <span class="row">
            {c.from && <code>{c.from}</code>}
            {c.ac ? <code>{c.ac}</code> : <span class="muted">no criterion</span>}
            <span class="muted">{c.on?.join(", ") ?? "everywhere"}</span>
            {c.run === "person" ? <Pill kind="mute">By hand</Pill> : resultOf(c.id) ? <Pill kind={resultOf(c.id) === "failed" ? "bad" : "ok"}>{`Autotest ${resultOf(c.id)}`}</Pill> : c.test ? <Pill kind="ok">Autotest</Pill> : <Pill kind="warn">To write</Pill>}
          </span>
        </div>
      ))}
      {detail.qa.matrix.criteria.length > 0 && (
        <p class="limit-row muted" id="cases-bare">
          {!cases.length ? "No case yet." : bare.length ? `No case yet for ${bare.map((c) => c.id).join(", ")}.` : "Every criterion has a case."}
        </p>
      )}
      {pending.length > 0 && (
        <div class="limit-row">
          <PendingList saves={pending} />
        </div>
      )}
      {open && <CaseDialog detail={detail} {...(open === "new" ? {} : { was: open })} close={() => setOpen(null)} />}
    </section>
  );
}
