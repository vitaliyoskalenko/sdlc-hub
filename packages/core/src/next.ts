// What a person does next on a feature: run the step's engine stage, sign its gate, or learn what it waits for.
// The plugin's hub_next answers with this before it hands a stage to the engine ("How proxying works").

import type { FeatureState, OpenQuestion, Project, StepStatus } from "./detect.ts";
import type { EvidenceSource } from "./schema/project.ts";
import { awaitsSignoff } from "./signoff.ts";

export type StepPlan =
  | { kind: "released" }
  | { kind: "unknown-step"; step: string }
  | { kind: "done" | "skipped"; step: string }
  /** `teams` when the person has the role but the step belongs to other teams of the feature. */
  | { kind: "not-yours"; step: string; role: string; waitingOn: string[]; teams?: string[]; /** The person's team has finished its part of the step. */ yourPartDone?: boolean; /** Who of the person's team has its next step, when that is someone else. */ next?: { step: string; owner?: string } }
  | { kind: "waiting"; step: string; on: { step: string; status: StepStatus }[] }
  | { kind: "signoff"; step: string }
  | { kind: "hub-step"; step: string; status: StepStatus }
  /** questions: the open questions that were to be settled before this step; the stage would build on them. */
  | { kind: "run"; step: string; stages: string[]; where: EvidenceSource; running: boolean; returned: boolean; thenSignoff: boolean; skips?: string[]; bugs?: string[]; questions?: OpenQuestion[]; /** Finished, but what it is built on changed: these files. */ recheck?: string[]; /** The review that asked this person's team for changes: the fixes come first, then the review again. */ changes?: string; /** The step other teams are still at: this team's part of it is done, and it goes on. */ ahead?: string };

/**
 * The open questions that were to be settled before a step: due before it, or before a step earlier in the flow and
 * still open. The site warns before the step starts, and the sign-off review before the step it opens.
 */
export function questionsDueBy(project: Project, state: FeatureState, stepId: string): OpenQuestion[] {
  const at = (id: string) => project.flow.steps.findIndex((s) => s.id === id);
  const i = at(stepId);
  if (i < 0) return [];
  return state.questions.filter((q) => q.open && !!q.before && at(q.before) >= 0 && at(q.before) <= i);
}

const OPEN: StepStatus[] = ["done", "skipped"];

/**
 * A return path (fix): from a step it may come back from (verify, qa-final), for the lead of a team with a bug of the
 * feature still to fix, run in that team's repository.
 */
function returnPlan(project: Project, state: FeatureState, user: string, id: string, ret: NonNullable<Project["engine"]["returns"]>[string]): StepPlan {
  if (!ret.from.includes(state.current)) return { kind: "waiting", step: id, on: ret.from.map((s) => ({ step: s, status: state.steps.find((x) => x.id === s)?.status ?? "todo" })) };
  const toFix = state.bugs.filter((b) => b.status === "open" || b.status === "fixing");
  const person = project.roles.people.find((p) => p.user === user);
  const mine = toFix.filter((b) => !!person?.team && person.roles.includes("dev") && b.team === person.team);
  const owners = [...new Set(toFix.map((b) => b.team))];
  if (!mine.length) return { kind: "not-yours", step: id, role: "dev", waitingOn: project.roles.people.filter((p) => p.lead && p.team && owners.includes(p.team)).map((p) => p.user), ...(owners.length ? { teams: owners } : {}) };
  return { kind: "run", step: id, stages: [ret.stage], where: ret.in, running: false, returned: false, thenSignoff: false, bugs: mine.map((b) => b.id) };
}

