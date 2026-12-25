// Releases per team: the table of them, a new one, and the page of one (what is in it, its notes, how far it is out).

import { useEffect, useState } from "preact/hooks";
import { api, type FeatureDetail, type ReleaseItem, type ReleasesInfo, type TeamReleaseRow } from "./api.ts";
import { PendingList, useAction } from "./saves.tsx";
import { CopyButton, Dialog, Info, Link, names, personName, Pill, teamName, useApp } from "./ui.tsx";

const day = (iso: string) => iso.slice(0, 10);
const STAGES = [0, 10, 25, 50, 100];
const isFix = (x: { id: string }) => x.id.includes("/");
const bugId = (id: string) => id.split("/")[1]!;

/** The releases of every team, read again when the files change. */
export function useReleases(): ReleasesInfo | null {
  const { version } = useApp();
  const [info, setInfo] = useState<ReleasesInfo | null>(null);
  useEffect(() => {
    let live = true;
    api.releases().then((r) => live && setInfo(r), () => live && setInfo({ releases: [], now: "" }));
    return () => {
      live = false;
    };
  }, [version]);
  return info;
}

function useTeamRelease(id?: string) {
  const { me, project, saves, savesEnabled } = useApp();
  const { run, busy, problem } = useAction();
  const pending = saves.filter((s) => s.meta?.["kind"] === "team-release" && s.state !== "merged" && (!id || s.meta?.["release"] === id));
  const waiting = pending.some((s) => s.state === "pending" || s.state === "queued");
  const off = !savesEnabled ? "This checkout has no remote to save to." : waiting && id ? "Your last change is still waiting to merge." : "";
  return { me, project, run, busy, problem, pending, off };
}

const stateOf = (r: TeamReleaseRow) => {
  const stage = r.rollout?.stage;
  return stage === undefined ? (r.sent ? <Pill kind="info">In store review</Pill> : <Pill kind="mute">Getting ready</Pill>) : stage >= 100 ? <Pill kind="ok">Live</Pill> : <Pill kind="warn">{`${stage}%`}</Pill>;
};
const count = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
const whatIn = (r: TeamReleaseRow) => [...count(r.features.length, "feature", "features"), ...count(r.bugs.length, "fix", "fixes")].join(", ") || "nothing yet";
const over = (r: TeamReleaseRow, now: string) => !!r.watchEnds && r.watchEnds <= now;

/** Ticking what goes in: features first, then fixes. */
function Pick({ items, on, set }: { items: ReleaseItem[]; on: string[]; set: (x: string[]) => void }) {
  const group = (name: string, list: ReleaseItem[]) =>
    list.length > 0 && (
      <fieldset class="fld full" key={name}>
        <span>{name}</span>
        <div class="rel-pick">
          {list.map((x) => (
            <label key={x.id}>
              <input type="checkbox" data-pick={x.id} checked={on.includes(x.id)} onChange={(e) => set(e.currentTarget.checked ? [...on, x.id] : on.filter((y) => y !== x.id))} /> {isFix(x) && <code>{bugId(x.id)}</code>} {x.title}
              {!x.ready && <span class="muted"> · not ready yet</span>}
            </label>
          ))}
        </div>
      </fieldset>
    );
  if (!items.length) return <p class="muted">Nothing waits for a release now.</p>;
  return (
    <>
      {group("Features", items.filter((x) => !isFix(x)))}
      {group("Fixes", items.filter(isFix))}
    </>
  );
}
const split = (on: string[]) => ({ features: on.filter((x) => !x.includes("/")), bugs: on.filter((x) => x.includes("/")) });

