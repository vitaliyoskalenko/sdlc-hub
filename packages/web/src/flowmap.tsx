// The flow diagram: the steps from left to right, a lane per role, and in Engineering a row for each team.

import { useEffect, useRef, useState } from "preact/hooks";
import type { FeatureDetail, FlowStep } from "./api.ts";
import { COL, LEFT, rows, teamsAt, teamsOf, type TeamStatus } from "./flowteams.ts";
import { ROLE_DOES, roleOf, shortStep, STATUS, STEP } from "./text.ts";
import { Info, teamName, useApp } from "./ui.tsx";

/** How the diagram uses colour: by status (the default), by role, or as the path done so far. */
export type FlowLook = "status" | "roles" | "path";
export const LOOKS: [FlowLook, string, string][] = [
  ["status", "Status", "Colour shows each step's status"],
  ["roles", "Roles", "Colour shows whose step it is"],
  ["path", "Done so far", "A thick line shows the path done so far"],
];
const LOOK_KEY = "hub.flowlook";

export function useFlowLook(): [FlowLook, (l: FlowLook) => void] {
  const [look, setLook] = useState<FlowLook>(() => {
    try {
      const v = localStorage.getItem(LOOK_KEY);
      return LOOKS.some(([k]) => k === v) ? (v as FlowLook) : "status";
    } catch {
      return "status";
    }
  });
  const set = (l: FlowLook) => {
    setLook(l);
    try {
      localStorage.setItem(LOOK_KEY, l);
    } catch {
      /* kept for this visit only */
    }
  };
  return [look, set];
}

/** The icons, drawn around 0,0 in a 16px box. A step without one shows its number. */
const ICON: Partial<Record<TeamStatus | "recheck", string>> = {
  done: "M-5 0.5L-1.5 4L5 -4",
  signoff: "M-4.5 4.5L-3.8 1.4L2.4 -4.8L4.8 -2.4L-1.4 3.8Z",
  returned: "M-1.5 -5L-5 -1.8L-1.5 1.4M-5 -1.8H2A3 3 0 0 1 2 4.4H-2.5",
  blocked: "M-3.4 -3.4H3.4V3.4H-3.4Z",
  missed: "M0 -5V1M0 4V4.6",
  skipped: "M-4 0H4",
  waits: "M-3.6 -5H3.6L-3.6 5H3.6Z",
  recheck: "M4.2 -1.6A4.4 4.4 0 1 0 4 2M4.6 -5V-1.4H1",
};
const FILLED = new Set(["signoff", "blocked", "waits"]);

const LEGEND: [TeamStatus, string][] = [
  ["done", "Done"],
  ["running", "Running"],
  ["ready", "Ready"],
  ["signoff", "Sign-off"],
  ["returned", "Returned"],
  ["blocked", "Blocked"],
  ["waits", "Waits for a team"],
  ["missed", "Missed"],
  ["skipped", "Skipped"],
  ["todo", "Not started"],
];

function Mark({ status, n, x, y, round, size = 14 }: { status: TeamStatus; n: number | string; x: number; y: number; round: boolean; size?: number }) {
  const ic = ICON[status];
  return (
    <g class={`mark m-${status}`} transform={`translate(${x} ${y})`}>
      <rect class="b" x={-size} y={-size} width={size * 2} height={size * 2} rx={round ? size : size * 0.45} />
      {ic ? (
        <path class={`ic${FILLED.has(status) ? " full" : ""}`} d={ic} transform={size < 14 ? "scale(.8)" : undefined} />
      ) : (
        <text y="4" text-anchor="middle">
          {n}
        </text>
      )}
    </g>
  );
}

/** A step's time in a few letters: 10m, 5h, 3d. */
const shortTime = (hours: number) => (hours < 1 ? `${Math.max(1, Math.round(hours * 60))}m` : hours < 48 ? `${Math.round(hours)}h` : `${Math.round(hours / 24)}d`);
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const START = ["done", "skipped"];

