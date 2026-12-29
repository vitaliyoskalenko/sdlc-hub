// The API of the local server, and the live change events. Saves go through actions that push a merge request.

import { SAMPLE } from "./where.ts";

import type { LimitRule, Limits } from "@sdlc-hub/core/limits-rules";

export type StepStatus = "done" | "running" | "signoff" | "returned" | "blocked" | "ready" | "todo" | "skipped" | "missed";
export type Assistant = "claude" | "codex" | "cursor";

export interface Person {
  user: string;
  name: string;
  roles: string[];
  team: string | null;
  lead: boolean;
  assistant?: Assistant;
}

export type GuardCheck = "files" | "signoffs" | "pushers" | "members";
export interface Price {
  input: number;
  cache_write_5m: number;
  cache_write_1h: number;
  cache_read: number;
  output: number;
}

export interface Session {
  me: (Person & { assistant: Assistant }) | null;
  demo: boolean;
  people: Person[];
  problem?: string;
}

export interface FlowStep {
  id: string;
  role: string;
  kind: "engine" | "hub";
  llm: boolean;
  gate: { role: string; by: string; text: string; returns_to?: string } | null;
  stages: string[];
  /** Where an engine step runs: specs, contract (the contract team's repository), teams (each team's). */
  in: string | null;
}

export interface Team {
  id: string;
  name: string;
  repo: string;
  kind: string;
  api_contract?: boolean;
  /** Who releases it: Ops or its lead. */
  released_by?: "ops" | "lead";
  /** The command for the team's autotests, for a local run. */
  test?: string;
}

export interface McpServer {
  url?: string;
  command?: string;
  args?: string[];
  roles: string[];
  steps?: string[];
  purpose?: string;
}

/** One check of the person's assistant: see packages/cli/src/readiness.ts. */
export interface ReadyCheck {
  id: string;
  kind: "assistant" | "signin" | "plugin" | "engine" | "mcp";
  label: string;
  ok: boolean | null;
  text: string;
  blocks: "all" | "stages" | "none";
  fix?: string;
  copy?: string;
  purpose?: string;
  connect?: string;
}
export interface Readiness {
  assistant: Assistant;
  name: string;
  checks: ReadyCheck[];
  at: string;
}

export type AdoptState = "todo" | "done" | "differs" | "no-feature" | "exists" | "info";
export type AdoptItem = (
  | { kind: "link"; feature: string; links: Record<string, string> }
  | { kind: "feature"; slug: string; title: string; links?: Record<string, string> }
  | { kind: "design-system"; content: string }
  | { kind: "unmatched"; link?: string }
) & { name: string; why?: string; state: AdoptState; roles: string[] };
export interface AdoptSource {
  source: "figma" | "jira" | "taskme" | "confluence" | "repos";
  readAt?: string;
  items?: AdoptItem[];
  error?: string;
  report: string | null;
}

export type Messenger = "slack" | "discord" | "rocketchat";
export type NotifySend = "needs" | "everything" | "releases";

export interface QaGroup {
  id: string;
  name: string;
  checks: string[];
  repo?: string;
  /** How its tests run on a person's computer. */
  test?: string;
  /** Its people; every QA when absent. */
  people?: string[];
}

export interface TestCase {
  id: string;
  title: string;
  ac?: string;
  on?: string[];
  steps?: string;
  expect: string;
  run: "person" | "autotest";
  test?: string;
  from?: string;
  by: string;
  at: string;
}

export interface ServerInfo {
  id: string;
  url: string;
  kind: "dev" | "staging" | "production";
  team?: string;
  hold?: boolean;
  /** The QA groups whose tests run after a deploy to it. */
  tests?: string[];
  held: { feature: string; title: string; by: string; tester?: string; at: string; /** Who waits for it, first come first. */ next?: { feature: string; title: string; by: string; tester?: string; at: string }[] } | null;
}