function NewRelease({ info, team, close }: { info: ReleasesInfo; team?: string; close: () => void }) {
  const { me, project, run, busy, problem, off } = useTeamRelease();
  const mine = (info.waiting ?? []).filter((w) => w.releasers.includes(me.user) || me.roles.includes("admin"));
  const itemsOf = (t: string) => mine.find((w) => w.team === t)?.items ?? [];
  const ready = (t: string) => itemsOf(t).filter((x) => x.ready).map((x) => x.id);
  const first = team ?? mine.find((w) => w.items.some((x) => x.ready))?.team ?? mine.find((w) => w.items.length)?.team ?? mine[0]?.team ?? "";
  const [f, setF] = useState({ team: first, version: "", on: ready(first) });
  const why = !f.version.trim() ? "Write the version." : off;
  return (
    <Dialog id="release-dialog" title="New release" close={close}>
      <label class="fld full">
        <span>Team</span>
        <select id="rn-team" value={f.team} onChange={(e) => setF({ ...f, team: e.currentTarget.value, on: ready(e.currentTarget.value) })}>
          {mine.map((w) => (
            <option key={w.team} value={w.team}>
              {teamName(project, w.team)}
            </option>
          ))}
        </select>
      </label>
      <label class="fld full">
        <span>Version</span>
        <input type="text" id="rn-version" maxLength={60} value={f.version} placeholder="v1.2.0" onInput={(e) => setF({ ...f, version: e.currentTarget.value })} />
      </label>
      <Pick items={itemsOf(f.team)} on={f.on} set={(on) => setF({ ...f, on })} />
      <div class="row">
        <button type="button" class="btn pri" id="rn-save" disabled={!!why || busy} onClick={() => void run("team-release", { edit: { kind: "create", team: f.team, version: f.version.trim(), ...split(f.on) } }).then((ok) => ok && close())}>
          {busy ? "Saving…" : "Create the release"}
        </button>
        <button type="button" class="btn" onClick={close}>
          Cancel
        </button>
        {why && <span class="reason">{why}</span>}
        <Info label="What comes next">The release notes are written from this list. You can edit them next.</Info>
      </div>
      {problem}
    </Dialog>
  );
}

/** Puts one waiting thing in a release of its team that is not out yet, or in a new one. */
function AddTo({ info, team, item, close }: { info: ReleasesInfo; team: string; item: ReleaseItem; close: () => void }) {
  const { project, run, busy, problem, off } = useTeamRelease();
  const open = (info.teamReleases ?? []).filter((r) => r.team === team && !r.rollout);
  const [id, setId] = useState(open[0]?.id ?? "");
  if (!open.length) return <NewRelease info={info} team={team} close={close} />;
  return (
    <Dialog id="release-add" title="Put it in a release" close={close}>
      <p>{item.title}</p>
      <label class="fld full">
        <span>Release</span>
        <select id="ra-release" value={id} onChange={(e) => setId(e.currentTarget.value)}>
          {open.map((r) => (
            <option key={r.id} value={r.id}>
              {teamName(project, team)} {r.version}
            </option>
          ))}
        </select>
      </label>
      <div class="row">
        <button type="button" class="btn pri" id="ra-save" disabled={busy || !!off} onClick={() => void run("team-release", { id, edit: { kind: "add", ...split([item.id]) } }).then((ok) => ok && close())}>
          {busy ? "Saving…" : "Add"}
        </button>
        <button type="button" class="btn" onClick={close}>
          Cancel
        </button>
      </div>
      {problem}
    </Dialog>
  );
}

