// The Release screen of a feature: the way to production as steps, from the staging smoke check to the watch period.
// The step that is on now is open; any other opens with a click. Ops records the smoke check, ticks the checklist and sets the rollout; the PO
// accepts; the PM gives the go or the no-go. Each change is a merge request in the person's name.

import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { FeatureDetail } from "./api.ts";
import { PendingList, SignoffBox, useAction, usePending } from "./saves.tsx";
import { FeatureTeams } from "./teamrelease.tsx";
import { Info, Link, personName, Pill, teamName, useApp } from "./ui.tsx";

const STAGES = [0, 10, 25, 50, 100];
const day = (iso: string) => iso.slice(0, 10);

export function Release({ detail }: { detail: FeatureDetail }) {
  const { me, project } = useApp();
  const slug = detail.state.slug;
  const r = detail.release;
  const ops = me.roles.includes("ops");
  const pm = me.roles.includes("pm");
  const { run, busy, problem } = useAction();
  const pending = usePending(slug, "release");
  const [item, setItem] = useState("");
  const [adding, setAdding] = useState(false);
  const [whyNot, setWhyNot] = useState<string | null>(null);
  const [versions, setVersions] = useState<Record<string, string>>({});
  // Ticks, new items and versions wait here until Ops saves them, all in one merge request. They stay until main has
  // them, so a save that did not merge can be made again.
  const [want, setWant] = useState<Record<string, boolean>>({});
  const [added, setAdded] = useState<string[]>([]);
  useEffect(() => {
    setWant((w) => Object.fromEntries(Object.entries(w).filter(([k, v]) => r.checklist.find((c) => c.item === k)?.done !== v)));
    setAdded((a) => a.filter((x) => !r.checklist.some((c) => c.item === x)));
  }, [r.checklist.map((c) => `${c.item}:${c.done}`).join("|")]);
  const st = (id: string) => detail.state.steps.find((s) => s.id === id);
  const owner = (id: string) => detail.awaiting.includes(id) && (st(id)?.signers ?? st(id)?.waitingOn ?? []).includes(me.user);
  const edit = (e: object) => void run("release", { slug, edit: e });
  const left = r.watchEnds ? Math.ceil((Date.parse(r.watchEnds) - Date.parse(r.now)) / 86_400_000) : null;
  // One change to release.yaml at a time: a second one would conflict with the first until it merges.
  const waiting = pending.some((p) => p.state === "pending");
  const opsOnly = ops ? (waiting ? "Waiting for your last change to merge." : "") : "Only Ops changes this.";
  const wait = busy || waiting;
  // The PO's own part of accept: it counts until a later return of the feature.
  const decisions = detail.qa.decisions;
  const po = decisions.findLastIndex((d) => d.step === "accept");
  const accepted = st("accept")?.status === "done" || (po >= 0 && decisions[po]!.decision !== "return" && !decisions.slice(po + 1).some((d) => d.decision === "return"));
  const released = st("release")?.status === "done";
  const items = [...r.checklist, ...added.map((x) => ({ item: x, done: false, user: undefined, at: undefined }))];
  const typedOf = (team: string) => (versions[team] ?? r.versions?.[team] ?? "").trim();
  const changes = [
    ...added.map((x) => ({ kind: "add-item", item: x })),
    ...Object.entries(want).map(([k, done]) => ({ kind: "check", item: k, done })),
    ...detail.state.teams.flatMap((t) => (typedOf(t.id) !== (r.versions?.[t.id] ?? "") ? [{ kind: "version", team: t.id, value: typedOf(t.id) }] : [])),
  ];
  // A new item that is ticked already is one change to the person.
  const count = changes.length - added.filter((x) => x in want).length;
  const tick = (k: string, done: boolean) => setWant(({ [k]: _was, ...rest }) => ((r.checklist.find((c) => c.item === k)?.done ?? false) === done ? rest : { ...rest, [k]: done }));
  const byTeam = !!detail.teamReleases;
  const undo = () => (setWant({}), setAdded([]), setVersions({}));

  const stage = r.rollout?.stage ?? 0;
  const ticked = items.filter((c) => c.done).length;
  const watched = released || (!!r.watchEnds && left !== null && left <= 0);
  const out = byTeam ? detail.teamReleases!.length > 0 && detail.teamReleases!.every((t) => (t.release?.stage ?? 0) >= 100) : stage >= 100;
  const qaDone = st("qa-final")?.status === "done";
  const retest = detail.state.bugs.filter((b) => b.status === "retest").map((b) => b.id);
  const unfixed = detail.state.bugs.filter((b) => b.status === "open" || b.status === "fixing").map((b) => b.id);
  /** Who does a step: the people it waits for, else everyone of the role, two at most. */
  const who = (role: string, id?: string) => {
    const named = id ? (st(id)?.signers ?? st(id)?.waitingOn ?? []) : [];
    const users = named.length ? named : project.people.filter((p) => p.roles.includes(role)).map((p) => p.user);
    return users.length > 2 ? project.people.find((p) => p.user === users[0])?.name + ` and ${users.length - 1} more` : users.map((u) => personName(project, u)).join(", ");
  };
  const smoke = r.staging?.smoke;
  const done = {
    staging: smoke === "passed",
    qa: qaDone,
    accept: accepted,
    go: r.go?.value === "go",
    prod: released || (items.length > 0 && ticked === items.length),
    out: released || out,
    watch: watched,
  };
  const order = ["staging", "qa", "accept", "go", "prod", "out", "watch"] as const;
  const now = released ? undefined : order.find((k) => !done[k]);
  const step = (key: (typeof order)[number], title: string, people: string, note: ComponentChildren, body: ComponentChildren) => (
    <Step key={key} id={key} n={order.indexOf(key) + 1} title={title} who={people} note={note} state={done[key] ? "done" : key === now ? "now" : "later"}>
      {body}
    </Step>
  );
  const smokeButton = (value: "passed" | "failed", label: string) => (
    <button type="button" class={`btn big${value === "passed" ? " pri" : ""}`} data-smoke={value} disabled={!ops || wait || smoke === value} onClick={() => edit({ kind: "smoke", value })}>
      {label}
    </button>
  );

  return (
    <div class="stack" id="release">
      <div class="row sp">
        <h2 class="big">The way to production</h2>
        {!byTeam && !released && (
          <span id="by-team">
            <Link to="/releases">Ship it with other features</Link>{" "}
            <Info label="The two ways">In a team's release it has a version, release notes and its own rollout for each team. Without one, Ops records one rollout for the whole feature here.</Info>
          </span>
        )}
      </div>
      {problem}
      <PendingList saves={pending} />

      <ol class="rsteps">
        {step(
          "staging",
          "Staging works",
          who("ops"),
          smoke === "failed" ? <span class="bad-text">Broken</span> : smoke === "passed" && r.staging?.at ? day(r.staging.at) : "",
          <div id="staging" class="stack">
            <p>{smoke === "passed" ? `The quick check passed on every client${r.staging?.at ? `, ${day(r.staging.at)}` : ""}.` : smoke === "failed" ? "The quick check failed. Check again after the fix." : "Open the feature on staging, on every client. Does it work?"}</p>
            <div class="row">
              {smokeButton("passed", "It works")}
              {smokeButton("failed", "It broke")}
              {opsOnly && <span class="reason">{opsOnly}</span>}
            </div>
          </div>,
        )}
        {step(
          "qa",
          qaDone ? "QA passed" : "QA checks it",
          who("qa", "qa-final"),
          "",
          <div class="row sp">
            <span>{qaDone ? "QA passed it to release." : retest.length ? `${retest.join(", ")} fixed, one more check.` : unfixed.length ? `${unfixed.join(", ")} to fix first.` : "The check, the autotests and the final check."}</span>
            <Link to={`/features/${slug}/qa`}>Open QA</Link>
          </div>,
        )}
        {step(
          "accept",
          accepted ? "Product owner accepted" : "Product owner accepts",
          who("po", "accept"),
          "",
          owner("accept") ? <SignoffBox plain slug={slug} step="accept" detail={detail} /> : <p>{accepted ? "The acceptance is recorded." : qaDone ? "The product owner looks at it on staging." : "Opens when QA passes it."}</p>,
        )}
        {step(
          "go",
          r.go?.value === "go" ? "PM said go" : "PM says go",
          r.go ? personName(project, r.go.user) : who("pm"),
          r.go?.value === "no-go" ? <span class="bad-text">No-go</span> : r.go ? day(r.go.at) : "",
          <div id="go" class="stack">
            {r.go ? (
              <p>
                <Pill kind={r.go.value === "go" ? "ok" : "bad"}>{r.go.value}</Pill> <span class="muted">{personName(project, r.go.user)}, {day(r.go.at)}</span>
                {r.go.reason && <span id="nogo-why"> {r.go.reason}</span>}
              </p>
            ) : (
              accepted && <p>Everyone before is done. Start the release?</p>
            )}
            <div class="row">
              <button type="button" class="btn pri big" data-go="go" disabled={!pm || wait || !accepted || r.go?.value === "go"} onClick={() => edit({ kind: "go", value: "go" })}>
                Go
              </button>
              <button type="button" class="btn big" data-go="no-go" disabled={!pm || wait || (r.go?.value === "no-go" && !!r.go.reason)} aria-expanded={whyNot !== null} onClick={() => setWhyNot(whyNot === null ? "" : null)}>
                No-go…
              </button>
              {!pm ? <span class="reason">Only the PM gives the go or the no-go.</span> : waiting ? <span class="reason">Waiting for your last change to merge.</span> : !accepted ? <span class="reason">The PO accepts first; a no-go can be given any time.</span> : null}
            </div>
            {whyNot !== null && !(r.go?.value === "no-go" && r.go.reason) && (
              <>
                <label class="field">
                  <span class="k">What must happen before the go?</span>
                  <textarea id="nogo-reason" value={whyNot} onInput={(e) => setWhyNot(e.currentTarget.value)} />
                </label>
                <div class="row">
                  <button type="button" class="btn pri" id="nogo-save" disabled={!whyNot.trim() || wait} onClick={() => edit({ kind: "go", value: "no-go", reason: whyNot })}>
                    Save the no-go
                  </button>
                  <span class="reason">Everyone on the feature sees it. Give the go once it is settled.</span>
                </div>
              </>
            )}
          </div>,
        )}
        {step(
          "prod",
          byTeam ? "Get it ready" : "Put it in production",
          who("ops"),
          items.length ? `${ticked} of ${items.length}` : "",
          <>
            {!byTeam && (
              <div id="versions">
                {detail.state.teams.map((t) => (
                  <label key={t.id} data-team={t.id}>
                    <span>{teamName(project, t.id)} version</span>
                    <input type="text" aria-label={`Version of ${teamName(project, t.id)}`} value={versions[t.id] ?? r.versions?.[t.id] ?? ""} placeholder={ops ? "v2.30.0" : "not recorded"} disabled={!ops || wait} onInput={(e) => setVersions({ ...versions, [t.id]: e.currentTarget.value })} />
                  </label>
                ))}
              </div>
            )}
            <ol class="checklist" id="checklist">
              {items.map((c) => (
                <li key={c.item}>
                  <label class="switch">
                    <input type="checkbox" data-item={c.item} checked={want[c.item] ?? c.done} disabled={!ops || wait || released} onChange={(e) => tick(c.item, e.currentTarget.checked)} /> {c.item}
                  </label>
                  {(c.item in want || added.includes(c.item)) && <span class="muted"> · {wait ? "saving" : "not saved yet"}</span>}
                  {c.done && c.user ? <span class="muted"> · {personName(project, c.user)}{c.at ? `, ${day(c.at)}` : ""}</span> : null}
                </li>
              ))}
            </ol>
            {released ? (
              <p class="reason" id="checklist-locked">
                Released: the checklist is the record of this release and no longer changes.
              </p>
            ) : ops ? (
              adding ? (
                <div class="row">
                  <input type="text" id="new-item" value={item} placeholder="Another item" aria-label="Another checklist item" onInput={(e) => setItem(e.currentTarget.value)} />
                  <button type="button" class="btn" id="add-item" disabled={!item.trim() || wait || items.some((c) => c.item === item.trim())} onClick={() => (setAdded([...added, item.trim()]), setItem(""), setAdding(false))}>
                    Add
                  </button>
                </div>
              ) : (
                <div>
                  <button type="button" class="linkish" id="more-item" disabled={wait} onClick={() => setAdding(true)}>
                    Add an item
                  </button>
                </div>
              )
            ) : (
              <p class="reason">Ops ticks the checklist.</p>
            )}
            {ops && (changes.length > 0 || waiting) && (
              <div class="row" id="release-bar">
                <button type="button" class="btn pri big" id="release-save" disabled={!changes.length || wait} onClick={() => edit({ kind: "batch", edits: changes })}>
                  {count ? `Save ${count} ${count === 1 ? "change" : "changes"}` : "Save"}
                </button>
                {changes.length > 0 && !wait && (
                  <button type="button" class="btn big" id="release-undo" onClick={undo}>
                    Undo
                  </button>
                )}
                {waiting && <span class="reason">Waiting for your last change to merge.</span>}
              </div>
            )}
          </>,
        )}
        {step(
          "out",
          byTeam ? "Each team ships it" : "Open it to customers",
          byTeam ? "" : who("ops"),
          byTeam ? `${detail.teamReleases!.filter((t) => (t.release?.stage ?? 0) >= 100).length} of ${detail.teamReleases!.length} live` : stage ? `${stage}%` : "",
          byTeam ? (
            <FeatureTeams detail={detail} />
          ) : (
            <div id="rollout" class="stack">
              <span>
                How many customers have it now?{" "}
                <Info label="What the hub does">The hub never starts a production job itself; it records what Ops did.</Info>
              </span>
              <span class="stages">
                {STAGES.map((s) => (
                  <button type="button" key={s} class="btn big" data-stage={s} aria-pressed={stage === s} disabled={!ops || wait || (r.go?.value !== "go" && s > stage)} onClick={() => edit({ kind: "rollout", stage: s })}>
                    {s}%
                  </button>
                ))}
              </span>
              {opsOnly ? <span class="reason">{opsOnly}</span> : r.go?.value !== "go" ? <span class="reason">Opens after the PM's go.</span> : !done.prod ? <span class="reason">{items.length - ticked} of the list before {items.length - ticked === 1 ? "is" : "are"} not done yet.</span> : null}
            </div>
          ),
        )}
        {step(
          "watch",
          `Watch it for ${r.watch?.days ?? project.flow.watchDays} days`,
          byTeam ? "" : who("ops"),
          !byTeam && r.watchEnds && !watched ? `${left} day${left === 1 ? "" : "s"} left` : "",
          <p id="watch">
            {byTeam && !released ? (
              "Starts for each team when its release is at 100%."
            ) : r.watch && r.watchEnds ? (
              left !== null && left <= 0 ? (
                <>
                  <Pill kind="ok">watch period over</Pill> {r.watch.days} days from {day(r.watch.started)}
                </>
              ) : (
                <>
                  <Pill kind="info">watching</Pill> until {day(r.watchEnds)}, {left} day{left === 1 ? "" : "s"} left. Is something wrong? QA files a bug.
                </>
              )
            ) : (
              "Starts when everyone has it."
            )}
          </p>,
        )}
      </ol>
    </div>
  );
}

/** One step of the way: open while it is on, and with a click any other time. */
function Step({ id, n, title, who, note, state, children }: { id: string; n: number; title: string; who: string; note: ComponentChildren; state: "done" | "now" | "later"; children: ComponentChildren }) {
  // What the person opened or closed stays so until the step's turn changes.
  const [flip, setFlip] = useState<{ on: string; open: boolean } | null>(null);
  const open = flip?.on === state ? flip.open : state === "now";
  return (
    <li class={`rstep is-${state}`} data-step={id} data-state={state}>
      <span class="rnum" aria-hidden="true">
        {state === "done" ? "✓" : n}
      </span>
      <div class={open ? "rbox open" : "rbox"}>
        <button type="button" class="rhead" aria-expanded={open} aria-current={state === "now" ? "step" : undefined} onClick={() => setFlip({ on: state, open: !open })}>
          <span class="rtitle">
            {title}
            <span class="sr">{state === "done" ? ", done" : state === "now" ? ", now" : ", later"}</span>
          </span>
          <span class="rwho">
            {note && <span>{note}</span>}
            {who && <span>{who}</span>}
          </span>
        </button>
        {open && <div class="stack rbody">{children}</div>}
      </div>
    </li>
  );
}
