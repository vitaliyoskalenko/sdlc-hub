// Where each team is in a step that every team does in its own repository, and the sizes of the flow diagram.

import type { FeatureDetail, FlowStep, Person, StepStatus } from "./api.ts";

export type TeamStatus = StepStatus | "waits";

export interface TeamAt {
  team: string;
  status: TeamStatus;
  lead?: string;
  /** In a few words: how far, or what it waits for. */
  note?: string;
  /** Tasks done of all, while the team builds. */
  count?: string;
  recheck?: boolean;
}

type State = Pick<FeatureDetail["state"], "steps" | "teams" | "contractTeam" | "waits" | "rechecks" | "current"> & Partial<Pick<FeatureDetail["state"], "ahead" | "redCi" | "bugWork">>;

/** The teams a step is drawn for: each team, the contract team, or none when the step is not the teams'. */
export function teamsOf(step: Pick<FlowStep, "in" | "role">, state: Pick<State, "teams" | "contractTeam">): string[] {
  if (step.role !== "dev") return [];
  if (step.in === "teams") return state.teams.map((t) => t.id);
  return state.contractTeam ? [state.contractTeam] : [];
}

export function teamsAt(step: Pick<FlowStep, "id" | "in" | "role">, order: string[], state: State, people: Person[], leads: Record<string, { lead: string }> = {}): TeamAt[] {
  const st = state.steps.find((s) => s.id === step.id);
  const all = teamsOf(step, state);
  const each = step.in === "teams";
  return all.map((team) => {
    const lead = leads[team]?.lead ?? people.find((p) => p.team === team && p.lead && p.roles.includes("dev"))?.user;
    const recheck = state.rechecks.some((r) => r.step === step.id && (r.team === undefined || r.team === team));
    const rows = state.teams.find((t) => t.id === team)?.snapshot?.tracker ?? [];
    const progress = each && step.id === "implement" && rows.length ? `${rows.filter((r) => r.status === "done").length}/${rows.length}` : undefined;
    const at = (status: TeamStatus, note?: string): TeamAt => ({ team, status, ...(lead ? { lead } : {}), ...(note ? { note } : {}), ...(progress && (status === "running" || status === "waits") ? { count: progress } : {}), ...(recheck ? { recheck } : {}) });
    const status = st?.status ?? "todo";
    if (!each) return at(status);
    const count = step.id === "implement" && rows.length ? `${rows.filter((r) => r.status === "done").length} of ${rows.length} tasks` : undefined;
    const ahead = state.ahead?.find((a) => a.team === team);
    if (status === "todo" && ahead) {
      const here = order.indexOf(step.id), theirs = order.indexOf(ahead.step);
      if (here < theirs) return at("done", count);
      if (here === theirs) return at("ready", "goes on before the others");
    }
    if (status === "done" || status === "skipped" || status === "todo" || status === "missed") return at(status, count);
    if (st?.changesAsked?.some((c) => c.team === team)) return at("returned", "the review asked for changes");
    if (st?.teamsDone?.includes(team)) return at("done", count);
    // Others went on to this step; this team is still at an earlier one of its own.
    if (status === "running" && state.steps.some((s) => order.indexOf(s.id) < order.indexOf(step.id) && s.teamsDone?.length && !s.teamsDone.includes(team))) return at("todo");
    // It may go on to this step, and another team's work is what runs here.
    if (status === "running" && ahead?.step === step.id && !(st?.by && people.find((p) => p.user === st.by)?.team === team)) return at("ready");
    if (status === "signoff") return at(!st?.waitingOn?.length || (lead && st.waitingOn.includes(lead)) ? "signoff" : "done", count);
    const wait = step.id === "implement" ? state.waits.find((w) => w.team === team && !w.done) : undefined;
    const waits = `${count ? `${count}, ` : ""}${wait?.task} waits for ${wait?.on.replace(":", " ")}`;
    // A team waits when none of its open tasks can go on; until then it works, and its line names the wait.
    const open = rows.filter((r) => r.status !== "done");
    if (wait && open.every((r) => state.waits.some((w) => w.team === team && w.task === r.id && !w.done))) return at("waits", waits);
    // The step is blocked by the team that waits. The others work: one of them has what it waits for.
    if (step.id === "implement" && status === "blocked") return at(rows.some((r) => r.status !== "todo") ? "running" : "ready", wait ? waits : count);
    if (wait) return at(status, waits);
    return at(status, count);
  });
}

/** The rows of the diagram: a lane per role; Engineering has a row for each team of the feature. */
export function rows(lanes: string[], teams: string[]): { lane: string; team?: string; y: number; h: number }[] {
  const out: { lane: string; team?: string; y: number; h: number }[] = [];
  let y = TOP;
  for (const lane of lanes) {
    if (lane === "dev" && teams.length > 1) {
      for (const [i, team] of teams.entries()) {
        out.push({ lane, team, y, h: TEAM_H });
        y += TEAM_H + (i === teams.length - 1 ? GAP : 0);
      }
    } else {
      out.push({ lane, y, h: LANE_H });
      y += LANE_H + GAP;
    }
  }
  return out;
}

export const TOP = 30, LANE_H = 52, TEAM_H = 48, GAP = 5, LEFT = 92, COL = 55;