export function FlowMap({ detail, selected, pick, look }: { detail: FeatureDetail; selected: string; pick: (id: string) => void; look: FlowLook }) {
  const { project, me } = useApp();
  const { steps, lanes } = project.flow;
  const { state } = detail;
  const order = steps.map((s) => s.id);
  const teams = state.teams.map((t) => t.id);
  const lay = rows(lanes, teams);
  const split = teams.length > 1;
  const foot = Math.max(...lay.map((r) => r.y + r.h));
  const W = LEFT + steps.length * COL + 4, H = foot + 40;
  const X = (i: number) => LEFT + (i + 0.5) * COL;
  const rowY = (s: FlowStep, team?: string) => {
    const r = lay.find((x) => x.lane === s.role && (x.team === undefined || x.team === team)) ?? lay.find((x) => x.lane === s.role)!;
    return r.y + r.h / 2;
  };
  const now = order.indexOf(state.current);

  /** Where a step is drawn: once, or once for each team that does it. */
  const at = steps.map((s, i) => {
    const st = state.steps.find((x) => x.id === s.id);
    const each = split ? teamsAt(s, order, state, project.people, detail.feature?.teams) : [];
    const marks = each.length
      ? each.map((t) => ({ team: t.team as string | undefined, status: t.status, y: rowY(s, t.team), recheck: !!t.recheck, note: t.note, count: t.count }))
      : [{ team: undefined as string | undefined, status: (st?.status ?? "todo") as TeamStatus, y: rowY(s), recheck: !!st?.recheck, note: undefined as string | undefined, count: undefined as string | undefined }];
    return { s, i, x: X(i), status: st?.status ?? "todo", recheck: !!st?.recheck, marks };
  });

  // A skipped step is passed through when something after it has started, so the path does not break at it.
  const passed = (i: number, status: TeamStatus) => status === "done" || (status === "skipped" && at.slice(i + 1).some((a) => !["todo", "skipped"].includes(a.status)));
  const wires = at.slice(0, -1).flatMap((a) => {
    const b = at[a.i + 1]!;
    const both = a.marks.length > 1 && b.marks.length > 1;
    return a.marks.flatMap((m) =>
      b.marks
        .filter((k) => !both || k.team === m.team)
        .map((k) => {
          const mid = (a.x + b.x) / 2;
          const done = passed(a.i, m.status) && (START.includes(k.status) ? passed(b.i, k.status) : k.status !== "todo" && k.status !== "missed");
          return { key: `${a.s.id}:${m.team ?? ""}:${k.team ?? ""}`, done, d: m.y === k.y ? `M${a.x + 14} ${m.y}H${b.x - 14}` : `M${a.x + 14} ${m.y}H${mid}V${k.y}H${b.x - 14}` };
        }),
    );
  });

  // A label sits above its step; the next one in the same row goes below, so the names do not touch.
  let last = { y: -1, up: false };
  const labels = at.map((a) => {
    const y = a.marks[0]!.y;
    const up = split && a.marks.length > 1 ? true : last.y === y ? !last.up : true;
    last = { y, up };
    return { up, y: up ? y - 18.5 : y + 26 };
  });

  // The way back: the bugs still to fix, from Check to the row of the team that fixes them.
  const check = at.find((a) => a.s.id === "verify"), build = at.find((a) => a.s.id === "implement");
  const bugs = (state.bugWork ?? []).filter((b) => !b.fixed);
  const fixing = check && build && bugs.length > 0 ? build.marks.filter((m) => !m.team || bugs.some((b) => !b.team || b.team === m.team)) : [];
  const devLast = lay.filter((r) => r.lane === "dev").at(-1);

  const times = Object.fromEntries(state.times.map((t) => [t.step, t]));
  const longest = Math.max(0, ...state.times.map((t) => t.hours));

  const [lane, setLane] = useState<{ r: string; x: number; y: number } | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const names = useRef<SVGGElement>(null);
  const stick = () => {
    const box = wrap.current, g = names.current;
    if (!box || !g) return;
    g.setAttribute("transform", `translate(${(box.scrollLeft / box.scrollWidth) * W} 0)`);
    g.classList.toggle("moved", box.scrollLeft > 2);
  };
  const tip = (r: string, el: Element) => {
    const box = wrap.current;
    if (!box) return;
    const a = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    setLane({ r, x: a.left - b.left + box.scrollLeft, y: a.bottom - b.top + 4 });
  };
  // On a narrow window the diagram scrolls: it opens at the step in progress.
  useEffect(() => {
    const box = wrap.current;
    if (!box || now < 0 || box.scrollWidth <= box.clientWidth) return;
    box.scrollLeft = (X(now) / W) * box.scrollWidth - box.clientWidth / 2;
  }, [state.slug, state.current]);

  const seen = new Set<TeamStatus>(at.flatMap((a) => a.marks.map((m) => m.status)));
  return (
    <>
      <div class="flowwrap" ref={wrap} onScroll={stick}>
        {lane && (
          <div class="lanetip" id="lane-tip" role="tooltip" style={{ left: `${lane.x}px`, top: `${lane.y}px` }}>
            <b>{roleOf(lane.r).n}</b>
            <span>{ROLE_DOES[lane.r] ?? ""}</span>
            <span class="muted">Steps: {steps.filter((s) => s.role === lane.r).map((s) => s.id).join(", ")}</span>
          </div>
        )}
        <svg class={`flow look-${look}`} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`Flow of ${state.slug}: ${steps.length} steps in ${lanes.length} role lanes${split ? `, ${teams.length} teams` : ""}`}>
          {lanes.map((r) => {
            const mine = lay.filter((x) => x.lane === r);
            const y = mine[0]!.y, h = mine.reduce((n, x) => n + x.h, 0);
            return (
              <g key={r}>
                <rect class={`band role-${roleOf(r).css}`} x="0" y={y} width={W} height={h} rx="8" />
                {mine.slice(1).map((x) => (
                  <path key={x.team} class="teamline" d={`M0 ${x.y}H${W}`} />
                ))}
              </g>
            );
          })}
          {now >= 0 && (
            <g class="nowmark" id="flow-now" aria-hidden="true">
              <rect class="col" x={X(now) - COL / 2 + 1} y="22" width={COL - 2} height={foot - 22} rx="8" />
              <rect class="tag" x={X(now) - 21} y="1" width="42" height="18" rx="9" />
              <text x={X(now)} y="14" text-anchor="middle">
                now
              </text>
            </g>
          )}
          {[...wires].sort((a, b) => Number(a.done) - Number(b.done)).map((w) => (
            <path key={w.key} class={`wire${w.done ? " done" : ""}`} d={w.d} />
          ))}
          {fixing.length > 0 && devLast && (
            <g class="fixway" id="flow-fix" aria-label={`${bugs.length} bug${bugs.length === 1 ? "" : "s"} to fix, back at the build`}>
              {fixing.map((m) => (
                <g key={m.team ?? "dev"} data-fix-team={m.team}>
                  <path class="loopw" d={`M${check!.x} ${check!.marks[0]!.y - 14}V${devLast.y + devLast.h + 2}H${build!.x + COL / 2}V${m.y + 6}H${build!.x + 20}`} />
                  <path class="loophead" d={`M${build!.x + 15} ${m.y + 6}l7 -4v8z`} />
                </g>
              ))}
              {/* Under the line, in the columns where QA has no step: above it are the last team's squares. */}
              <text x={build!.x + COL * 1.55} y={devLast.y + devLast.h + 15} text-anchor="middle">
                {bugs.length} bug{bugs.length === 1 ? "" : "s"} to fix
              </text>
            </g>
          )}
          {at.map((a) => {
            const { s, i, x } = a;
            const top = Math.min(...a.marks.map((m) => m.y)), end = Math.max(...a.marks.map((m) => m.y));
            const perTeam = a.marks.length > 1 ? `. ${a.marks.map((m) => `${teamName(project, m.team!)}: ${m.status === "waits" ? "waits" : STATUS[m.status][1]}${m.note ? `, ${m.note}` : ""}`).join("; ")}` : "";
            return (
              <g
                key={s.id}
                class={`node st-${a.status} role-${roleOf(s.role).css}${i === now ? " here" : ""}${a.recheck ? " recheck" : ""}`}
                data-step={s.id}
                tabIndex={0}
                role="button"
                aria-label={`Step ${i + 1}, ${STEP[s.id]?.title ?? s.id}, ${STATUS[a.status][1]}${a.recheck ? ", to recheck: something it is built on changed" : ""}${perTeam}`}
                onClick={() => pick(s.id)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), pick(s.id))}
              >
                <title>{STEP[s.id]?.title ?? s.id}</title>
                <rect x={x - COL / 2} y={top - 26} width={COL} height={end - top + 52} fill="transparent" />
                {selected === s.id && <rect class="sel" x={x - 19} y={top - 19} width="38" height={end - top + 38} rx={s.kind === "engine" ? 11 : 19} />}
                {a.marks.map((m) => (
                  <g key={m.team ?? "one"} data-team-mark={m.team ? `${m.team}:${m.status}` : undefined}>
                    <Mark status={m.status} n={m.count ?? i + 1} x={x} y={m.y} round={s.kind !== "engine"} />
                    {m.recheck && (
                      <g class="badge" transform={`translate(${x + 13} ${m.y + (labels[i]!.up ? 11 : -11)})`}>
                        <circle r="8" />
                        <path d={ICON.recheck!} transform="scale(.8)" />
                      </g>
                    )}
                  </g>
                ))}
                <text class="lbl" x={x} y={labels[i]!.y} text-anchor="middle">
                  {shortStep(s.id)}
                </text>
              </g>
            );
          })}
          {/* The names stay at the left edge when a narrow window scrolls the diagram. */}
          <g class="names" ref={names}>
            <rect class="back" x="-2" y="0" width={LEFT - 6} height={H} />
            {lanes.map((r) => {
              const mine = lay.filter((x) => x.lane === r);
              const y = mine[0]!.y, h = mine.reduce((n, x) => n + x.h, 0);
              return (
                <g key={r}>
                  <rect class={`band back role-${roleOf(r).css}`} x="0" y={y} width={LEFT - 8} height={h} rx="8" />
                  <g
                    class="lanehd"
                    data-lane={r}
                    tabIndex={0}
                    aria-label={`${roleOf(r).n}: ${ROLE_DOES[r] ?? ""}`}
                    onMouseEnter={(e) => tip(r, e.currentTarget)}
                    onFocus={(e) => tip(r, e.currentTarget)}
                    onMouseLeave={() => setLane(null)}
                    onBlur={() => setLane(null)}
                  >
                    <rect x="0" y={mine[0]!.team ? y : y + h / 2 - 12} width={LEFT - 10} height={mine[0]!.team ? 17 : 24} fill="transparent" />
                    <text class={`lanehead role-${roleOf(r).css}`} x="8" y={mine[0]!.team ? y + 14 : y + h / 2 + 4}>
                      {roleOf(r).s}
                    </text>
                  </g>
                  {mine.map(
                    (x, i) =>
                      x.team && (
                        <g key={x.team} data-team-row={x.team}>
                          <text class={`teamhead${x.team === me.team ? " mine" : ""}`} x="8" y={x.y + x.h / 2 + (i === 0 ? 8 : 4)}>
                            <title>{teamName(project, x.team)}</title>
                            {cut(teamName(project, x.team), 12)}
                          </text>
                        </g>
                      ),
                  )}
                </g>
              );
            })}
          </g>
          <text class="rownum hd" x="8" y={foot + 15}>
            Step
          </text>
          {state.times.length > 0 && (
            <text class="rownum hd" x="8" y={foot + 33}>
              Time
            </text>
          )}
          {steps.map((s, i) => (
            <g key={s.id}>
              <text class="rownum" x={X(i)} y={foot + 15} text-anchor="middle">
                {i + 1}
              </text>
              {times[s.id] && (
                <text class={`rownum${times[s.id]!.hours === longest && longest >= 24 ? " long" : ""}`} x={X(i)} y={foot + 33} text-anchor="middle">
                  {shortTime(times[s.id]!.hours)}
                </text>
              )}
            </g>
          ))}
        </svg>
      </div>
      <FlowLegend look={look} seen={seen} recheck={state.rechecks.length > 0} />
    </>
  );
}