export interface ProjectInfo {
  project: { name: string; provider: "gitlab" | "github"; host: string; namespace: string; repo: string };
  flow: { lanes: string[]; watchDays: number; steps: FlowStep[] };
  teams: Team[];
  people: (Person & { assistant: Assistant })[];
  engine: { id: string; source: string; version: string; invoke: Record<Assistant, string>; requires?: Partial<Record<Assistant, { check: string; install?: string[]; hint?: string }>> };
  /** The MCP servers of the project (config.yaml mcp:), and the ones the hub knows for Settings. */
  mcp?: Record<string, McpServer>;
  mcpPresets?: { id: string; name: string; use: string; server: McpServer; suggested: boolean }[];
  tracker: { type: "none" | "jira" | "taskme"; url?: string; project_key?: string; mirror_bugs?: boolean; mirror_tasks?: boolean };
  /** The team's messenger, the CI variable of its address, and how the last messages went. */
  notify?: {
    to: Messenger | null;
    channel?: string;
    send: NotifySend;
    quiet?: { from: string; to: string; zone: string; weekends?: boolean };
    remind_days?: number;
    options: { id: Messenger; name: string; variable: string }[];
    /** A message has reached this messenger. */
    reached: boolean;
    last: { at: string; text: string; more?: number; error?: string }[];
  };
  /** Restrictions for the assistants: the project's, and what each team added. */
  limits?: { project: Limits; teams: Record<string, LimitRule[]> };
  /** The groups of QA (absent in an older sample). */
  qaGroups?: QaGroup[];
  /** The servers of config.yaml, each with the feature that holds it now, and the sign-off that frees it. */
  servers?: ServerInfo[];
  holdUntil?: "verify" | "qa-final";
  headless: boolean;
  settings: {
    assistants: Assistant[];
    links: { confluence?: string; figma?: string };
    guard: { mode: "enforce" | "advisory"; checks: Record<GuardCheck, boolean> };
    autoMerge: boolean;
    engine: string;
    prices: { asOf: string; defaults: Record<string, Price>; overrides: Record<string, Price> };
  };
  rules: { roles: Record<string, string[]>; lead: string[]; contractLead: string[] };
}

export interface Summary {
  slug: string;
  title: string;
  size: string | null;
  route: string;
  routeDefaulted: boolean;
  current: string;
  index: number;
  status: StepStatus;
  role: string | null;
  waitingOn: string[];
  by: string | null;
  reason: string | null;
  released: boolean;
  progress: number;
  waits: number;
  blockingBugs: string[];
  /** While the rollout is watched: from, until (YYYY-MM-DD), its length and the days left. */
  watch: { from: string; until: string; days: number; left: number } | null;
  /** Documents built on an older version of what they depend on, until the owner reruns the step or confirms it. */
  rechecks: Recheck[];
  cycle: number;
  warnings: number;
  statuses: StepStatus[];
  crossWaits: { on: string; teams: string[]; tasks: { team: string; task: string }[] }[];
  delegated: DelegatedTask[];
  stepOwners: { step: string; team: string; owner: string }[];
  /** The current step finished in someone's clone of a team repository, not published yet. */
  /** The teams whose latest review asked for changes. */
  changesAsked: string[];
  /** The teams whose latest CI run failed after everything was built. */
  redCi: { team: string; url?: string; lead?: string }[];
  /** The bugs still to fix or to retest, each with the lead of the team that owns it (absent in an older sample). */
  bugWork?: { id: string; title: string; team: string; lead?: string; fixed: boolean }[];
  /** Teams done with a step other teams are still at, and the step they go on with (absent in an older sample). */
  ahead?: { team: string; step: string; from: string; owner?: string; /** Its review asked for changes. */ changes?: boolean }[];
  /** Teams whose published branch has older shared files than product-specs (absent in an older sample). */
  sharedBehind?: { team: string; files: string[]; lead?: string }[];
  unpublished: boolean;
  /** The current step's evidence is only in this machine's clone of a team repository, not published yet. */
  /** Steps before the current one that came back: changed since their sign-off, or returned (absent in an older sample). */
  earlier?: { step: string; status: "signoff" | "returned"; waitingOn: string[]; reason: string | null; /** It changed after its sign-off; without it, the gate is still to be signed the first time. */ stale?: boolean }[];
  localOnly: boolean;
  /** That clone is pushed: only the team's pipeline is left to publish it (absent in an older sample). */
  pushed?: boolean;
  /** The open questions, for their owners' next actions on Home. */
  questions: OpenQuestion[];
}

/** A task the lead gave to another developer, and where the lead's check of it stands. */
export interface DelegatedTask {
  team: string;
  task: string;
  title?: string;
  owner: string;
  lead?: string;
  status: string;
  check: "working" | "awaits" | "returned" | "accepted";
  reason?: string;
}