export function nextFor(project: Project, state: FeatureState, user: string, stepId?: string): StepPlan {
  if (!stepId && state.current === "released") return { kind: "released" };
  // A bug of the person's team comes before the step QA has: "what is next" for its developers is the fix.
  if (!stepId)
    for (const [fix, r] of Object.entries(project.engine.returns ?? {})) {
      const plan = r.from.includes(state.current) ? returnPlan(project, state, user, fix, r) : undefined;
      if (plan?.kind === "run") return plan;
    }
  const id = stepId ?? state.current;
  const i = project.flow.steps.findIndex((s) => s.id === id);
  const ret = i < 0 ? project.engine.returns?.[id] : undefined;
  if (ret) return returnPlan(project, state, user, id, ret);
  if (i < 0) return { kind: "unknown-step", step: id };
  const step = project.flow.steps[i]!;
  const st = state.steps.find((s) => s.id === id)!;
  const person = project.roles.people.find((p) => p.user === user);
  // A finished step whose document is built on an older version may be run again by the person who owns it.
  const recheck = stepId && st.status === "done" && person?.roles.includes(step.role) ? state.rechecks.find((r) => r.step === id && (!r.team || r.team === person.team)) : undefined;
  if ((st.status === "done" && !recheck) || st.status === "skipped") return { kind: st.status, step: id };

  const gateOwner = (st.waitingOn ?? []).includes(user);
  if (st.status === "signoff" && gateOwner) return { kind: "signoff", step: id };
  // A step in the contract team's repository is that team's alone.
  const teams = project.engine.steps[id]?.in === "contract" && state.contractTeam ? [state.contractTeam] : state.teams.map((t) => t.id);
  const owns = !!person && person.roles.includes(step.role) && (step.role !== "dev" || !teams.length || (!!person.team && teams.includes(person.team)));
  const otherTeam = !!person && person.roles.includes(step.role) && step.role === "dev" && st.status !== "signoff";
  if (!owns && !gateOwner) return { kind: "not-yours", step: id, role: st.status === "signoff" && step.gate ? step.gate.role : step.role, waitingOn: st.waitingOn ?? [], ...(otherTeam ? { teams } : {}) };

  // The person's team has finished its part and other teams have not: it goes on with its own next step.
  const ahead = person?.roles.includes("dev") ? state.ahead.find((a) => a.team === person.team) : undefined;
  if (ahead && ahead.from === id && ahead.owner === user) return nextFor(project, state, user, ahead.step);
  if (((st.status === "running" && person?.team && st.teamsDone?.includes(person.team)) || (ahead && ahead.from === id)) && person?.team)
    return { kind: "not-yours", step: id, role: step.role, waitingOn: st.waitingOn ?? [], teams: teams.filter((t) => !(st.teamsDone ?? state.ahead.map((a) => a.team)).includes(t)), yourPartDone: true, ...(ahead ? { next: { step: ahead.step, ...(ahead.owner ? { owner: ahead.owner } : {}) } } : {}) };

  // Steps of the same role before this one, optional on the feature's route and not done, may be skipped by going on: a
  // lead who skips data-model asks for api, even after hub_next handed data-model out. Another role's step is theirs.
  const goesOn = ahead?.step === id ? ahead : undefined;
  const from = goesOn ? project.flow.steps.findIndex((s) => s.id === goesOn.from) : i;
  const open = state.steps.slice(0, from).filter((s) => !OPEN.includes(s.status));
  const skippable = (s: (typeof open)[number]) =>
    ["ready", "todo", "running"].includes(s.status) && (project.engine.steps[s.id]?.skippable_on ?? []).includes(state.route) && project.flow.steps.find((x) => x.id === s.id)?.role === step.role;
  const changes = st.changesAsked?.find((c) => c.team === person?.team)?.file;
  // The review opened tasks for its fixes, so the build is open again: that is part of the rework, not before it.
  const fixes = (s: (typeof open)[number]) => !!changes && s.id === "implement";
  const before = open.filter((s) => !fixes(s) && !(stepId && skippable(s)));
  const skips = stepId ? open.filter(skippable).map((s) => s.id) : [];
  if (before.length) return { kind: "waiting", step: id, on: before.map((s) => ({ step: s.id, status: s.status })) };
  if (st.status === "signoff") return { kind: "not-yours", step: id, role: step.gate?.role ?? step.role, waitingOn: st.waitingOn ?? [] };

  const es = project.engine.steps[id];
  if (!es) return { kind: "hub-step", step: id, status: st.status };
  // A client team (not the one that publishes the contract) designs its own part before the tasks.
  const client = es.client_stages && state.contractTeam && person?.team && person.team !== state.contractTeam;
  const fixFirst = changes ? (project.engine.steps["implement"]?.stages ?? []) : [];
  const questions = st.status === "running" ? [] : questionsDueBy(project, state, id);
  return { kind: "run", step: id, ...(recheck ? { recheck: recheck.because.map((b) => (b.answer ? `${b.file}: "${b.answer.text}" was settled as "${b.answer.outcome}", which needs a task` : b.file)) } : {}), ...(changes ? { changes } : {}), ...(goesOn ? { ahead: goesOn.from } : {}), stages: [...fixFirst, ...(client ? es.client_stages! : es.stages)], where: es.in, running: st.status === "running", returned: st.status === "returned", thenSignoff: !goesOn && (awaitsSignoff(project, state, id) || (!!step.gate && step.gate.role !== "auto" && !!person?.roles.includes(step.gate.role) && step.gate.by !== "other-team-leads")), ...(skips.length ? { skips } : {}), ...(questions.length ? { questions } : {}) };
}