function Table({ rows, now, releasers }: { rows: TeamReleaseRow[]; now: string; releasers: (team: string) => string[] }) {
  const { project } = useApp();
  return (
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th>Release</th>
            <th>What is in it</th>
            <th>Who releases</th>
            <th>State</th>
            <th>Watch</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-team-release={r.id}>
              <td class="nw">
                <Link to={`/releases/${r.id}`}>
                  {teamName(project, r.team)} {r.version}
                </Link>
              </td>
              <td>{whatIn(r)}</td>
              <td class="nw">{names(project, releasers(r.team))}</td>
              <td class="nw">{stateOf(r)}</td>
              <td class="nw">{r.watchEnds ? over(r, now) ? <Pill kind="ok">over</Pill> : `until ${day(r.watchEnds)}` : <span class="muted">starts at 100%</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The team releases on the Releases page, and what waits for one. */
export function TeamReleases({ info }: { info: ReleasesInfo }) {
  const { me, project, pending, off } = useTeamRelease();
  const [open, setOpen] = useState<"new" | { team: string; item: ReleaseItem } | null>(null);
  const rows = info.teamReleases ?? [];
  const waiting = info.waiting ?? [];
  const may = (team: string) => me.roles.includes("admin") || !!waiting.find((w) => w.team === team)?.releasers.includes(me.user);
  const releasers = (team: string) => waiting.find((w) => w.team === team)?.releasers ?? [];
  const now = rows.filter((r) => !over(r, info.now));
  const past = rows.filter((r) => over(r, info.now));
  const ready = waiting.flatMap((w) => w.items.filter((x) => x.ready).map((item) => ({ team: w.team, item })));
  return (
    <>
      <PendingList saves={pending} />
      <section class="card flush" id="team-releases">
        <div class="row sp cardhead">
          <h2>
            Releases by team{" "}
            <Info label="How a release works">
              <span>Each team ships its own release: a few features and fixes together, with release notes.</span>
              <span>Who releases a team is in Settings, Teams: Ops, or the team's lead.</span>
              <span>A feature is released when every team that works on it is at 100%.</span>
            </Info>
          </h2>
          {waiting.some((w) => may(w.team)) && (
            <button type="button" class="btn" id="release-new" disabled={!!off} title={off} onClick={() => setOpen("new")}>
              New release
            </button>
          )}
        </div>
        {now.length ? <Table rows={now} now={info.now} releasers={releasers} /> : <p class="limit-row muted">No release is being prepared.</p>}
      </section>
      {ready.length > 0 && (
        <section class="card flush" id="release-waiting">
          <div class="row sp cardhead">
            <h2>
              Ready, but in no release <Info label="What waits here">A feature with the go, and a closed bug of a feature that is already out.</Info>
            </h2>
            <span class="muted">{ready.length}</span>
          </div>
          {ready.map(({ team, item }) => (
            <div class="rel-item" key={`${team}|${item.id}`} data-waiting={item.id}>
              <span>
                {isFix(item) && <code>{bugId(item.id)}</code>} {item.title} <span class="muted">{teamName(project, team)}</span>
              </span>
              {may(team) ? (
                <button type="button" class="btn sm" disabled={!!off} onClick={() => setOpen({ team, item })}>
                  Put in a release
                </button>
              ) : (
                <span class="muted">{names(project, releasers(team))} releases</span>
              )}
            </div>
          ))}
        </section>
      )}
      {past.length > 0 && (
        <details class="more" id="past-releases">
          <summary>Earlier releases ({past.length})</summary>
          <Table rows={past} now={info.now} releasers={releasers} />
        </details>
      )}
      {open === "new" && <NewRelease info={info} close={() => setOpen(null)} />}
      {open && open !== "new" && <AddTo info={info} {...open} close={() => setOpen(null)} />}
    </>
  );
}

/** One release: /releases/<id>. */
export function TeamReleasePage({ id }: { id: string }) {
  const info = useReleases();
  const { me, project, run, busy, problem, pending, off } = useTeamRelease(id);
  const { go } = useApp();
  const r = info?.teamReleases?.find((x) => x.id === id);
  const [notes, setNotes] = useState<string | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [adding, setAdding] = useState<string[] | null>(null);
  const [asking, setAsking] = useState(false);
  if (!info) return <p class="muted">Loading…</p>;
  if (!r)
    return (
      <div class="stack">
        <h1>Release</h1>
        <PendingList saves={pending} />
        <p>
          There is no release <code>{id}</code>. <Link to="/releases">All releases</Link>
        </p>
      </div>
    );
  const wait = info.waiting?.find((w) => w.team === r.team);
  const releasers = wait?.releasers ?? [];
  const may = me.roles.includes("admin") || releasers.includes(me.user);
  const kind = project.teams.find((t) => t.id === r.team)?.kind;
  const store = kind === "android" ? "Google Play" : kind === "ios" ? "the App Store" : "";
  const stage = r.rollout?.stage ?? 0;
  const out = !!r.rollout;
  const notReady = r.items.filter((x) => !x.ready);
  const dis = !may || busy || !!off;
  const save = (edit: object) => run("team-release", { id, edit });
  const text = notes ?? r.notes;
  const typed = { ...(notes !== null && notes.trimEnd() !== r.notes ? { notes } : {}), ...(version !== null && version.trim() && version.trim() !== r.version ? { version: version.trim() } : {}) };
  const changed = Object.keys(typed).length > 0;
  const block = !r.items.length ? "Put something in it first." : notReady.length ? "Something in it is not ready." : "";
  return (
    <div class="stack" id="team-release">
      <nav class="crumbs">
        <Link to="/releases">Releases</Link>
      </nav>
      <div class="row">
        <h1>
          {teamName(project, r.team)} {r.version}
        </h1>
        {stateOf(r)}
      </div>
      {!may && <p class="muted">{names(project, releasers)} releases {teamName(project, r.team)}.</p>}
      <PendingList saves={pending} />
      {problem}
      <div class="limit-grid">
        <div class="col">
          <section class="card flush" id="tr-items">
            <div class="row sp cardhead">
              <h2>What is in it</h2>
              {may && !out && (
                <button type="button" class="btn sm" id="tr-add" disabled={dis || !wait?.items.length} title={wait?.items.length ? "" : "Nothing waits for a release now"} onClick={() => setAdding([])}>
                  Add
                </button>
              )}
            </div>
            {r.items.map((x) => (
              <div class="rel-item" key={x.id} data-in={x.id}>
                <span>
                  {isFix(x) ? (
                    <>
                      <code>{bugId(x.id)}</code> {x.title}
                    </>
                  ) : (
                    <Link to={`/features/${x.id}/release`}>{x.title}</Link>
                  )}{" "}
                  {x.ready ? <Pill kind="ok">{isFix(x) ? "Closed" : "Go"}</Pill> : <Pill kind="warn">{isFix(x) ? "QA closes it first" : "Needs the go"}</Pill>}
                </span>
                {may && !out && (
                  <button type="button" class="btn sm" data-out={x.id} disabled={dis} onClick={() => void save({ kind: "take-out", item: x.id })}>
                    Take out
                  </button>
                )}
              </div>
            ))}
            {!r.items.length && <p class="limit-row muted">Nothing yet.</p>}
            {out && <p class="limit-row muted">It is already going out, so the list stays.</p>}
          </section>
          <section class="card" id="tr-notes">
            <h2>
              Release notes <Info label="Where they come from">Written from the list on this page. You can change every word. What is added later goes to the end, and your text stays.</Info>
            </h2>
            <textarea id="tr-text" aria-label="What people read" rows={7} maxLength={4000} value={text} readOnly={!may} onInput={(e) => setNotes(e.currentTarget.value)} />
            <div class="row">
              {may && (
                <button type="button" class="btn pri" id="tr-save" disabled={dis || !changed} onClick={() => void save({ kind: "text", ...typed }).then((ok) => ok && (setNotes(null), setVersion(null)))}>
                  {busy ? "Saving…" : "Save"}
                </button>
              )}
              <CopyButton text={text} label="Copy" />
              {may && text !== r.draft && (
                <button type="button" class="btn" id="tr-again" onClick={() => setAsking(true)}>
                  Write again from the list
                </button>
              )}
              {off && <span class="reason">{off}</span>}
            </div>
          </section>
        </div>
        <div class="col">
          <section class="card" id="tr-out">
            <h2>
              Send it out <Info label="Who sends it">You release in your own tool. The hub only records how far it is, and tells the others.</Info>
            </h2>
            {store && !out && (
              <div class="row">
                {r.sent ? (
                  <span>
                    <Pill kind="ok">Sent to {store}</Pill> {day(r.sent)}
                  </span>
                ) : (
                  <button type="button" class="btn" id="tr-sent" disabled={dis || !r.items.length} onClick={() => void save({ kind: "sent" })}>
                    I sent it to {store}
                  </button>
                )}
              </div>
            )}
            <span>How many people have it</span>
            <span class="fpick" id="tr-stages">
              {STAGES.map((s) => (
                <button type="button" key={s} class="chipbtn" data-stage={s} aria-pressed={stage === s} disabled={dis || s === stage || (s > stage && !!block)} onClick={() => void save({ kind: "rollout", stage: s })}>
                  {s}%
                </button>
              ))}
            </span>
            {may && block && <span class="reason">{block}</span>}
            {r.rollout && (
              <span class="muted">
                {personName(project, r.rollout.by)}, {day(r.rollout.at)}
              </span>
            )}
            <span id="tr-watch">{r.watchEnds ? over(r, info.now) ? <Pill kind="ok">Watch is over</Pill> : `Watch until ${day(r.watchEnds)}` : <span class="muted">At 100% a {project.flow.watchDays} day watch starts.</span>}</span>
          </section>
          <section class="card">
            <label class="fld">
              <span>Version</span>
              <input type="text" id="tr-version" maxLength={60} value={version ?? r.version} disabled={dis} onInput={(e) => setVersion(e.currentTarget.value)} />
            </label>
            {may && !out && (
              <details class="more">
                <summary>Remove this release</summary>
                <div class="row">
                  <span>What is in it waits for another release.</span>
                  <button type="button" class="btn sm" id="tr-remove" disabled={dis} onClick={() => void save({ kind: "remove" }).then((ok) => ok && go("/releases"))}>
                    Remove it
                  </button>
                </div>
              </details>
            )}
          </section>
        </div>
      </div>
      {adding && (
        <Dialog id="release-more" title="Add to the release" close={() => setAdding(null)}>
          <Pick items={wait?.items ?? []} on={adding} set={setAdding} />
          <div class="row">
            <button type="button" class="btn pri" id="tm-save" disabled={!adding.length || busy} onClick={() => void save({ kind: "add", ...split(adding) }).then((ok) => ok && setAdding(null))}>
              {adding.length ? `Add ${adding.length}` : "Add"}
            </button>
            <button type="button" class="btn" onClick={() => setAdding(null)}>
              Cancel
            </button>
          </div>
        </Dialog>
      )}
      {asking && (
        <Dialog id="notes-again" title="Write the notes again?" close={() => setAsking(false)}>
          <p>Your own words are replaced with this. Nothing is saved until you press Save.</p>
          <pre class="wrap">{r.draft || "(empty)"}</pre>
          <div class="row">
            <button type="button" class="btn pri" id="notes-yes" onClick={() => (setNotes(r.draft), setAsking(false))}>
              Write them again
            </button>
            <button type="button" class="btn" onClick={() => setAsking(false)}>
              Keep mine
            </button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

/** The feature's Release tab, once a team release names it: each team, its release and who sends it. */
export function FeatureTeams({ detail }: { detail: FeatureDetail }) {
  const { project } = useApp();
  const rows = detail.teamReleases ?? [];
  return (
    <section class="card flush" id="feature-teams">
      <div class="row sp cardhead">
        <h2>
          Goes out by team <Info label="When it counts as released">When every team is at 100% and the {project.flow.watchDays} day watch is over.</Info>
        </h2>
      </div>
      {rows.map(({ team, releasers, release }) => (
        <div class="rel-item" key={team} data-feature-team={team}>
          <span>
            <b>{teamName(project, team)}</b>{" "}
            {release ? <Link to={`/releases/${release.id}`}>{release.version}</Link> : <span class="muted">in no release yet</span>}
          </span>
          <span class="row">
            <span class="muted">{names(project, releasers)}</span>
            {release && (release.stage >= 100 ? <Pill kind="ok">Live</Pill> : release.stage ? <Pill kind="warn">{`${release.stage}%`}</Pill> : <Pill kind="mute">{release.sent ? "In store review" : "Getting ready"}</Pill>)}
          </span>
        </div>
      ))}
    </section>
  );
}