export interface StepState {
  id: string;
  role: string;
  status: StepStatus;
  by?: string;
  source?: "specs" | "hub-state" | "local-clone";
  waitingOn?: string[];
  /** Running in every team's repository: the teams whose part is finished, when not all are. */
  teamsDone?: string[];
  changesAsked?: { team: string; file: string }[];
  reason?: string;
  stale?: boolean;
  /** Done, but something its document is built on changed after it landed. */
  recheck?: boolean;
  /** Read from this machine's clone, which is pushed: only the team's pipeline is left to publish it. */
  pushed?: boolean;
  /** Finished in someone's clone of a team repository, not published by the team's pipeline yet. */
  unpublished?: boolean;
  /** Who signs the step's gate: after a return, waitingOn is whoever reworks it, not the signers. */
  signers?: string[];
  /** The contract is written; its merge request to product-specs, which completes the step, is not merged. */
  awaitsContract?: boolean;
}

/** A story or criterion before and after a change of the spec; one side is absent when it was added or removed. */
export interface SpecChange {
  id: string;
  before?: string;
  after?: string;
}

export interface Recheck {
  step: string;
  /** The document's repository path, or the team for one team's tasks. */
  file: string;
  team?: string;
  because: { file: string; ids: string[]; at: string; by?: string; texts?: SpecChange[]; /** A settled item of the team's design that needs a task. */ answer?: { text: string; outcome: string } }[];
}

export interface TrackerRow {
  id: string;
  title?: string;
  status: "todo" | "in_progress" | "blocked" | "review" | "done";
  blocked_by: string[];
  /** The developer the lead gave the task to (the tracker's Owner column). */
  owner?: string;
}

export interface SddTask {
  id: string;
  title: string;
  layer: string;
  deps: string[];
  acs: string[];
}

export interface TeamState {
  id: string;
  source: "hub-state" | "local-clone" | "none";
  snapshot?: { files: string[]; generated_at?: string; tasks: SddTask[] | null; tracker: TrackerRow[] | null; review: { file: string; verdict: string } | null; mr: { iid: number; state: string; author?: string } | null };
}

export interface TestRun {
  source: "ci" | "local";
  team: string;
  platform?: string;
  result: "passed" | "failed";
  passed?: number;
  failed?: number;
  skipped?: number;
  /** Each test when the run left a report, the failed first. */
  tests?: { name: string; result: "passed" | "failed" | "skipped"; message?: string; ms?: number }[];
  at: string;
  url?: string;
  ref?: string;
  user?: string;
  /** The server a local run tested. */
  server?: string;
}

/** One line of a feature's activity. */
export interface Activity {
  at: string;
  kind: "decision" | "work" | "test" | "release";
  user?: string;
  team?: string;
  text: string;
  more?: string;
  url?: string;
  tone?: "ok" | "bad";
}

export interface FeatureState {
  bugWork?: { id: string; title: string; team: string; lead?: string; fixed: boolean }[];
  /** Teams done with a step other teams are still at, and the step they go on with (absent in an older sample). */
  ahead?: { team: string; step: string; from: string; owner?: string }[];
  /** Teams whose published branch has older shared files than product-specs (absent in an older sample). */
  sharedBehind?: { team: string; files: string[]; lead?: string }[];
  redCi?: { team: string; url?: string; lead?: string }[];
  slug: string;
  title?: string;
  size?: string;
  route: string;
  routeDefaulted: boolean;
  steps: StepState[];
  current: string;
  cycle: number;
  contractTeam: string | null;
  teams: TeamState[];
  waits: { team: string; task: string; on: string; known: boolean; done: boolean }[];
  testRuns: TestRun[];
  bugs: { id: string; title: string; ac?: string; platforms?: string[]; team: string; severity: string; status: string; body?: string; reason?: string }[];
  blockingBugs: string[];
  warnings: string[];
  issues: { level: string; file: string; line?: number; message: string }[];
  /** From the stage events in hub-state. */
  times: { step: string; started: string; finished?: string; hours: number }[];
  rechecks: Recheck[];
  leadTime?: { started: string; finished?: string; days: number };
  waited: { team: string; days: number; waiting: boolean }[];
  delegated: DelegatedTask[];
  /** Each task's owner: from the site over the tracker's Owner column; none is the lead's. */
  owners: { team: string; task: string; owner?: string; from: "site" | "tracker" | "none"; tracker?: string }[];
  /** Steps of Engineering a lead gave to a developer of the team. */
  stepOwners: { step: string; team: string; owner: string }[];
  questions: OpenQuestion[];
}

