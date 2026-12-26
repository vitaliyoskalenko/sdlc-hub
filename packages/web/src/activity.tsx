// The Activity tab: who did what in a feature, newest first, for everyone. The hub reads it from git; nobody writes it.

import { useEffect, useState } from "preact/hooks";
import { api, type Activity, type FeatureDetail } from "./api.ts";
import { Info, personName, teamName, useApp } from "./ui.tsx";

const KINDS: [string, string][] = [
  ["all", "All"],
  ["decision", "Decisions"],
  ["work", "Work"],
  ["test", "Tests and bugs"],
  ["release", "Releases"],
];
const PAGE = 60;

const dayOf = (at: string) => new Date(at).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const timeOf = (at: string) => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export function ActivityTab({ detail }: { detail: FeatureDetail }) {
  const { project, version } = useApp();
  const slug = detail.state.slug;
  const [all, setAll] = useState<Activity[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [kind, setKind] = useState("all");
  const [who, setWho] = useState("");
  const [shown, setShown] = useState(PAGE);
  useEffect(() => {
    let live = true;
    api.activity(slug).then((r) => live && (setAll(r.activity), setFailed(false)), () => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [slug, version]);
  if (failed && !all) return <p class="muted">The activity did not load. Reload the page.</p>;
  if (!all) return <p class="muted">Loading…</p>;

  const people = [...new Set(all.flatMap((a) => a.user ?? []))].sort((a, b) => personName(project, a).localeCompare(personName(project, b)));
  const found = all.filter((a) => (kind === "all" || a.kind === kind) && (!who || a.user === who));
  const rows = found.slice(0, shown);
  const days = [...new Set(rows.map((a) => dayOf(a.at)))];
  return (
    <section class="card flush" id="activity">
      <div class="row sp cardhead">
        <h2>
          Activity{" "}
          <Info label="Where it comes from">
            <span>The hub reads it from git: sign-offs, documents, tasks, reviews, bugs, tests and releases. Nobody fills it in.</span>
            <span>A pipeline that gives the same result again is left out. The QA tab has every run.</span>
          </Info>
        </h2>
        <span class="row">
          <span class="seg sm" role="group" aria-label="What to show">
            {KINDS.map(([id, label]) => (
              <button type="button" key={id} data-akind={id} aria-pressed={kind === id} onClick={() => (setKind(id), setShown(PAGE))}>
                {label}
              </button>
            ))}
          </span>
          <select id="activity-who" aria-label="Person" value={who} onChange={(e) => (setWho(e.currentTarget.value), setShown(PAGE))}>
            <option value="">Everyone</option>
            {people.map((u) => (
              <option key={u} value={u}>
                {personName(project, u)}
              </option>
            ))}
          </select>
        </span>
      </div>
      {!rows.length && <p class="limit-row muted">{all.length ? "Nothing of this kind yet." : "Nothing happened yet."}</p>}
      {days.map((d) => (
        <div key={d} class="act-day">
          <h3>{d}</h3>
          <ul>
            {rows.filter((a) => dayOf(a.at) === d).map((a, i) => (
              <li key={`${a.at}-${i}`} class={a.tone ?? ""} data-activity={a.kind}>
                <time dateTime={a.at}>{timeOf(a.at)}</time>
                <span class="act-dot" aria-hidden="true" />
                <span>
                  {a.user ? <b>{personName(project, a.user)}</b> : a.team && a.kind !== "test" && <b>{teamName(project, a.team)}</b>} {a.text}
                  {a.team && a.user && a.kind !== "release" && <span class="muted"> · {teamName(project, a.team)}</span>}
                  {a.url && (
                    <>
                      {" "}
                      <a href={a.url} target="_blank" rel="noopener noreferrer" aria-label={`Open: ${a.text}`}>
                        ↗
                      </a>
                    </>
                  )}
                  {a.more && <span class="act-more">{a.more}</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {found.length > shown && (
        <div class="limit-row">
          <button type="button" class="btn sm" id="activity-more" onClick={() => setShown(shown + PAGE)}>
            Show earlier ({found.length - shown})
          </button>
        </div>
      )}
    </section>
  );
}
