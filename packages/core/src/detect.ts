// Step detection: where each feature is, derived from evidence and never typed.
// See the specification, "How the current step is detected".

import picomatch from "picomatch";
import { contentHash } from "./content/hash.ts";
import { parseStructure } from "./content/structure.ts";
import type { Atom, Requirement } from "./evidence.ts";
import { featureReleases, releasersOf, withTeamReleases } from "./team-releases.ts";
import { parseBugFile, parseConfig, parseEngine, parseEventsJsonl, parseFeature, parseFlow, parseRelease, parseRoles, parseAssignments, parseSignoffs, parseTaskChecks, parseTeamSnapshot, parseTestRun } from "./files.ts";
import { featureTime, stepTimes, type StepTime } from "./times.ts";
import { waitedFor } from "./waits.ts";
import { rechecksFor, type Recheck } from "./recheck.ts";
import { hasErrors, type Issue, type Result } from "./issues.ts";
import { checkEngineAgainstFlow } from "./project-check.ts";
import { buildTeamSnapshot, isShared, parseSpecQuestions, readRoute, readSize, readTargetSurfaces, UI_SURFACES } from "./sdd.ts";
import type { Route, Size } from "./schema/common.ts";
import { awaitsSignoff } from "./signoff.ts";
import { platformsOf, verificationMatrix } from "./verification.ts";
import type { BugFile, HubEventLine } from "./files.ts";
import type { Assignment, BugFront, Feature, Release, Signoff, TaskCheck, TeamSnapshot, TestRun } from "./schema/feature.ts";
import { contractTeam, type Config, type Engine, type Flow, type FlowStep, type Roles } from "./schema/project.ts";
import type { FileSource } from "./source.ts";

export interface Project {
  config: Config;
  roles: Roles;
  flow: Flow;
  engine: Engine;
}

export interface ProjectView {
  /** `main` of product-specs. */
  specs: FileSource;
  /** The hub-state branch, if it exists. `author("<path>#L<n>")` names the author of one line. */
  hubState: FileSource | null;
  /** The local clone of a team repository, if the person has it. */
  teamClone(team: string): FileSource | null;
  /**
   * The person's clone has commits of feat/<slug> that no remote has: their own work, newer than what the team
   * published. Their site then reads the clone for that team, and says it is only theirs.
   */
  teamCloneAhead?(team: string, slug: string): boolean;
  /** The person's clone is on feat/<slug> and every commit of it is pushed: what they pushed waits for the pipeline. */
  teamClonePushed?(team: string, slug: string): boolean;
  /**
   * A file as it is on `main` for everyone, when `specs` is one person's checkout and can hold work not saved yet.
   * Undefined when the file is not on main, or this checkout knows no remote main.
   */
  savedText?(path: string): string | undefined;
  /** The version of a document a sign-off approved, by its hash: what changed in a folder since, and its files then. */
  signedVersion?(path: string, hash: string, folder: string): { changed: string[]; bytes(path: string): Uint8Array | undefined; /** The lines of a text file that changed since, in order. */ lines(path: string): LineChange[] } | undefined;
  /** The current time, ISO 8601. */
  now: string;
}

export type StepStatus = "done" | "running" | "signoff" | "returned" | "blocked" | "ready" | "todo" | "skipped" | "missed";

/** One changed place of a text: the lines as they were and as they are now; one side is empty when added or removed. */
export interface LineChange {
  was: string;
  now: string;
}

export interface StepState {
  id: string;
  role: string;
  status: StepStatus;
  /** The person on a running or finished step, from git or from the sign-off. */
  by?: string;
  /** Where the evidence came from. */
  source?: "specs" | "hub-state" | "local-clone";
  /** Users the step waits for. */
  waitingOn?: string[];
  /** A running step that every team does in its own repository: the teams whose part is finished, when not all are. */
  teamsDone?: string[];
  /** The latest review of these teams asked for changes: they fix the findings, then review again. */
  changesAsked?: { team: string; file: string }[];
  /** A return reason, the reason for blocked, or the warning for missed. */
  reason?: string;
  /** A sign-off exists but the file changed since. */
  stale?: boolean;
  /** The step is done, but something its document is built on changed after it landed: see FeatureState.rechecks. */
  recheck?: boolean;
  /** The evidence is read from this machine's clone, which is pushed: only the team's pipeline is left to publish it. */
  pushed?: boolean;
  /** The stage finished in someone's clone of a team repository; the team's snapshot does not have it yet. */
  unpublished?: boolean;
  /** The contract is written; the contract merge request to product-specs, which completes the step, is not merged. */
  awaitsContract?: boolean;
  /**
   * Who signs the step's gate when it is next asked for. waitingOn is who the step waits on now, which after a return
   * is whoever reworks it, not the signers.
   */
  signers?: string[];
}

export interface TeamState {
  id: string;
  source: "hub-state" | "local-clone" | "none";
  snapshot?: TeamSnapshot;
}

export interface CrossTeamWait {
  team: string;
  task: string;
  on: string;
  /** False when the referenced team or task does not exist: shown as a warning, never dropped. */
  known: boolean;
  done: boolean;
}

/**
 * A task the lead gave to another developer of the team (the tracker's Owner column). working: not done yet; awaits:
 * done, and waits for the lead's check; returned: the lead sent it back with a reason; accepted: the lead took it.
 */
export interface DelegatedTask {
  team: string;
  task: string;
  title?: string;
  owner: string;
  lead?: string;
  status: string;
  check: "working" | "awaits" | "returned" | "accepted";
  /** The lead's reason, when returned. */
  reason?: string;
}

/**
 * A question still to settle for the feature: from spec.md's "Open questions" (from "spec", answered on the site by
 * the PO), or from a team's sad.md risks table (from the team id, settled in that repository). before: the step it
 * must be settled before; overdue once that step has started.
 */
export interface OpenQuestion {
  from: string;
  n?: number;
  text: string;
  open: boolean;
  /** As written: "olena.k (PO)", "Security Lead". */
  owner?: string;
  /** For a team's item, the file it is written in, relative to the feature's folder: sad.md unless said. */
  file?: string;
  /** The owner's roles.yaml user, when the owner is one. */
  user?: string;
  due?: string;
  before?: string;
  overdue: boolean;
  answer?: string;
}

export interface FeatureState {
  slug: string;
  title?: string;
  size?: Size;
  route: Route;
  routeDefaulted: boolean;
  steps: StepState[];
  /** The teams whose latest CI run failed after everything was built: their leads look at it. */
  redCi: { team: string; url?: string; lead?: string }[];
  /** The bugs still to fix or to retest, each with the lead of the team that owns it. */
  bugWork: { id: string; title: string; team: string; lead?: string; fixed: boolean }[];
  /**
   * Teams that finished their part of a step other teams still work on, and the step they can go on with: a team that
   * built its tasks reviews and ships them without waiting. from: the step the others are at; owner: who runs it.
   */
  ahead: { team: string; step: string; from: string; owner?: string }[];
  /** At a step of the team repositories: the teams that work from older shared files than product-specs has. */
  sharedBehind: { team: string; files: string[]; lead?: string }[];
  /** The current step id, or `released`. */
  current: string;
  cycle: number;
  contractTeam: string | null;
  teams: TeamState[];
  waits: CrossTeamWait[];
  testRuns: TestRun[];
  /** Every bug of the feature, by id. */
  bugs: (BugFront & { /** Steps, expected and actual, as QA wrote them. */ body?: string })[];
  blockingBugs: string[];
  /** While the rollout is watched: the day it started and the day it ends (YYYY-MM-DD), its length and the days left. */
  watch?: { from: string; until: string; days: number; left: number };
  warnings: string[];
  issues: Issue[];
  /** From the stage events: each step's first start and last finish. */
  times: StepTime[];
  /** Documents built on an older version of what they depend on, until the owner reruns the step or confirms it. */
  rechecks: Recheck[];
  /** From the first event to the release (the start of the watch), or to now. */
  leadTime?: { started: string; finished?: string; days: number };
  /** Days each client team waited for the contract team, from the waits hub-report keeps. */
  waited: { team: string; days: number; waiting: boolean }[];
  /** The tasks the leads gave to other developers, and where the lead's check of each stands. */
  delegated: DelegatedTask[];
  /** Each task's owner as the hub reads it: from the site (assignments.yaml) over the tracker's Owner column. */
  owners: TaskOwner[];
  /** Steps of Engineering a lead gave to a developer of the team. */
  stepOwners: { step: string; team: string; owner: string }[];
  /** Open questions of the spec and of the teams' designs, open ones first. */
  questions: OpenQuestion[];
}