/** A question still to settle: from the spec, or from a team's sad.md risks table. */
export interface OpenQuestion {
  from: string;
  n?: number;
  text: string;
  open: boolean;
  owner?: string;
  user?: string;
  due?: string;
  before?: string;
  overdue: boolean;
  answer?: string;
  /** A team's item: the file it is written in, relative to the feature's folder; sad.md unless said. */
  file?: string;
}

export interface FeatureFile {
  title: string;
  owner: string;
  teams?: Record<string, { lead: string }>;
  links?: { jira?: string; taskme?: string; confluence?: string; figma?: string; staging?: string };
  estimate?: { days?: number; tokens_m?: [number, number] };
  ui?: boolean;
}

/** A feature's design: the tool, the pinned version, and the snapshots stamped into screens.md. */
export interface FeatureDesign {
  tool?: string;
  file?: string;
  version?: string;
  hash?: string;
  stamped?: string;
  matches: boolean;
  snapshots: { screen: string; name: string; state: string; ref: string; path: string }[];
  missing: string[];
  /** What changed since the last sign-off of screens, when screens.md did: before is false for a new image. */
  since?: { at: string; user: string; changed: { path: string; before: boolean }[] };
  /** The files developers build the UI from: HTML, SVG, CSS, tokens, the .pen file (absent in an older sample). */
  files?: { path: string; kind: string }[];
  /** How the screens lead to one another (absent in an older sample). */
  map?: { nodes: { id: string; name: string }[]; edges: { from: string; to: string; label: string }[] };
}

export interface FeatureDetail {
  feature: FeatureFile | null;
  state: FeatureState;
  summary: Summary;
  /** edit: what the viewer may edit of the document on the site, or why not (absent in an older sample). */
  documents: { path: string; owner: string; signoff: "current" | "stale" | "none"; edit?: EditScope; /** What changed since its last sign-off, when it is stale. */ changes?: { at: string; user: string; total: number; lines: { was: string; now: string }[] } }[];
  /** Steps whose gate waits for a sign-off now. */
  awaiting: string[];
  /** The approved design: screens.md's manifest and its snapshots (absent in an older sample). */
  design?: FeatureDesign | null;
  /** The step the contract merge request completes, or null (absent in an older sample). */
  contractStep?: string | null;
  qa: { matrix: Matrix; decisions: SignoffEntry[] };
  release: ReleaseInfo;
  /** Which release takes it out in each team; null until a team release names it. */
  teamReleases?: { team: string; releasers: string[]; release?: { id: string; version: string; stage: number; sent?: string } }[] | null;
  /** QA's test cases (absent in an older sample). */
  cases?: TestCase[];
  /** The test builds of the apps, newest last (absent in an older sample). */
  builds?: { team: string; version: string; url: string; by: string; at: string; fixes?: string[] }[];
}

/** A feature (its slug) or a fix (slug/BUG-0001) of a team release. */
export interface ReleaseItem {
  id: string;
  title: string;
  feature?: string;
  ready: boolean;
}

export interface TeamReleaseRow {
  id: string;
  team: string;
  version: string;
  created: { by: string; at: string };
  features: string[];
  bugs: string[];
  notes: string;
  sent?: string;
  rollout?: { stage: number; at: string; by: string };
  items: ReleaseItem[];
  /** The notes the list alone gives. */
  draft: string;
  watchEnds: string | null;
}

export interface ReleasesInfo {
  releases: { summary: Summary; release: Omit<ReleaseInfo, "now">; /** Released team by team: the teams at 100% (absent in an older sample). */ out?: { live: number; of: number } | null }[];
  now: string;
  /** Absent in an older sample. */
  teamReleases?: TeamReleaseRow[];
  waiting?: { team: string; releasers: string[]; items: ReleaseItem[] }[];
}

export interface VerdictRecord {
  ac: string;
  platform: string;
  verdict: "pass" | "fail" | "na";
  bugs?: string[];
  user: string;
  at: string;
}

export interface Matrix {
  platforms: string[];
  /** kind: the label of the criterion's heading in SDD's spec (happy path, error…). */
  criteria: { id: string; text: string; kind?: string; cells: Record<string, VerdictRecord | null> }[];
  complete: boolean;
  open: string[];
  /** The bugs found after a cell's pass, by "AC-03|web": QA checks it again. */
  recheck: Record<string, string[]>;
}