/** What the marks on this diagram mean: only the ones it shows. */
function FlowLegend({ look, seen, recheck }: { look: FlowLook; seen: Set<TeamStatus>; recheck: boolean }) {
  return (
    <div class="legend" id="flow-legend">
      {LEGEND.filter(([k]) => seen.has(k)).map(([k, l]) => (
        <span key={k} data-legend={k}>
          <svg class={`look-${look} role-dev`} viewBox="-12 -12 24 24" width="20" height="20" aria-hidden="true">
            <Mark status={k} n="" x={0} y={0} round={false} size={11} />
          </svg>
          {l}
        </span>
      ))}
      {recheck && (
        <span class="lgrecheck">
          <svg viewBox="-9 -9 18 18" width="18" height="18" aria-hidden="true">
            <g class="badge">
              <circle r="8" />
              <path d={ICON.recheck!} transform="scale(.8)" />
            </g>
          </svg>
          To recheck
        </span>
      )}
      <Info label="How to read the diagram">
        <span>A square is a step done with the assistant. A circle is done by a person or the hub.</span>
        <span>Engineering has a row for each team, so you see who is ahead and who waits. 2/3 is the tasks done of all.</span>
        {recheck && <span>To recheck: something the step is built on has changed.</span>}
      </Info>
    </div>
  );
}
