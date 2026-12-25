// The Release screen of a feature: the staging smoke check, acceptance and the go or no-go, the checklist, the
// rollout and the watch period. Ops records the smoke check, ticks the checklist and sets the rollout; the PO
// accepts; the PM gives the go or the no-go. Each change is a merge request in the person's name.

import { useEffect, useState } from "preact/hooks";
import type { FeatureDetail } from "./api.ts";
import { PendingList, SignoffBox, useAction, usePending } from "./saves.tsx";
import { FeatureTeams } from "./teamrelease.tsx";
import { Info, Link, personName, Pill, StatusPill, teamName, useApp } from "./ui.tsx";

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

  return (
    <div class="stack" id="release">
      <div class="row">
        {["staging", "accept", "release"].map((id) => (
          <span class="row" key={id}>
            <code>{id}</code> {st(id) && <StatusPill status={st(id)!.status} />}
          </span>
        ))}
      </div>
      {problem}
      <PendingList saves={pending} />

      <div class="grid2">
        <div class="card" id="staging">
          <h3>Staging</h3>
          <p>
            Smoke check on every client:{" "}
            <Pill kind={r.staging?.smoke === "passed" ? "ok" : r.staging?.smoke === "failed" ? "bad" : "mute"}>{r.staging?.smoke ?? "not run"}</Pill>
            {r.staging?.at ? <span class="muted"> {day(r.staging.at)}</span> : null}
          </p>
          <div class="row">
            <button type="button" class="btn" data-smoke="passed" disabled={!ops || wait || r.staging?.smoke === "passed"} onClick={() => edit({ kind: "smoke", value: "passed" })}>
              Smoke passed
            </button>
            <button type="button" class="btn" data-smoke="failed" disabled={!ops || wait || r.staging?.smoke === "failed"} onClick={() => edit({ kind: "smoke", value: "failed" })}>
              Smoke failed
            </button>
            {opsOnly && <span class="reason">{opsOnly}</span>}
          </div>
        </div>

        <div class="card" id="go">
          <h3>Acceptance and go</h3>
          <p>
            PO acceptance: {accepted ? <Pill kind="ok">recorded</Pill> : <Pill kind="mute">not yet</Pill>}
          </p>
          {owner("accept") && <SignoffBox slug={slug} step="accept" detail={detail} />}
          <p>
            Go or no-go:{" "}
            {r.go ? (
              <>
                <Pill kind={r.go.value === "go" ? "ok" : "bad"}>{r.go.value}</Pill> <span class="muted">{personName(project, r.go.user)}, {day(r.go.at)}</span>
                {r.go.reason && <span id="nogo-why"> {r.go.reason}</span>}
              </>
            ) : (
              <Pill kind="mute">not given</Pill>
            )}
          </p>
          <div class="row">
            <button type="button" class="btn pri" data-go="go" disabled={!pm || wait || !accepted || r.go?.value === "go"} onClick={() => edit({ kind: "go", value: "go" })}>
              Go
            </button>
            <button type="button" class="btn" data-go="no-go" disabled={!pm || wait || (r.go?.value === "no-go" && !!r.go.reason)} aria-expanded={whyNot !== null} onClick={() => setWhyNot(whyNot === null ? "" : null)}>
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
        </div>
      </div>

      <section>
        <h2>{byTeam ? "Checklist" : "Checklist and versions"}</h2>
        <ol class="checklist" id="checklist">
          {items.map((c) => (
            <li key={c.item}>
              <label class="switch">
                <input
                  type="checkbox"
                  data-item={c.item}
                  checked={want[c.item] ?? c.done}
                  disabled={!ops || wait || released}
                  onChange={(e) => tick(c.item, e.currentTarget.checked)}
                />{" "}
                {c.item}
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
          <div class="row">
            <input type="text" id="new-item" value={item} placeholder="Another item" aria-label="Another checklist item" onInput={(e) => setItem(e.currentTarget.value)} />
            <button type="button" class="btn" id="add-item" disabled={!item.trim() || wait || items.some((c) => c.item === item.trim())} onClick={() => (setAdded([...added, item.trim()]), setItem(""))}>
              Add
            </button>
          </div>
        ) : (
          <p class="reason">Ops ticks the checklist.</p>
        )}
        {!byTeam && <div id="versions">
          <h3>Versions shipped</h3>
          <table>
            <tbody>
              {detail.state.teams.map((t) => (
                <tr key={t.id} data-team={t.id}>
                  <td class="nw">{teamName(project, t.id)}</td>
                  <td class="wide">
                    <input type="text" aria-label={`Version of ${teamName(project, t.id)}`} value={versions[t.id] ?? r.versions?.[t.id] ?? ""} placeholder={ops ? "such as v2.30.0" : "not recorded"} disabled={!ops || wait} onInput={(e) => setVersions({ ...versions, [t.id]: e.currentTarget.value })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
        {ops ? (
          <div class="card verdict-bar" id="release-bar">
            <div class="row">
              <button type="button" class="btn pri" id="release-save" disabled={!changes.length || wait} onClick={() => edit({ kind: "batch", edits: changes })}>
                {count ? `Save ${count} ${count === 1 ? "change" : "changes"}` : "Save"}
              </button>
              {changes.length > 0 && !wait && (
                <button type="button" class="btn" id="release-undo" onClick={undo}>
                  Undo
                </button>
              )}
              <span class="reason">{waiting ? "Waiting for your last change to merge." : changes.length ? "Saved together, in one merge request." : "Tick what is done and write the versions, then save once."}</span>
            </div>
          </div>
        ) : (
          <span class="reason">{opsOnly}</span>
        )}
      </section>

      {byTeam ? <FeatureTeams detail={detail} /> : <section>
        <h2>Rollout</h2>
        <p class="muted" id="by-team">
          Ships with other features and fixes? <Link to="/releases">Put it in a release of each team</Link>{" "}
          <Info label="The two ways">In a team's release it has a version, release notes and its own rollout for each team. Without one, Ops records one rollout for the whole feature here.</Info>
        </p>
        <div class="row" id="rollout">
          <span>
            Stage: <b>{r.rollout?.stage ?? 0}%</b>
          </span>
          <span class="fpick">
            {STAGES.map((s) => (
              <button type="button" key={s} class="chipbtn" data-stage={s} aria-pressed={(r.rollout?.stage ?? 0) === s} disabled={!ops || wait || (r.go?.value !== "go" && s > (r.rollout?.stage ?? 0))} onClick={() => edit({ kind: "rollout", stage: s })}>
                {s}%
              </button>
            ))}
          </span>
          {opsOnly ? <span class="reason">{opsOnly}</span> : r.go?.value !== "go" ? <span class="reason">The rollout starts after the PM's go.</span> : null}
        </div>
        <p id="watch">
          {r.watch && r.watchEnds ? (
            left !== null && left <= 0 ? (
              <>
                <Pill kind="ok">watch period over</Pill> {r.watch.days} days from {day(r.watch.started)}
              </>
            ) : (
              <>
                <Pill kind="info">watching</Pill> until {day(r.watchEnds)}, {left} day{left === 1 ? "" : "s"} left
              </>
            )
          ) : (
            <span class="muted">The watch period of {project.flow.watchDays} days starts when the rollout reaches 100%.</span>
          )}
        </p>
        <p class="muted">The hub never starts a production job itself; it records what Ops did.</p>
      </section>}
    </div>
  );
}