/** owner undefined: the lead keeps it. tracker: what the tracker's Owner column says, when the site says otherwise. */
export interface TaskOwner {
  team: string;
  task: string;
  owner?: string;
  from: "site" | "tracker" | "none";
  tracker?: string;
}

// --- the project

export function loadProject(specs: FileSource): Result<Project> {
  const issues: Issue[] = [];
  const read = <T>(path: string, parse: (t: string, f: string) => Result<T>): T | undefined => {
    const text = specs.read(path);
    if (text === undefined) {
      issues.push({ level: "error", file: path, message: "The file is missing" });
      return undefined;
    }
    const r = parse(text, path);
    issues.push(...r.issues);
    return r.value;
  };
  const config = read(".hub/config.yaml", parseConfig);
  const roles = read(".hub/roles.yaml", parseRoles);
  const flow = read(".hub/flow.yaml", parseFlow);
  const engine = config ? read(`.hub/engines/${config.engine}.yaml`, parseEngine) : undefined;
  if (engine && flow) issues.push(...checkEngineAgainstFlow(engine, flow, `.hub/engines/${config!.engine}.yaml`));
  if (config && roles)
    for (const p of roles.people)
      if (p.team && !config.teams.some((t) => t.id === p.team))
        issues.push({ level: "warning", file: ".hub/roles.yaml", message: `${p.user} is in team ${p.team}, which config.yaml does not list` });
  if (!config || !roles || !flow || !engine || hasErrors(issues)) return { issues };
  return { value: { config, roles, flow, engine }, issues };
}

export function listFeatures(specs: FileSource): string[] {
  const slugs = new Set<string>();
  for (const p of specs.list("docs/features")) {
    const m = /^docs\/features\/([^/]+)\/(spec\.md|hub\/feature\.yaml)$/.exec(p);
    if (m) slugs.add(m[1]!);
  }
  return [...slugs].sort();
}

// --- one feature

type Level = "full" | "partial" | "none";

interface Eval {
  level: Level;
  source?: StepState["source"];
  by?: string;
  /** Holds only because the route asks for nothing here: no sign that the step was worked on. */
  waived?: boolean;
  /** Roles whose record is missing, when only a person's record is missing. */
  humanMissing?: string[];
  blocked?: string;
  stale?: boolean;
  /** Users still expected to sign. */
  missingSigners?: string[];
  /** Missing evidence that is not a person's record: the contract merge request to product-specs. */
  awaits?: "contract";
}

interface ActiveReturn {
  gate: string;
  to: string;
  at: string;
  reason: string;
  user: string;
  /** The file the return was about, as it was then; only when the step that wrote it is the one that reworks it. */
  file?: string;
  hash?: string;
}