export interface SignoffEntry {
  step: string;
  user: string;
  at: string;
  decision: "pass" | "return" | "confirm" | "reply";
  reason?: string;
  bugs?: string[];
  cycle?: number;
}

export interface ReleaseInfo {
  staging?: { smoke: "pending" | "passed" | "failed"; at?: string };
  checklist: { item: string; done: boolean; user?: string; at?: string }[];
  go?: { value: "go" | "no-go"; user: string; at: string; reason?: string };
  rollout?: { stage: number; at?: string };
  /** The version each team shipped, by team id. */
  versions?: Record<string, string>;
  watch?: { started: string; days: number };
  watchEnds: string | null;
  now: string;
}

export interface Finding {
  user: string;
  path: string;
  reason: string;
  line?: number;
}

export interface Save {
  branch: string;
  title: string;
  user: string;
  paths: string[];
  at: string;
  state: "queued" | "pending" | "merged" | "refused" | "conflict";
  /** Queued because the host does not accept this machine's key, not because it is away. */
  waits?: "key";
  meta?: Record<string, string>;
  mr?: { iid: number; url: string };
  findings?: Finding[];
  /** Advisory mode: what breaks a rule; the save merges anyway. */
  warnings?: Finding[];
  rebased?: boolean;
  /** In state conflict: the files whose lines someone else changed first. */
  conflict?: string[];
}

export interface PersonRow {
  user: string;
  name: string;
  roles: string[];
  team: string | null;
  lead: boolean;
  os: "macos" | "linux" | "windows" | null;
  assistant: Assistant;
  /** What hub setup reported from the person's machine, through hub-state. */
  setup: { setup_at: string; release: string; assistant: string; platform: string } | null;
}

export interface PersonInput {
  user: string;
  name: string;
  roles: string[];
  team?: string;
  lead?: boolean;
  os?: string;
  assistant?: string;
}

export interface Tokens {
  input: number;
  cache_write_5m: number;
  cache_write_1h: number;
  cache_read: number;
  output: number;
}

export interface TotalRow {
  month: string;
  dimension: string;
  key: string;
  people: number;
  messages: number;
  tokens: Tokens;
  cost: number | null;
}

export interface Costs {
  months: string[];
  totals: { month: string; feature: TotalRow | null; steps: (TotalRow & { step: string })[] }[];
  /** Each person's usage of this feature: only for the admin and the PM, decrypted on their machine. */
  people: { month: string; user: string; step: string | null; model: string; messages: number; tokens: Tokens; cost: number | null }[];
  perPerson: boolean;
  estimate: { feature: [number, number] | null; steps: Record<string, [number, number]> };
  pricesAsOf: string;
}

/** The answer to an action: the save, or why it was not made. */
export type ActionResult = { ok: true; save: Save } | { ok: false; error: string; findings?: Finding[] };

/** What a person may edit of a document on the site: all of it, one section, or nothing and why. */
export type EditScope = { kind: "file" } | { kind: "section"; heading: string } | { kind: "none"; why: string };

export interface EditFinding {
  level: "block" | "warn";
  text: string;
  line?: number;
}

/** What an edit would do, from the hub's own reading of the two texts (see packages/core/src/edit.ts). */
export interface EditAnalysis {
  changed: boolean;
  lines: { added: number; removed: number };
  findings: EditFinding[];
  ids: { id: string; before: string; after: string }[];
  wordingRequired: boolean;
  step?: string;
  stale: { step: string; signers: string[]; resign: boolean }[];
  marks: { step: string; file: string; team?: string; ids: string[]; covered: boolean }[];
  earlier: boolean;
}

/** What a developer can send of a fix from their copy, and the one they sent last. */
export interface FixInfo {
  repo: string;
  files: { path: string; isNew: boolean }[];
  commits: string[];
  why?: string;
  /** The copy has commits nobody else has yet. */
  newer?: boolean;
  /** The commit CI tests, short. */
  head?: string;
  sent?: { bugs: string[]; title: string; at: string; merge: boolean; mr?: { iid: number; url: string }; state: "pending" | "merged" };
}

export type EditCheck = { ok: true; analysis: EditAnalysis; offered: boolean } | { ok: false; error: string };

/** In the static sample: why nothing can be saved. */
export const SAMPLE_WHY = "A static sample with made-up data: nothing is saved here. ./start.sh runs the demo, where saving works.";

/** The sample's recorded answer for a request, or an error when it was not recorded. */
function recorded<T>(path: string): T {
  if (path.startsWith("/api/saves")) return { saves: [], enabled: false, why: SAMPLE_WHY } as T;
  if (!(path in SAMPLE!.api)) throw new Error(`${path}: not in this sample`);
  return SAMPLE!.api[path] as T;
}

async function get<T>(path: string): Promise<T> {
  if (SAMPLE) return recorded<T>(path);
  const r = await fetch(path, { credentials: "same-origin" });
  if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
  return (await r.json()) as T;
}

const asQuery = (as?: string) => (as ? `?as=${encodeURIComponent(as)}` : "");

/** A save through the server: a branch whose merge request merges itself, or why it was not made. */
async function action(name: string, as: string | undefined, body: unknown): Promise<ActionResult> {
  if (SAMPLE) return { ok: false, error: SAMPLE_WHY };
  const r = await fetch(`/api/actions/${name}${asQuery(as)}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await r.json().catch(() => ({}))) as { save?: Save; error?: string; findings?: Finding[] };
  return r.ok && data.save ? { ok: true, save: data.save } : { ok: false, error: data.error ?? `The server answered ${r.status}`, ...(data.findings ? { findings: data.findings } : {}) };
}

export const api = {
  /** Pushes feat/<slug> of the person's clone of their team's repository, when they click it. */
  async push(as: string | undefined, slug: string): Promise<{ ok: boolean; text: string }> {
    if (SAMPLE) return { ok: false, text: SAMPLE_WHY };
    const r = await fetch(`/api/actions/push${asQuery(as)}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug }) });
    const data = (await r.json().catch(() => ({}))) as { text?: string; error?: string };
    return { ok: r.ok, text: data.text ?? data.error ?? `The server answered ${r.status}` };
  },
  /** Runs the tests of a team or a QA group from the clone on this computer; it answers when they end. */
  async runTests(as: string | undefined, body: { slug: string; team: string; server?: string }): Promise<{ ok: boolean; text: string }> {
    if (SAMPLE) return { ok: false, text: SAMPLE_WHY };
    try {
      const r = await fetch(`/api/actions/run-tests${asQuery(as)}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = (await r.json().catch(() => ({}))) as { ok?: boolean; text?: string; error?: string };
      return { ok: r.ok && data.ok === true, text: data.text ?? data.error ?? `The server answered ${r.status}` };
    } catch {
      return { ok: false, text: "The hub did not answer. Is it still running?" };
    }
  },
  /** Asks the server to fetch main and hub-state and catch the checkout up; what changed arrives as a change event. */
  async pull(): Promise<string> {
    if (SAMPLE) return "off";
    const r = await fetch("/api/actions/pull", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{}" }).then((x) => x.json() as Promise<{ result?: string }>).catch(() => undefined);
    return r?.result ?? "off";
  },
  /** My saves; `as` matters only in the demo. */
  saves: (as?: string) => get<{ saves: Save[]; enabled: boolean; why?: string; /** Why the page may show an older main. */ stale?: string }>(`/api/saves${asQuery(as)}`),
  signoff: (as: string | undefined, body: { slug: string; step: string; decision: "pass" | "return"; reason?: string }) => action("signoff", as, body),
  person: (as: string | undefined, body: { kind: "set"; person: PersonInput } | { kind: "remove"; user: string }) => action("person", as, body),
  people: () => get<{ people: PersonRow[]; release: string }>("/api/people"),
  /** What install set up, as the host has it now; for the admin. */
  checklist: (as?: string) => get<{ items: { ok: boolean; text: string }[] } | { error: string }>(`/api/checklist${asQuery(as)}`),
  /** Who is in the group or organization on the host; an error when this machine cannot ask. */
  members: (as?: string) => get<{ users: string[] } | { error: string }>(`/api/members${asQuery(as)}`),
  /** Any other save: verdicts, bug, bug-edit, release. */
  act: (name: "verdicts" | "bug" | "bug-edit" | "release" | "signoff" | "estimate" | "validation" | "settings" | "limits" | "server" | "build" | "cases" | "team-release" | "details" | "design-system" | "task-check" | "assign" | "answer" | "edit" | "contract", as: string | undefined, body: unknown) => action(name, as, body),
  /** Settles an open item of a team's sad.md: one row, pushed to feat/<slug> of the team's repository. */
  async settle(as: string | undefined, body: { slug: string; team: string; text: string; outcome: string; remove?: boolean; work?: boolean }): Promise<{ ok: true; text: string; at: string } | { ok: false; error: string }> {
    if (SAMPLE) return { ok: false, error: SAMPLE_WHY };
    const r = await fetch(`/api/actions/settle${asQuery(as)}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = (await r.json().catch(() => ({}))) as { text?: string; at?: string; error?: string };
    return r.ok && data.at ? { ok: true, text: data.text ?? "", at: data.at } : { ok: false, error: data.error ?? `The server answered ${r.status}` };
  },
  /** For the contract team's developers: how feat/<slug> on the team's remote differs from the contract product-specs has. */
  async contractDrift(as: string | undefined, slug: string): Promise<{ files: string[]; ahead: number }> {
    if (SAMPLE) return { files: [], ahead: 0 };
    try {
      const d = await get<{ files?: string[]; ahead?: number }>(`/api/contract-drift?slug=${encodeURIComponent(slug)}${as ? `&as=${encodeURIComponent(as)}` : ""}`);
      return { files: d.files ?? [], ahead: d.ahead ?? 0 };
    } catch {
      return { files: [], ahead: 0 };
    }
  },
  /** What the developer can send of a fix; null where the site cannot tell. */
  async fix(as: string | undefined, slug: string): Promise<FixInfo | null> {
    if (SAMPLE) return null;
    try {
      return await get<FixInfo>(`/api/fix?slug=${encodeURIComponent(slug)}${as ? `&as=${encodeURIComponent(as)}` : ""}`);
    } catch {
      return null;
    }
  },
  /** Commits the chosen files, pushes the feature's branch and opens its request; it answers when that is done. */
  async sendFix(as: string | undefined, body: { slug: string; message: string; files: string[]; bugs: string[]; merge: boolean }): Promise<{ ok: true } | { ok: false; error: string }> {
    if (SAMPLE) return { ok: false, error: SAMPLE_WHY };
    try {
      const r = await fetch(`/api/actions/fix${asQuery(as)}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = (await r.json().catch(() => ({}))) as { error?: string };
      return r.ok ? { ok: true } : { ok: false, error: data.error ?? `The server answered ${r.status}` };
    } catch {
      return { ok: false, error: "The hub did not answer. Is it still running?" };
    }
  },
  /** What an edit of a document would do; saves nothing. */
  async editCheck(as: string | undefined, body: { slug: string; path: string; base: string; text: string }): Promise<EditCheck> {
    if (SAMPLE) return { ok: false, error: SAMPLE_WHY };
    const r = await fetch(`/api/actions/edit-check${asQuery(as)}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = (await r.json().catch(() => ({}))) as { analysis?: EditAnalysis; offered?: boolean; error?: string };
    return r.ok && data.analysis ? { ok: true, analysis: data.analysis, offered: data.offered === true } : { ok: false, error: data.error ?? `The server answered ${r.status}` };
  },
  /** What /hub:adopt read from each source, with where each item stands. */
  adopt: () => get<{ sources: AdoptSource[] }>("/api/adopt"),
  /** The person's assistant and its tools; fresh reads them again now. */
  readiness: (as: string | undefined, assistant: Assistant, fresh = false) =>
    SAMPLE ? Promise.resolve({ readiness: null as Readiness | null }) : get<{ readiness: Readiness | { error: string } | null }>(`/api/readiness?assistant=${assistant}${fresh ? "&fresh=1" : ""}${as ? `&as=${encodeURIComponent(as)}` : ""}`),
  async fixTool(as: string | undefined, assistant: Assistant, id: string): Promise<{ ok: boolean; text: string }> {
    if (SAMPLE) return { ok: false, text: SAMPLE_WHY };
    const r = await fetch(`/api/readiness/fix${asQuery(as)}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, assistant }) });
    const data = (await r.json().catch(() => ({}))) as { ok?: boolean; text?: string; error?: string };
    return { ok: r.ok && data.ok === true, text: data.text ?? data.error ?? `The server answered ${r.status}` };
  },
  /** A save in conflict: keep my version on the newest main, or drop it for the newer one. */
  async resolve(as: string | undefined, branch: string, choice: "mine" | "newer"): Promise<{ ok: boolean; error?: string }> {
    if (SAMPLE) return { ok: false, error: SAMPLE_WHY };
    const r = await fetch(`/api/actions/resolve${asQuery(as)}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ branch, choice }) });
    const data = (await r.json().catch(() => ({}))) as { error?: string };
    return r.ok ? { ok: true } : { ok: false, error: data.error ?? `The server answered ${r.status}` };
  },
  activity: (slug: string) => get<{ activity: Activity[]; now: string }>(`/api/features/${encodeURIComponent(slug)}/activity`),
  costs: (slug: string, as?: string) => get<Costs>(`/api/features/${encodeURIComponent(slug)}/costs${as ? `?as=${encodeURIComponent(as)}` : ""}`),
  script: (user: string, shell: "bash" | "powershell", as?: string) =>
    get<{ name: string; text: string; release: string }>(`/api/script?user=${encodeURIComponent(user)}&shell=${shell}${as ? `&as=${encodeURIComponent(as)}` : ""}`),
  session: (as?: string) => get<Session>(`/api/session${as ? `?as=${encodeURIComponent(as)}` : ""}`),
  project: () => get<ProjectInfo>("/api/project"),
  features: () => get<{ features: Summary[]; now: string }>("/api/features"),
  releases: () => get<ReleasesInfo>("/api/releases"),
  /** as: in the demo, the person viewed as, for what they may edit; the static sample has one recording per feature. */
  feature: (slug: string, as?: string) => get<FeatureDetail>(`/api/features/${encodeURIComponent(slug)}${SAMPLE ? "" : asQuery(as)}`),
  async file(slug: string, path: string): Promise<string | null> {
    if (SAMPLE) return (SAMPLE.api[`/api/features/${encodeURIComponent(slug)}/file?path=${encodeURIComponent(path)}`] as string | undefined) ?? null;
    const r = await fetch(`/api/features/${encodeURIComponent(slug)}/file?path=${encodeURIComponent(path)}`, { credentials: "same-origin" });
    return r.ok ? r.text() : null;
  },
};