const listed = (names: string[]) => (names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

export function detectFeature(project: Project, view: ProjectView, slug: string): FeatureState {
  const { config, roles, flow, engine } = project;
  const dir = `docs/features/${slug}`;
  const issues: Issue[] = [];
  const warnings: string[] = [];
  const parse = <T>(source: FileSource | null, path: string, parser: (t: string, f: string) => Result<T>): T | undefined => {
    const text = source?.read(path);
    if (text === undefined) return undefined;
    const r = parser(text, path);
    issues.push(...r.issues);
    return r.value;
  };

  const feature: Feature | undefined = parse(view.specs, `${dir}/hub/feature.yaml`, parseFeature);
  const sizeText = view.specs.read(`${dir}/.size`);
  const routeText = view.specs.read(`${dir}/.route`);
  const size = sizeText === undefined ? undefined : readSize(sizeText).value;
  const routeRead = routeText === undefined ? undefined : readRoute(routeText).value;
  if (sizeText !== undefined && !size) issues.push({ level: "error", file: `${dir}/.size`, line: 1, message: "Write one of XS, S, M, L, XL" });
  if (routeText !== undefined && !routeRead) issues.push({ level: "error", file: `${dir}/.route`, line: 1, message: "Write one of quick, standard, full" });
  const route: Route = routeRead ?? "standard";
  const signoffs: Signoff[] = parse(view.specs, `${dir}/hub/signoffs.yaml`, parseSignoffs) ?? [];
  const ownRelease: Release | undefined = parse(view.specs, `${dir}/hub/release.yaml`, parseRelease);
  // The rollout comes from the teams' releases once one names the feature.
  const inReleases = featureReleases(view.specs, slug);
  const release: Release | undefined = inReleases ? withTeamReleases(view.specs, flow, slug, ownRelease ?? {}) : ownRelease;
  const bugs: BugFile[] = view.specs
    .list(`${dir}/hub/bugs`)
    .filter((p) => p.endsWith(".md"))
    .flatMap((p) => parse(view.specs, p, parseBugFile) ?? []);
  const blockingBugs = bugs
    .filter((b) => (b.front.severity === "critical" || b.front.severity === "high") && b.front.status !== "closed" && b.front.status !== "rejected")
    .map((b) => b.front.id);

  // Teams of the feature, and where their data comes from: hub-state first, the local clone as fallback.
  const teamIds = feature?.teams ? Object.keys(feature.teams) : config.teams.map((t) => t.id);
  for (const id of teamIds)
    if (!config.teams.some((t) => t.id === id)) warnings.push(`feature.yaml names the team ${id}, which is not in config.yaml`);
  const teams: TeamState[] = teamIds.map((id) => loadTeam(id));
  function loadTeam(id: string): TeamState {
    const path = `features/${slug}/teams/${id}.json`;
    const text = view.hubState?.read(path);
    // This person's own work on the feature's branch, not pushed yet, is newer than the published snapshot: read it,
    // keeping what only the host knows (the merge request, the pipeline).
    const own = view.teamCloneAhead?.(id, slug) ? view.teamClone(id) : null;
    const local = own ? buildTeamSnapshot({ team: id, slug, source: own, commit: null, now: view.now }).value : undefined;
    if (text !== undefined) {
      const r = parseTeamSnapshot(text, path);
      // A task another developer finished and pushed is done, though this clone has not pulled it yet.
      const doneThere = new Set((r.value?.tracker ?? []).filter((x) => x.status === "done").map((x) => x.id));
      const tracker = local?.tracker?.map((x) => (doneThere.has(x.id) && x.status === "todo" ? { ...x, status: "done" as const } : x));
      if (r.value && local) return { id, source: "local-clone", snapshot: { ...local, ...(tracker ? { tracker } : {}), mr: r.value.mr, pipeline: r.value.pipeline, waits: r.value.waits ?? [], waited: r.value.waited ?? [] } };
      if (r.value) return { id, source: "hub-state", snapshot: r.value };
      issues.push(...r.issues.map((i) => ({ ...i, level: "warning" as const })));
      warnings.push(`The hub-state snapshot of ${id} is malformed and was ignored`);
    }
    const clone = view.teamClone(id);
    if (clone) {
      const r = buildTeamSnapshot({ team: id, slug, source: clone, commit: null, now: view.now });
      if (r.value) return { id, source: "local-clone", snapshot: r.value };
    }
    return { id, source: "none" };
  }
  const contract = contractTeam(config);
  const contractId = contract && teamIds.includes(contract.id) ? contract.id : null;
  for (const t of teams) for (const w of t.snapshot?.warnings ?? []) warnings.push(`${t.id}: ${w}`);

  // Lead checks: a lead named in feature.yaml must be a developer of that team with lead: true.
  for (const [team, { lead }] of Object.entries(feature?.teams ?? {})) {
    const p = roles.people.find((x) => x.user === lead);
    if (!p || !p.lead || p.team !== team || !p.roles.includes("dev"))
      warnings.push(`feature.yaml names ${lead} as the lead of ${team}, but roles.yaml does not list them as a lead of that team`);
  }

  // Cross-team waits from the tracker's Blocked by column.
  const waits: CrossTeamWait[] = [];
  for (const t of teams)
    for (const row of t.snapshot?.tracker ?? [])
      for (const ref of row.blocked_by.filter((r) => r.includes(":"))) {
        const [otherTeam, taskId] = ref.split(":") as [string, string];
        const other = teams.find((x) => x.id === otherTeam);
        const exists = !!other?.snapshot && (other.snapshot.tasks?.some((x) => x.id === taskId) || other.snapshot.tracker?.some((x) => x.id === taskId));
        const done = other?.snapshot?.tracker?.find((x) => x.id === taskId)?.status === "done";
        waits.push({ team: t.id, task: row.id, on: ref, known: !!exists, done: !!done });
        if (!exists) warnings.push(`${t.id} ${row.id} waits for ${ref}, which is not a known task`);
      }

  const testRuns: TestRun[] = (view.hubState?.list(`features/${slug}/tests`) ?? [])
    .filter((p) => p.endsWith(".json"))
    .flatMap((p) => parse(view.hubState, p, parseTestRun) ?? []);
  // A team's newest CI result must be for its newest change: a result for an older commit says nothing about it.
  for (const t of teams) {
    const run = testRuns.filter((r) => r.team === t.id && r.source === "ci").sort((a, b) => a.at.localeCompare(b.at)).at(-1);
    const sha = run?.ref?.split("@")[1];
    const commit = t.snapshot?.source_commit;
    // Once the feature's branch merged, main speaks for the team and the tests came from the branch: nothing to compare.
    if (run && sha && commit && t.snapshot?.mr?.state !== "merged" && !commit.startsWith(sha) && !sha.startsWith(commit) && t.snapshot!.generated_at > run.at)
      warnings.push(`The CI result of ${t.id} (${run.result ?? "no result"}, ${run.ref}) is older than its newest change (${commit.slice(0, 7)}): wait for the pipeline of that change before deciding`);
  }

  const eventsPath = `features/${slug}/events.jsonl`;
  const events: HubEventLine[] = [];
  const eventsText = view.hubState?.read(eventsPath);
  if (eventsText !== undefined) {
    const r = parseEventsJsonl(eventsText, eventsPath);
    issues.push(...r.issues.map((i) => ({ ...i, level: "warning" as const })));
    events.push(...(r.value ?? []));
  }

  // Returns: the latest decision of a gate, if it is a return, reopens the steps from its target to the gate.
  const index = new Map(flow.steps.map((s, i) => [s.id, i]));
  const activeReturns: ActiveReturn[] = [];
  for (const s of flow.steps) {
    const decisions = signoffs.filter((e) => e.step === s.id && (e.decision === "pass" || e.decision === "return")).sort(byTime);
    const last = decisions.at(-1);
    if (last?.decision === "return") {
      const to = last.returns_to ?? s.gate?.returns_to ?? s.id;
      activeReturns.push({ gate: s.id, to, at: last.at, reason: last.reason ?? "", user: last.user, ...(to === s.id && last.file && last.hash ? { file: last.file, hash: last.hash } : {}) });
    }
  }
  const reopenedAt = (stepId: string): string | undefined => {
    const i = index.get(stepId)!;
    return activeReturns
      .filter((r) => index.get(r.to)! <= i && i <= index.get(r.gate)!)
      .map((r) => r.at)
      .sort()
      .at(-1);
  };
  // A new QA cycle starts each time a later gate sends the feature back to verify or before it: QA's final check, or
  // the PO at acceptance.
  const verifyAt = index.get("verify") ?? -1;
  const cycle = 1 + signoffs.filter((e) => e.decision === "return" && (index.get(e.step) ?? -1) > verifyAt && index.get(e.returns_to ?? flow.steps[index.get(e.step)!]!.gate?.returns_to ?? e.step)! <= verifyAt).length;

  // --- people

  const peopleWithRole = (role: string) => roles.people.filter((p) => p.roles.includes(role)).map((p) => p.user);
  const leadOf = (team: string): string | undefined =>
    feature?.teams?.[team]?.lead ?? roles.people.find((p) => p.team === team && p.lead && p.roles.includes("dev"))?.user;
  const leads = (ids: string[]) => ids.map(leadOf).filter((u): u is string => !!u);

  // Tasks the lead gave to another developer: each is checked by the lead before implement counts as done.
  const taskChecks: TaskCheck[] = parse(view.specs, `${dir}/hub/task-checks.yaml`, parseTaskChecks) ?? [];
  // Who has each task: the lead's choice on the site wins over the tracker's Owner column.
  const assignments: Assignment[] = parse(view.specs, `${dir}/hub/assignments.yaml`, parseAssignments) ?? [];
  /** Who the lead gave a whole step to, for the team: undefined while the lead keeps it. */
  const stepOwnerOf = (step: string, team: string): string | undefined => assignments.filter((a) => a.step === step && a.team === team).sort(byTime).at(-1)?.owner ?? undefined;
  const stepOwners = assignments.flatMap((a) => (a.step ? [{ step: a.step, team: a.team }] : [])).filter((x, i, all) => all.findIndex((y) => y.step === x.step && y.team === x.team) === i).flatMap((x) => {
    const owner = stepOwnerOf(x.step, x.team);
    return owner ? [{ ...x, owner }] : [];
  });
  const owners: TaskOwner[] = teams.flatMap((t) =>
    (t.snapshot?.tracker ?? []).map((r): TaskOwner => {
      const set = assignments.filter((a) => a.team === t.id && a.task === r.id).sort(byTime).at(-1);
      if (set) return { team: t.id, task: r.id, from: "site", ...(set.owner ? { owner: set.owner } : {}), ...(r.owner && r.owner !== set.owner ? { tracker: r.owner } : {}) };
      return { team: t.id, task: r.id, from: r.owner ? "tracker" : "none", ...(r.owner ? { owner: r.owner } : {}) };
    }),
  );
  const delegated: DelegatedTask[] = teams.flatMap((t) =>
    (t.snapshot?.tracker ?? []).flatMap((r): DelegatedTask[] => {
      const owner = owners.find((o) => o.team === t.id && o.task === r.id)?.owner;
      const lead = leadOf(t.id);
      if (!owner || owner === lead) return [];
      const person = roles.people.find((p) => p.user === owner);
      if (!person || !person.roles.includes("dev") || person.team !== t.id) {
        warnings.push(`${t.id} ${r.id} names ${owner} as its owner, who is not a developer of ${t.id} in roles.yaml`);
        return [];
      }
      const last = taskChecks.filter((c) => c.team === t.id && c.task === r.id).sort(byTime).at(-1);
      const check = last?.decision === "accept" ? "accepted" : last?.decision === "return" ? "returned" : r.status === "done" ? "awaits" : "working";
      // The title from the tracker, or from tasks.json when the snapshot keeps none.
      const title = r.title ?? t.snapshot?.tasks?.find((x) => x.id === r.id)?.title;
      return [{ team: t.id, task: r.id, ...(title ? { title } : {}), owner, ...(lead ? { lead } : {}), status: r.status, check, ...(last?.decision === "return" && last.reason ? { reason: last.reason } : {}) }];
    }),
  );
  /** A team's delegated tasks that keep implement open: done but not checked, or sent back. */
  const unchecked = (team: string) => delegated.filter((d) => d.team === team && (d.check === "awaits" || d.check === "returned"));
  function requiredSigners(step: FlowStep): { anyOf?: string[]; allOf?: string[] } {
    const gate = step.gate!;
    const orAllLeads = (users: string[]) => ({ allOf: users.length ? users : leads(teamIds) });
    switch (gate.by) {
      case "role":
        return { anyOf: peopleWithRole(gate.role) };
      case "team-leads":
        return { allOf: leads(teamIds) };
      case "other-team-leads":
        // With no contract team, or no team besides it, each team's own lead signs.
        return orAllLeads(leads(contractId ? teamIds.filter((t) => t !== contractId) : teamIds));
      case "contract-lead":
        return orAllLeads(leads(contractId ? [contractId] : teamIds));
    }
  }
  // A step that runs in the contract team's repository is that team's; any other Engineering step every team's.
  // A step of Engineering is each team's lead's, or the developer the lead gave it to; its gate stays with the leads.
  const stepPeople = (step: FlowStep): string[] =>
    step.role !== "dev"
      ? peopleWithRole(step.role)
      : (engine.steps[step.id]?.in === "contract" && contractId ? [contractId] : teamIds).map((t) => stepOwnerOf(step.id, t) ?? leadOf(t)).filter((u): u is string => !!u);

  // --- evidence

  const specsFiles = view.specs.list(dir).map((p) => p.slice(dir.length + 1));
  const sourcesFor = (where: string): TeamState[] => {
    if (where === "contract") return contractId ? teams.filter((t) => t.id === contractId) : teams;
    return teams;
  };

  function signoffEval(stepId: string): Eval {
    const step = flow.steps[index.get(stepId)!]!;
    if (!step.gate) return { level: "none" };
    const since = reopenedAt(stepId);
    let stale = false;
    const valid = signoffs.filter((e) => {
      if (e.step !== stepId || e.decision !== "pass") return false;
      if (since && e.at <= since) return false;
      if (e.file && e.hash) {
        const text = view.specs.read(e.file);
        if (text === undefined || contentHash(text) !== e.hash) {
          stale = true;
          return false;
        }
      }
      return true;
    });
    const signers = [...new Set(valid.map((e) => e.user))];
    const req = requiredSigners(step);
    const last = valid.sort(byTime).at(-1)?.user;
    if (req.anyOf) {
      const ok = signers.some((u) => req.anyOf!.includes(u));
      return ok ? { level: "full", by: last, source: "specs" } : { level: "none", stale, missingSigners: req.anyOf, humanMissing: [step.gate.role] };
    }
    const missing = req.allOf!.filter((u) => !signers.includes(u));
    if (req.allOf!.length > 0 && missing.length === 0) return { level: "full", by: last, source: "specs" };
    return { level: signers.length > 0 ? "partial" : "none", stale, missingSigners: missing, humanMissing: [step.gate.role] };
  }

  function atomEval(atom: Atom, where: string): Eval {
    switch (atom.kind) {
      case "file": {
        const match = picomatch(atom.glob, { dot: true });
        if (where === "specs") {
          const f = specsFiles.find((p) => match(p));
          return f ? { level: "full", source: "specs", by: view.specs.author?.(`${dir}/${f}`) } : { level: "none" };
        }
        const ts = sourcesFor(where);
        const have = ts.filter((t) => t.snapshot?.files.some((p) => match(p)));
        // The contract team's files also reach product-specs by the contract merge request.
        if (where === "contract") {
          const f = specsFiles.find((p) => match(p));
          if (f && contractId) return { level: "full", source: "specs", by: view.specs.author?.(`${dir}/${f}`) };
        }
        if (have.length === 0) return { level: "none" };
        const source = have.every((t) => t.source === "hub-state") ? "hub-state" : "local-clone";
        return { level: have.length === ts.length ? "full" : "partial", source, by: have[0]?.snapshot?.mr?.author };
      }
      case "section": {
        const text = view.specs.read(`${dir}/${atom.file}`);
        const found = text !== undefined && parseStructure(text).sections.some((s) => s.heading === `## ${atom.heading}`);
        return found ? { level: "full", source: "specs", by: view.specs.author?.(`${dir}/${atom.file}`) } : { level: "none" };
      }
      case "signoff":
        return signoffEval(atom.step);
      case "tracker-all-done": {
        const ts = sourcesFor(where);
        const rows = ts.map((t) => t.snapshot?.tracker);
        // Done, and every task a developer did for the lead is accepted by the lead.
        const allDone = rows.every((r) => r && r.length > 0 && r.every((x) => x.status === "done")) && ts.every((t) => !unchecked(t.id).length);
        // Progress is a task in progress, in review or done; one blocked by another team before work starts is not.
        const anyDone = rows.some((r) => r?.some((x) => ["in_progress", "review", "done"].includes(x.status)));
        return { level: allDone ? "full" : anyDone ? "partial" : "none", source: teamSource(ts) };
      }
      case "review-pass": {
        const ts = sourcesFor(where);
        const pass = ts.every((t) => t.snapshot?.review?.verdict === "PASS");
        const any = ts.some((t) => t.snapshot?.review);
        return { level: pass ? "full" : any ? "partial" : "none", source: teamSource(ts) };
      }
      case "mr-open": {
        const ts = sourcesFor(where);
        const open = ts.filter((t) => t.snapshot?.mr && t.snapshot.mr.state !== "closed");
        return { level: open.length === ts.length ? "full" : open.length ? "partial" : "none", source: teamSource(ts), by: open[0]?.snapshot?.mr?.author };
      }
      case "mr-contract": {
        // Phase 1a has no host API: the merged contract merge request is seen as the contract files on main.
        const f = specsFiles.find((p) => p.startsWith("contracts/"));
        return f ? { level: "full", source: "specs", by: view.specs.author?.(`${dir}/${f}`) } : { level: "none", awaits: "contract" };
      }
      case "release":
        return releaseEval(atom.what);
      case "route":
        return route === atom.route ? { level: "full", source: "specs", waived: true } : { level: "none" };
      case "finished":
        return lastEvent(atom.step)?.event === "finished" ? { level: "full", source: "hub-state" } : { level: "none" };
      case "tests-ci-green": {
        const latest = teamIds.map((id) => testRuns.filter((r) => r.team === id && r.source === "ci").sort(byTime).at(-1));
        const red = latest.flatMap((r, i) => (r?.result === "failed" ? [teamIds[i]!] : []));
        // A QA group's own tests of these teams: a red run stops the gate; a group that did not run them yet does not.
        for (const g of qaRepos) if (testRuns.filter((r) => r.team === g.id && r.source === "ci").sort(byTime).at(-1)?.result === "failed") red.push(g.id);
        const failed = (id: string) => testRuns.filter((r) => r.team === id && r.source === "ci").sort(byTime).at(-1)?.failed;
        if (red.length) return { level: "partial", blocked: `The latest CI run is red in ${listed(red.map((id) => (qaRepos.some((g) => g.id === id) ? `QA ${qaRepos.find((g) => g.id === id)!.name}` : teamNamed(id)) + (failed(id) ? ` (${failed(id)} failed)` : "")))}` };
        const green = latest.filter((r) => r?.result === "passed").length;
        return { level: green === teamIds.length ? "full" : green ? "partial" : "none" };
      }
    }
  }

  /** The groups of QA with a repository of their own that check a team of this feature. */
  const qaRepos = (config.qa ?? []).filter((g) => g.repo && g.checks.some((t) => teamIds.includes(t)));

  function releaseEval(what: string): Eval {
    switch (what) {
      case "staging-passed":
        return release?.staging?.smoke === "passed" ? { level: "full", source: "specs" } : { level: "none", humanMissing: ["ops"] };
      case "go":
        return release?.go?.value === "go" ? { level: "full", source: "specs", by: release.go.user } : { level: "none", humanMissing: ["pm"] };
      case "rolled-out": {
        const stage = release?.rollout?.stage ?? 0;
        const started = stage > 0 || !!inReleases?.some((p) => p.release?.rollout?.stage);
        return { level: stage >= 100 ? "full" : started ? "partial" : "none", source: "specs" };
      }
      case "watch-over": {
        const w = release?.watch;
        if (!w) return { level: "none" };
        const end = new Date(w.started);
        end.setUTCDate(end.getUTCDate() + w.days);
        return { level: new Date(view.now) >= end ? "full" : "partial", source: "specs" };
      }
    }
    return { level: "none" };
  }

  /** Whether one team's part of an atom is there; undefined when the atom is not about a team. */
  function teamHas(atom: Atom, t: TeamState): boolean | undefined {
    switch (atom.kind) {
      case "file":
        return !!t.snapshot?.files.some((p) => picomatch(atom.glob, { dot: true })(p));
      case "tracker-all-done": {
        const rows = t.snapshot?.tracker ?? [];
        return rows.length > 0 && rows.every((r) => r.status === "done") && !unchecked(t.id).length;
      }
      case "review-pass":
        return t.snapshot?.review?.verdict === "PASS";
      case "mr-open":
        return !!t.snapshot?.mr && t.snapshot.mr.state !== "closed";
      default:
        return undefined;
    }
  }
  /** The teams whose part of a step is finished, for a step that every team does in its own repository. */
  function finishedTeams(reqs: Requirement[], where: string): string[] {
    if (where !== "teams" || teams.length < 2) return [];
    const perTeam = reqs.filter((r) => r.anyOf.some((a) => teamHas(a, teams[0]!) !== undefined));
    return perTeam.length ? teams.filter((t) => perTeam.every((r) => r.anyOf.some((a) => teamHas(a, t)))).map((t) => t.id) : [];
  }

  function requirementEval(req: Requirement, where: string): Eval {
    const evals = req.anyOf.map((a) => atomEval(a, where));
    const order: Level[] = ["full", "partial", "none"];
    return evals.sort((a, b) => order.indexOf(a.level) - order.indexOf(b.level))[0]!;
  }

  // --- statuses

  const states: StepState[] = [];
  const evidenceOf: Level[] = [];
  for (const step of flow.steps) {
    const es = engine.steps[step.id];
    const reqs = es ? es.done_when : step.evidence ?? [];
    const where = es ? es.in : "specs";
    const evals = reqs.map((r) => requirementEval(r, where));
    const level: Level = evals.every((e) => e.level === "full") ? "full" : evals.some((e) => e.level !== "none" && !e.waived) ? "partial" : "none";
    evidenceOf.push(level);
    // The status is set in every branch below; "todo" is only the starting value.
    const state: StepState = { id: step.id, role: step.role, status: "todo" };
    const src = evals.find((e) => e.source)?.source;
    if (src) state.source = src;

    const ret = activeReturns.find((r) => r.to === step.id);
    const needsSignoff = !!step.gate && step.gate.role !== "auto" && step.kind === "engine" && !reqs.some((r) => r.anyOf.some((a) => a.kind === "signoff" && a.step === step.id));
    const gateEval = step.gate && step.gate.role !== "auto" ? signoffEval(step.id) : undefined;

    // Reworked: the stage finished again after the return, and its result is published (a team's snapshot newer than
    // that finish). The gate then waits for its signers again. A file that is still the one sent back is no rework,
    // whatever the event says: the result may never have been saved.
    const lastRun = lastEvent(step.id);
    // Clarify's only evidence is its own sign-off, so nothing else can be missing there.
    const ownGateOnly = !!gateEval && !needsSignoff && evals.length > 0 && evals.every((e) => e.level === "full" || !!e.missingSigners);
    // A return of a later step (the PM's of the size) names no file: the one this step was last signed on is meant.
    const sentBack = ret?.file ? ret : ret && ownGateOnly ? signoffs.filter((e) => e.step === step.id && e.decision === "pass" && e.file && e.at < ret.at).sort(byTime).at(-1) : undefined;
    const returnedFile = sentBack?.file ? (view.savedText?.(sentBack.file) ?? view.specs.read(sentBack.file)) : undefined;
    const reworked =
      !!ret && !(returnedFile !== undefined && contentHash(returnedFile) === sentBack!.hash) && lastRun?.event === "finished" && lastRun.at > ret.at && (level === "full" || ownGateOnly) && (!es || es.in === "specs" || sourcesFor(es.in).every((t) => t.source !== "hub-state" || (t.snapshot?.generated_at ?? "") >= lastRun.at));
    // Or whoever reworks it answered that nothing had to change, and why.
    const reply = ret ? signoffs.filter((e) => e.step === step.id && e.decision === "reply" && e.at > ret.at).sort(byTime).at(-1) : undefined;
    if (ret && gateEval?.level !== "full" && !reworked && !(reply && level === "full")) {
      Object.assign(state, { status: "returned", by: ret.user, reason: ret.reason, waitingOn: stepPeople(step) });
    } else if (feature?.ui === false && (step.id === "ux-flows" || step.id === "screens")) {
      Object.assign(state, { status: "skipped", reason: "No user interface: ui: false in feature.yaml" });
    } else if (step.id === "api" && !contractId) {
      Object.assign(state, { status: "skipped", reason: "No team of this feature publishes a contract" });
    } else if (level === "full") {
      if (needsSignoff && gateEval!.level !== "full") {
        Object.assign(state, { status: "signoff", waitingOn: gateEval!.missingSigners ?? [], ...(gateEval!.stale ? { stale: true, reason: "Changed since sign-off" } : {}), ...(reply ? { reason: `Answered the return ("${ret!.reason}"): ${reply.reason}`, by: reply.user } : reworked ? { reason: `Reworked after the return: ${ret!.reason}` } : {}) });
        const by = evals.find((e) => e.by)?.by;
        if (by) state.by = by;
      } else {
        state.status = "done";
        const by = (needsSignoff ? gateEval?.by : undefined) ?? [...evals].reverse().find((e) => e.by)?.by;
        if (by) state.by = by;
      }
    } else {
      const blocked = evals.find((e) => e.blocked)?.blocked ?? (step.id === "implement" ? implementBlocked() : undefined);
      const running = runningEvent(step.id);
      // A stage that finished and lacks only people's sign-offs waits for them (clarify's evidence is its sign-off).
      const finished = lastEvent(step.id)?.event === "finished";
      const humanOnly = (level === "partial" || (finished && evals.some((e) => e.missingSigners?.length))) && evals.every((e) => e.level === "full" || (e.humanMissing && !e.blocked));
      // The PO accepted and the PM said not now: the step waits for the PM's go, and everyone reads why.
      const goReq = reqs.findIndex((r) => r.anyOf.some((a) => a.kind === "release" && a.what === "go"));
      const noGo = goReq >= 0 && release?.go?.value === "no-go" && evals.every((e, k) => k === goReq || e.level === "full") ? release.go : undefined;
      if (noGo) Object.assign(state, { status: "blocked", waitingOn: peopleWithRole("pm"), by: noGo.user, reason: `No-go${noGo.reason ? `: ${noGo.reason}` : ""}` });
      else if (blocked) Object.assign(state, { status: "blocked", reason: blocked });
      else if (humanOnly) {
        const missing = evals.filter((e) => e.level !== "full");
        const stale = missing.some((e) => e.stale);
        Object.assign(state, { status: "signoff", waitingOn: [...new Set(missing.flatMap((e) => e.missingSigners ?? e.humanMissing!.flatMap(peopleWithRole)))], ...(stale ? { stale: true, reason: "Changed since sign-off" } : {}), ...(reworked ? { reason: `Reworked after the return: ${ret!.reason}` } : {}) });
      } else if (running || level === "partial" || (lastEvent(step.id)?.event === "finished" && !!es && es.in !== "specs")) {
        state.status = "running";
        const last = lastEvent(step.id);
        const by = running ? view.hubState?.author?.(`${eventsPath}#L${running.line}`) : last?.event === "finished" ? view.hubState?.author?.(`${eventsPath}#L${last.line}`) : evals.find((e) => e.by)?.by;
        if (by) state.by = by;
        // Every team does its own part: the step waits on the teams that are not done, not on whoever started it first.
        const doneTeams = finishedTeams(reqs, where);
        if (doneTeams.length && doneTeams.length < teams.length) {
          const left = teams.map((t) => t.id).filter((t) => !doneTeams.includes(t));
          const owners = (ids: string[]) => ids.map((t) => stepOwnerOf(step.id, t) ?? leadOf(t)).filter((u): u is string => !!u);
          state.teamsDone = doneTeams;
          state.waitingOn = owners(left);
          if (state.by && !state.waitingOn.includes(state.by)) delete state.by;
          state.reason = `Finished in ${listed(doneTeams.map(teamNamed))}; not yet in ${listed(left.map(teamNamed))}`;
        }
        // A review that asked for changes is not in progress: the team fixes what it found, then reviews again.
        const asked = reqs.some((r) => r.anyOf.some((a) => a.kind === "review-pass")) ? sourcesFor(where).flatMap((t) => (t.snapshot?.review?.verdict === "CHANGES REQUESTED" ? [{ team: t.id, file: t.snapshot.review.file }] : [])) : [];
        if (asked.length) {
          const left = teams.map((t) => t.id).filter((t) => !doneTeams.includes(t));
          state.changesAsked = asked;
          state.waitingOn = left.map((t) => stepOwnerOf(step.id, t) ?? leadOf(t)).filter((u): u is string => !!u);
          delete state.by;
          const quiet = left.filter((t) => !asked.some((a) => a.team === t));
          state.reason = `The review asked for changes in ${listed(asked.map((a) => teamNamed(a.team)))}: fix them, then review again${quiet.length ? `; no review yet in ${listed(quiet.map(teamNamed))}` : ""}`;
        }
        // The contract is written and only its merge request to product-specs is missing: the contract team's lead (or
        // whom the lead gave the step) opens it; nobody signs before it merges.
        if (!running && evals.some((e) => e.awaits === "contract") && evals.every((e) => e.level === "full" || e.awaits === "contract")) {
          Object.assign(state, { awaitsContract: true, waitingOn: stepPeople(step) });
          state.reason =
            evals.some((e) => e.source === "local-clone")
              ? `The contract is in a clone of the team's repository: push feat/${slug}, then open the contract merge request to product-specs`
              : "The contract is written: the contract merge request to product-specs, with sad.md, data-model.md and contracts/, completes the step";
        }
        // The stage finished in someone's clone of a team repository, and the team has not published it yet.
        else if (!running && last?.event === "finished" && es && es.in !== "specs") {
          state.unpublished = true;
          // A contract finished but not published yet: its merge request still completes the step.
          if (evals.some((e) => e.awaits === "contract")) state.awaitsContract = true;
          // On the machine that pushed it, the push is done and only the team's pipeline is left.
          const pushedHere = sourcesFor(es.in).filter((t) => view.teamClonePushed?.(t.id, slug)).map((t) => t.id);
          state.reason ??= pushedHere.length
            ? `Pushed: waiting for the ${pushedHere.join(" and ")} pipeline to publish it, usually a minute or two`
            : `Finished on ${String(last.at).slice(0, 10)}, not published yet: it shows here once feat/${slug} is pushed and the team's pipeline publishes it`;
        }
      } else {
        state.status = "todo";
        if (evals.some((e) => e.stale)) Object.assign(state, { stale: true, reason: "Changed since sign-off" });
      }
    }
    if (state.source === "local-clone") {
      const local = sourcesFor(where).filter((t) => t.source === "local-clone");
      if (local.length && local.every((t) => view.teamClonePushed?.(t.id, slug))) state.pushed = true;
    }
    states.push(state);
  }

  // Skipped or missed: no evidence while a later step has evidence. CI results alone do not count as
  // later evidence, because a green pipeline does not mean the human steps before it happened.
  const impliesProgress = (i: number) =>
    !(flow.steps[i]!.evidence ?? []).every((r) => r.anyOf.every((a) => a.kind === "tests-ci-green")) || !!engine.steps[flow.steps[i]!.id];
  states.forEach((s, i) => {
    // A step "running" only because hub_next handed it out, with no evidence, counts as not started here: the person
    // may have passed it by for a later step.
    const handedOutOnly = s.status === "running" && evidenceOf[i] === "none" && !!engine.steps[s.id]?.skippable_on?.includes(route);
    if (s.status !== "todo" && !handedOutOnly) return;
    const later = states.some((o, j) => j > i && impliesProgress(j) && (evidenceOf[j] !== "none" || ["done", "running", "signoff", "returned", "blocked"].includes(o.status)));
    if (!later) return;
    if (handedOutOnly) delete s.by;
    const skippable = engine.steps[s.id]?.skippable_on ?? [];
    if (skippable.includes(route)) {
      s.status = "skipped";
      s.reason = `Skipped on the ${route} route`;
    } else if (awaitsSignoff(project, { steps: [{ ...s, status: "ready" }] } as FeatureState, s.id)) {
      // Nothing to make, only a sign-off to give (the size): it can still be given, so it is asked for, not lost.
      s.status = "signoff";
      s.waitingOn = stepPeople(flow.steps[i]!);
      s.reason = `The feature went on without the sign-off of ${s.id}`;
      warnings.push(`Missed step: ${s.id}. ${s.reason}`);
    } else {
      s.status = "missed";
      s.reason = `${s.id} has no evidence, but later steps do, and the ${route} route requires it`;
      warnings.push(`Missed step: ${s.reason}`);
    }
  });

  // A gate that only reads CI (autotests) counts once the engine's stages before it are done (the code is written,
  // reviewed and shipped): a green pipeline on a feature's branch while it is still being designed says nothing. QA's
  // own steps may still be open: CI runs alongside verify.
  states.forEach((s, i) => {
    if (impliesProgress(i) || !["running", "done", "blocked"].includes(s.status)) return;
    if (states.slice(0, i).every((o) => !engine.steps[o.id] || ["done", "skipped"].includes(o.status))) return;
    s.status = "todo";
    delete s.by;
    delete s.reason;
  });

  // Ready: the first step still to do whose earlier steps are all done or skipped.
  const firstOpen = states.findIndex((s) => !["done", "skipped"].includes(s.status));
  if (firstOpen >= 0 && states[firstOpen]!.status === "todo") {
    const s = states[firstOpen]!;
    s.status = "ready";
    s.waitingOn = stepPeople(flow.steps[firstOpen]!);
  }

  // The rollout waits on whoever releases each team that is not out yet: Ops, or the lead of a mobile app.
  flow.steps.forEach((step, i) => {
    const s = states[i]!;
    if (!(step.evidence ?? []).some((r) => r.anyOf.some((a) => a.kind === "release" && a.what === "rolled-out")) || !["ready", "running"].includes(s.status)) return;
    const parts = inReleases ?? (ownRelease?.rollout ? [] : Object.keys(feature?.teams ?? {}).map((team) => ({ team, release: undefined })));
    const left = parts.filter((p) => (p.release?.rollout?.stage ?? 0) < 100);
    if (!left.length) return;
    const who = [...new Set(left.flatMap((p) => releasersOf(config, roles, p.team)))];
    if (who.length) s.waitingOn = who;
    if (!inReleases) return;
    delete s.by;
    const at = (p: (typeof parts)[number]) => (p.release ? (p.release.rollout?.stage ? `${teamNamed(p.team)} at ${p.release.rollout.stage}%` : `${teamNamed(p.team)} in ${p.release.version}, not out yet`) : `${teamNamed(p.team)} in no release yet`);
    s.reason = [...parts.filter((p) => !left.includes(p)).map((p) => `${teamNamed(p.team)} is live`), ...left.map(at)].join("; ");
  });

  // A step that waits on the tasks (implement): on each owner of an open task, on the lead for the tasks without one
  // and for each task that waits for the lead's check.
  flow.steps.forEach((step, i) => {
    const reqs = engine.steps[step.id]?.done_when ?? step.evidence ?? [];
    const s = states[i]!;
    if (!reqs.some((r) => r.anyOf.some((a) => a.kind === "tracker-all-done")) || !["ready", "running"].includes(s.status)) return;
    const who = new Set<string>();
    for (const t of teams)
      for (const r of t.snapshot?.tracker ?? []) {
        const d = delegated.find((x) => x.team === t.id && x.task === r.id);
        if (d?.check === "awaits") {
          if (d.lead) who.add(d.lead);
        } else if (d && d.check !== "accepted") who.add(d.owner);
        else if (!d && r.status !== "done") {
          const l = leadOf(t.id);
          if (l) who.add(l);
        }
      }
    if (who.size) s.waitingOn = [...who];
    const awaiting = delegated.filter((d) => d.check === "awaits");
    if (awaiting.length && !s.reason) s.reason = `Waiting for the lead's check: ${awaiting.map((d) => `${d.team} ${d.task}`).join(", ")}`;
  });

  // Who signs each gate that is still open: those it waits on at a sign-off, else everyone the gate needs.
  flow.steps.forEach((step, i) => {
    const s = states[i]!;
    if (!step.gate || step.gate.role === "auto" || ["done", "skipped"].includes(s.status)) return;
    if (s.status === "signoff") s.signers = s.waitingOn ?? [];
    else {
      const r = requiredSigners(step);
      s.signers = r.anyOf ?? r.allOf ?? [];
    }
  });

  // Open questions: the step a "before …" names (a step id, or an engine stage such as sdd:design), and whether it
  // has started already.
  const stepOfDue = (due: string | undefined): string | undefined => {
    const word = /before\s+`?(?:sdd:)?([a-z][a-z0-9-]*)`?/i.exec(due ?? "")?.[1]?.toLowerCase();
    if (!word) return undefined;
    if (flow.steps.some((s) => s.id === word)) return word;
    return Object.entries(engine.steps).find(([, e]) => e.stages.includes(word))?.[0];
  };
  const started = (id: string | undefined) => !!id && ["running", "signoff", "returned", "done", "blocked", "missed"].includes(states.find((s) => s.id === id)?.status ?? "");
  const userOf = (owner: string | undefined) => {
    // The username first ("olena.k (PO)"), or the only one named anywhere ("Web lead (petro.v)").
    const named = (owner ?? "").split(/[^\w.-]+/).filter((w) => roles.people.some((p) => p.user === w));
    const first = owner?.split(/\s+/)[0];
    return named.length && named[0] === first ? first : new Set(named).size === 1 ? named[0] : undefined;
  };
  const specText = view.specs.read(`${dir}/spec.md`);
  const questions: OpenQuestion[] = [
    ...(specText ? parseSpecQuestions(specText) : []).map((q): OpenQuestion => {
      const before = stepOfDue(q.due);
      const user = userOf(q.owner);
      return { from: "spec", n: q.n, text: q.text, open: q.open, ...(q.owner ? { owner: q.owner } : {}), ...(user ? { user } : {}), ...(q.due ? { due: q.due } : {}), ...(before ? { before } : {}), overdue: q.open && started(before), ...(q.answer ? { answer: q.answer } : {}) };
    }),
    ...teams.flatMap((t) =>
      (t.snapshot?.open_items ?? []).map((x): OpenQuestion => {
        // Due before a step's sign-off: settled before the next step can start, which the sign-off lets happen.
        const gateAt = x.gate ? flow.steps.findIndex((s) => s.id === x.gate) : -1;
        const after = gateAt >= 0 ? flow.steps.slice(gateAt + 1).find((s) => states.find((y) => y.id === s.id)?.status !== "skipped")?.id : undefined;
        const before = x.before && flow.steps.some((s) => s.id === x.before) ? x.before : after;
        const due = x.before ? `before ${x.before}` : x.gate ? `before the ${x.gate} sign-off` : undefined;
        const user = userOf(x.owner);
        return { from: t.id, text: x.text, open: true, ...(x.owner ? { owner: x.owner } : {}), ...(user ? { user } : {}), ...(due ? { due } : {}), ...(before ? { before } : {}), overdue: started(before), ...(x.file ? { file: x.file } : {}) };
      }),
    ),
  ].sort((a, b) => Number(b.open) - Number(a.open));

  const active = ["running", "signoff", "returned", "blocked", "missed"];
  // A gate that only reads CI is not where the feature is while a step before it is still open.
  const openBefore = (i: number) => states.slice(0, i).some((s) => !["done", "skipped"].includes(s.status));
  // A step every team does in its own repository, while some teams are done with it and others are not: the teams that
  // are done go on to the next such steps, up to the first step that is not each team's own.
  const reqsOf = (i: number) => engine.steps[flow.steps[i]!.id]?.done_when ?? [];
  const ownPart = (i: number) => (engine.steps[flow.steps[i]!.id]?.in === "teams" ? finishedTeams(reqsOf(i), "teams") : []);
  const splitAt = states.findIndex((s, i) => {
    const done = ["running", "blocked"].includes(s.status) ? ownPart(i) : [];
    return done.length > 0 && done.length < teams.length;
  });
  const aheadSteps: number[] = [];
  if (splitAt >= 0) for (let i = splitAt + 1; i < flow.steps.length && engine.steps[flow.steps[i]!.id]?.in === "teams"; i++) aheadSteps.push(i);
  const ahead: FeatureState["ahead"] =
    splitAt < 0
      ? []
      : ownPart(splitAt).flatMap((team) => {
          const next = aheadSteps.find((i) => !ownPart(i).includes(team));
          if (next === undefined) return [];
          const step = flow.steps[next]!.id;
          const owner = stepOwnerOf(step, team) ?? leadOf(team);
          return [{ team, step, from: flow.steps[splitAt]!.id, ...(owner ? { owner } : {}) }];
        });
  // The feature stays at the step the other teams are at, unless one of them was further already (its review asked for
  // changes, and the tasks that came from it are open).
  const behind = splitAt < 0 ? [] : teams.filter((t) => !ownPart(splitAt).includes(t.id));
  const reached = (i: number) => behind.some((t) => reqsOf(i).some((r) => r.anyOf.some((a) => (a.kind === "review-pass" && !!t.snapshot?.review) || (a.kind === "mr-open" && !!t.snapshot?.mr && t.snapshot.mr.state !== "closed"))));
  // Where only the teams that went ahead are: none of the others came to that step, or to one after it.
  const tooFar = aheadSteps.filter((i) => !aheadSteps.some((j) => j >= i && reached(j)));
  const lastActive = states.findLast((s, i) => active.includes(s.status) && (impliesProgress(i) || !openBefore(i)) && !tooFar.includes(i));
  // The teams whose latest CI run failed, once everything is built: a red run in the middle of the work is normal.
  const builtAt = flow.steps.findIndex((s) => (engine.steps[s.id]?.done_when ?? []).some((q) => q.anyOf.some((a) => a.kind === "tracker-all-done")));
  const redCi =
    builtAt >= 0 && states[builtAt]!.status === "done" && states.at(-1)?.status !== "done"
      ? teamIds.flatMap((id) => {
          const run = testRuns.filter((x) => x.team === id && x.source === "ci").sort(byTime).at(-1);
          return run?.result === "failed" ? [{ team: id, ...(run.url ? { url: run.url } : {}), ...(leadOf(id) ? { lead: leadOf(id)! } : {}) }] : [];
        })
      : [];
  states.forEach((s, i) => {
    if (s.status === "blocked" && !impliesProgress(i)) s.waitingOn = redCi.length ? redCi.flatMap((x) => (x.lead ? [x.lead] : [])) : peopleWithRole("qa");
  });
  const released = states.at(-1)?.status === "done";
  const current = released ? "released" : lastActive?.id ?? states.find((s) => s.status === "ready")?.id ?? states.find((s) => s.status === "todo")?.id ?? "released";

  // The shared files a team builds from come by hub-fanout's merge request, which its lead merges. A team whose
  // published branch has an older copy, or none, builds on what product-specs no longer says. The contract is its
  // team's own work, so its copy there may be newer. A snapshot without the hashes (an older hub-report) says nothing.
  const atStep = engine.steps[current];
  const mainShared = specsFiles.filter(isShared);
  const sharedBehind: FeatureState["sharedBehind"] =
    !atStep || atStep.in === "specs" || states.find((s) => s.id === current)?.status === "signoff"
      ? []
      : sourcesFor(atStep.in).flatMap((t) => {
          const has = t.snapshot?.shared;
          if (!has || t.snapshot?.mr?.state === "merged" || ownPart(flow.steps.findIndex((s) => s.id === current)).includes(t.id)) return [];
          const files = mainShared.filter((f) => !(t.id === contractId && f.startsWith("contracts/")) && has[f] !== contentHash(view.specs.read(`${dir}/${f}`) ?? ""));
          return files.length ? [{ team: t.id, files, ...(leadOf(t.id) ? { lead: leadOf(t.id)! } : {}) }] : [];
        });

  const bugWork = released
    ? []
    : bugs.map((b) => b.front).filter((b) => b.status === "open" || b.status === "fixing" || b.status === "retest").sort((a, b) => a.id.localeCompare(b.id)).map((b) => ({ id: b.id, title: b.title, team: b.team, ...(leadOf(b.team) ? { lead: leadOf(b.team)! } : {}), fixed: b.status === "retest" }));
  // QA checked everything and only failures are left, none of them fixed yet: verify waits for the teams that fix.
  const verify = states.find((s) => s.id === "verify");
  const toFix = bugWork.filter((b) => !b.fixed);
  if (current === "verify" && verify && toFix.length === bugWork.length && toFix.length) {
    const kinds = platformsOf(config, { teams } as unknown as FeatureState);
    const { criteria, recheck } = verificationMatrix(view.specs, slug, kinds);
    const cells = criteria.flatMap((c) => kinds.map((p) => c.cells[p]));
    // The bugs of each cell that failed, or that passed before its bug was found.
    const failed = criteria.flatMap((c) => kinds.flatMap((p) => (c.cells[p]?.verdict === "fail" ? [c.cells[p]!.bugs] : recheck[`${c.id}|${p}`] ? [recheck[`${c.id}|${p}`]] : [])));
    const known = failed.every((ids) => ids?.every((id) => toFix.some((b) => b.id === id)));
    // Or QA returned it from the final check: the bugs come first, then the retest.
    if (verify.status === "returned" || (failed.length && known && cells.every((c) => c))) {
      verify.waitingOn = [...new Set(toFix.flatMap((b) => (b.lead ? [b.lead] : [])))];
      // A returned verify keeps QA's reason: it says what the bugs are about.
      if (verify.status !== "returned") {
        verify.status = "running";
        verify.reason = `${toFix.map((b) => b.id).join(", ")} to fix, then QA retests`;
      }
    }
  }

  // QA's groups name their people: what these teams need from QA waits for them. Any QA may still sign.
  const qa = peopleWithRole("qa");
  const mine = qa.filter((u) => config.qa?.some((g) => g.people?.includes(u) && g.checks.some((t) => teamIds.includes(t))));
  if (mine.length) for (const s of states) if (s.waitingOn?.length && s.waitingOn.every((u) => qa.includes(u)) && s.waitingOn.some((u) => mine.includes(u))) s.waitingOn = s.waitingOn.filter((u) => mine.includes(u));

  if (routeText === undefined && feature) warnings.push("No .route: the route counts as standard");

  // SDD's own no-UI signal for screens is target_surfaces in sad.md; check it against feature.yaml.
  // Each team designs its own surfaces (the contract team's backend, the web team's web app): the feature's are all
  // of them, and they say "no user interface" only once every team declared its own.
  // sad.md in product-specs is the contract team's (copied at the api step): it speaks for that team.
  const specsSad = view.specs.read(`${dir}/sad.md`);
  const specsSurfaces = specsSad === undefined ? undefined : readTargetSurfaces(specsSad);
  const declared = teams.map((t) => t.snapshot?.target_surfaces ?? (t.id === contractId ? specsSurfaces : undefined));
  if (!teams.length && specsSurfaces) declared.push(specsSurfaces);
  const all = [...new Set(declared.flatMap((d) => d ?? []))];
  const anyUi = all.some((x) => (UI_SURFACES as readonly string[]).includes(x));
  const surfaces = declared.length && (anyUi || declared.every((d) => d)) ? all : undefined;
  if (surfaces) {
    const hasUi = surfaces.some((s) => (UI_SURFACES as readonly string[]).includes(s));
    if (feature?.ui === false && hasUi)
      warnings.push(`feature.yaml says ui: false, but sad.md declares a user interface (${surfaces.join(", ")})`);
    if (feature && feature.ui !== false && !hasUi)
      warnings.push(`sad.md declares no user interface (${surfaces.join(", ")}): set ui: false in feature.yaml so ux-flows and screens show as skipped`);
  }

  const lead = featureTime(events, view.now, released ? release?.watch?.started : undefined);
  const watchEnd = release?.watch ? new Date(Date.parse(release.watch.started) + release.watch.days * 86_400_000) : undefined;
  const watch =
    release?.watch && watchEnd && new Date(view.now) < watchEnd
      ? { from: String(release.watch.started).slice(0, 10), until: watchEnd.toISOString().slice(0, 10), days: release.watch.days, left: Math.ceil((watchEnd.getTime() - Date.parse(view.now)) / 86_400_000) }
      : undefined;
  const times = stepTimes(events, view.now).filter((t) => states.find((s) => s.id === t.step)?.status !== "skipped");
  // After the rollout, a change belongs to the next feature: nothing is rechecked once the release is under way.
  const rechecks =
    released || watch || states.find((s) => s.id === "release")?.status === "running"
      ? []
      : rechecksFor({
          specs: view.specs,
          slug,
          done: new Set(states.filter((x) => x.status === "done").map((x) => x.id)),
          signoffs,
          teams: teams.map((t) => {
            // The later of when its tasks.json last changed (hub-report reads its history) and when its people last
            // finished the tasks stage: a rerun that left the tasks as they were also counts.
            const finished = [t.snapshot?.tasks_changed_at ?? undefined, tasksFinishedBy(t.id)].filter((v): v is string => !!v).sort().at(-1);
            return { id: t.id, acs: t.snapshot?.tasks ? t.snapshot.tasks.flatMap((x) => x.acs) : null, ...(finished ? { finished } : {}), ...(t.snapshot?.settled_work ? { settled: t.snapshot.settled_work } : {}) };
          }),
          ...(contractId ? { contractTeam: contractId } : {}),
          ...(times.find((t) => t.step === "tasks")?.finished ? { tasksFinished: times.find((t) => t.step === "tasks")!.finished! } : {}),
          teamOf: (user) => roles.people.find((p) => p.user === user)?.team,
        });
  for (const r of rechecks) {
    const st = states.find((x) => x.id === r.step);
    if (st) st.recheck = true;
  }
  return {
    slug,
    ...(feature?.title ? { title: feature.title } : {}),
    ...(size ? { size } : {}),
    route,
    routeDefaulted: routeRead === undefined,
    steps: states,
    current,
    redCi,
    bugWork,
    ahead,
    sharedBehind,
    cycle,
    contractTeam: contractId,
    ...(watch ? { watch } : {}),
    teams,
    waits,
    testRuns,
    bugs: bugs.map((b) => ({ ...b.front, ...(b.body.trim() ? { body: b.body.trim() } : {}) })).sort((a, b) => a.id.localeCompare(b.id)),
    blockingBugs,
    warnings,
    issues,
    // A step skipped after hub_next handed it out has no time of its own.
    times,
    rechecks,
    waited: contractId ? waitedFor(teams, contractId, view.now) : [],
    delegated,
    owners,
    stepOwners,
    questions,
    ...(lead ? { leadTime: lead } : {}),
  };

  // --- helpers that read the state above

  /** When someone of a team last finished the tasks stage: the event line's git author names the person. */
  function tasksFinishedBy(team: string): string | undefined {
    return events
      .filter((e) => e.step === "tasks" && e.event === "finished")
      .filter((e) => roles.people.find((p) => p.user === view.hubState?.author?.(`${eventsPath}#L${e.line}`))?.team === team)
      .map((e) => e.at)
      .sort()
      .at(-1);
  }

  function lastEvent(stepId: string): HubEventLine | undefined {
    return events.filter((e) => e.step === stepId).sort(byTime).at(-1);
  }

  function runningEvent(stepId: string): HubEventLine | undefined {
    const last = lastEvent(stepId);
    return last?.event === "started" ? last : undefined;
  }

  /** A team as people write it: iOS, not ios. */
  function teamNamed(id: string): string {
    return project.config.teams.find((t) => t.id === id)?.name ?? id;
  }

  function implementBlocked(): string | undefined {
    for (const t of teams) {
      const open = (t.snapshot?.tracker ?? []).filter((r) => r.status !== "done");
      if (open.length === 0) continue;
      const waiting = open.filter((r) => waits.some((w) => w.team === t.id && w.task === r.id && !w.done));
      if (waiting.length === open.length) {
        const on = [...new Set(waits.filter((w) => w.team === t.id && !w.done).map((w) => w.on))];
        return `${teamNamed(t.id)} waits for ${listed(on.map((x) => { const [team, task] = x.split(":") as [string, string]; return `${teamNamed(team)} ${task}`; }))}`;
      }
    }
    return undefined;
  }
}

function teamSource(ts: TeamState[]): StepState["source"] | undefined {
  const s = ts.filter((t) => t.snapshot);
  if (s.length === 0) return undefined;
  return s.every((t) => t.source === "hub-state") ? "hub-state" : "local-clone";
}

const byTime = (a: { at: string }, b: { at: string }) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);