/** Calls `onChange` whenever the server says the files changed. Returns a function that stops listening. */
export function onChanges(onChange: () => void, onLive: (live: boolean) => void, onConsole?: (sessions: ConsoleSession[]) => void): () => void {
  if (SAMPLE) return () => undefined;
  const es = new EventSource("/api/events");
  es.addEventListener("changed", onChange);
  es.addEventListener("saves", onChange);
  if (onConsole) es.addEventListener("console", (e) => onConsole(JSON.parse((e as MessageEvent<string>).data) as ConsoleSession[]));
  es.onopen = () => onLive(true);
  es.onerror = () => onLive(false);
  return () => es.close();
}

// --- the console: the person's assistant, started from the site

export interface ConsoleSession {
  id: string;
  assistant: Assistant;
  command: string;
  startedAt: string;
  status: "running" | "waiting" | "exited" | "external";
  exitCode?: number | null;
  attention: boolean;
  resumed?: boolean;
  slug?: string;
  where?: string;
  conversation?: string;
}

/** pty: shown on the site; external: opened in the system's own terminal; null: no console here. */
export type ConsoleMode = { kind: "pty" } | { kind: "external"; where: string } | null;

const consolePost = async (path: string, body: unknown): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> => {
  const r = await fetch(`/api/console/${path}`, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await r.json().catch(() => ({}))) as { error?: string };
  return r.ok ? { ok: true, data } : { ok: false, error: data.error ?? `The server answered ${r.status}` };
};

export const consoleApi = {
  state: () => (SAMPLE ? Promise.resolve({ mode: null as ConsoleMode, sessions: [] as ConsoleSession[], clones: {} as Record<string, boolean> }) : get<{ mode: ConsoleMode; sessions: ConsoleSession[]; clones?: Record<string, boolean> }>("/api/console")),
  start: (assistant: Assistant, command: string, cols: number, rows: number, resume = false, resumeOf?: string) => consolePost("start", { assistant, command, cols, rows, resume, ...(resumeOf ? { resumeOf } : {}) }),
  input: (id: string, text: string) => consolePost(`${id}/input`, { text }),
  resize: (id: string, cols: number, rows: number) => consolePost(`${id}/resize`, { cols, rows }),
  seen: (id: string) => consolePost(`${id}/seen`, {}),
  close: (id: string) => consolePost(`${id}/close`, {}),
  stream: (id: string) => new EventSource(`/api/console/${id}/stream`),
};
