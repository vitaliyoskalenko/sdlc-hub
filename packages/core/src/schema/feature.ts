// Files in docs/features/<slug>/hub/ on main, and the records on the hub-state branch.

import { z } from "zod";
import { isoTime, kebab, schemaVersion } from "./common.ts";

// --- main: feature.yaml, signoffs.yaml, bugs, release.yaml

export const featureSchema = z.strictObject({
  title: z.string().min(1),
  owner: z.string().min(1),
  /** Set at the epic step: the teams of the feature and the lead of each. */
  teams: z.record(kebab, z.strictObject({ lead: z.string().min(1) })).optional(),
  links: z
    .strictObject({
      jira: z.string().optional(),
      taskme: z.string().optional(),
      confluence: z.string().optional(),
      figma: z.string().optional(),
      staging: z.string().optional(),
    })
    .optional(),
  estimate: z
    .strictObject({ days: z.number().positive().optional(), tokens_m: z.tuple([z.number(), z.number()]).optional() })
    .optional(),
  /**
   * Set at the epic step. False for a feature with no user interface: ux-flows and screens are then skipped on
   * every route. SDD records no such signal before ux-flows, so the hub keeps it here.
   */
  ui: z.boolean().optional(),
});
export type Feature = z.output<typeof featureSchema>;

const signoffEntry = z
  .strictObject({
    step: kebab,
    user: z.string().min(1),
    at: isoTime,
    /** The approved file and its content hash. A sign-off records a hash, not a commit. */
    file: z.string().optional(),
    hash: z.string().regex(/^sha256:[0-9a-f]+$/, "Write the hash as sha256:<hex>").optional(),
    /**
     * pass and return answer a gate; confirm is an owner's "no change needed" after a validation; reply is the
     * answer of whoever reworks a returned step, when nothing had to change, with why.
     */
    decision: z.enum(["pass", "return", "confirm", "reply"]).default("pass"),
    reason: z.string().min(1).optional(),
    bugs: z.array(z.string()).optional(),
    /** Where a return goes, the same field as in flow.yaml. */
    returns_to: kebab.optional(),
    cycle: z.number().int().min(1).optional(),
  })
  .superRefine((e, ctx) => {
    if ((e.file === undefined) !== (e.hash === undefined))
      ctx.addIssue({ code: "custom", message: "A sign-off names the approved file and its hash together" });
    if (e.decision === "confirm" && e.file === undefined)
      ctx.addIssue({ code: "custom", message: "A confirmation of no change names the file and its hash" });
    if (e.decision === "return" && !e.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: "A return needs a reason" });
    if (e.decision === "reply" && !e.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: "An answer to a return says why nothing had to change" });
    if (e.decision === "return" && e.cycle === undefined) ctx.addIssue({ code: "custom", path: ["cycle"], message: "A return needs a cycle number" });
  });
export const signoffsSchema = z.array(signoffEntry);
export type Signoff = z.output<typeof signoffEntry>;

/**
 * task-checks.yaml: the lead's check of a task a developer of the team did (accept or return, with the reason), and
 * the developer's "check it again" after a return. Append-only, like signoffs.yaml; the last entry of a task counts.
 */
const taskCheckEntry = z
  .strictObject({
    team: kebab,
    task: z.string().min(1),
    user: z.string().min(1),
    at: isoTime,
    decision: z.enum(["accept", "return", "ready"]),
    reason: z.string().min(1).optional(),
  })
  .superRefine((e, ctx) => {
    if (e.decision === "return" && !e.reason) ctx.addIssue({ code: "custom", path: ["reason"], message: "A return needs a reason" });
  });
export const taskChecksSchema = z.array(taskCheckEntry);
export type TaskCheck = z.output<typeof taskCheckEntry>;

/**
 * assignments.yaml: who the lead gave a task of the team to, from the Tasks screen, or a whole step of Engineering
 * (tech-design, tasks…) for the team, from the step's panel. Append-only; the last entry of a task or step counts, a
 * task's over the tracker's Owner column. owner null: the lead keeps it.
 */
const assignmentEntry = z
  .strictObject({
    team: kebab,
    task: z.string().min(1).optional(),
    step: kebab.optional(),
    owner: z.string().min(1).nullable(),
    user: z.string().min(1),
    at: isoTime,
  })
  .superRefine((e, ctx) => {
    if ((e.task === undefined) === (e.step === undefined)) ctx.addIssue({ code: "custom", message: "An assignment names a task or a step, not both" });
  });
export const assignmentsSchema = z.array(assignmentEntry);
export type Assignment = z.output<typeof assignmentEntry>;

export const BUG_STATUSES = ["open", "fixing", "retest", "closed", "rejected"] as const;
export const SEVERITIES = ["critical", "high", "medium", "low"] as const;

export const bugFrontSchema = z.strictObject({
  id: z.string().regex(/^BUG-\d{4,}$/, "Write the id as BUG-NNNN"),
  title: z.string().min(1),
  ac: z.string().optional(),
  platforms: z.array(z.string()).optional(),
  team: kebab,
  severity: z.enum(SEVERITIES),
  status: z.enum(BUG_STATUSES),
  found_by: z.string().optional(),
  found_in: kebab.optional(),
  /** When it was filed: a pass QA gave before that is checked again. */
  found_at: isoTime.optional(),
  /** Why it was rejected, from whoever rejected it. */
  reason: z.string().min(1).optional(),
});
export type BugFront = z.output<typeof bugFrontSchema>;

export const releaseSchema = z.strictObject({
  staging: z.strictObject({ smoke: z.enum(["pending", "passed", "failed"]), at: isoTime.optional() }).optional(),
  checklist: z
    .array(z.strictObject({ item: z.string(), done: z.boolean(), user: z.string().optional(), at: isoTime.optional() }))
    .optional(),
  /** The only place of the go or no-go. */
  go: z.strictObject({ value: z.enum(["go", "no-go"]), user: z.string(), at: isoTime, /** Why not, for a no-go. */ reason: z.string().min(1).optional() }).optional(),
  versions: z.record(z.string(), z.string()).optional(),
  rollout: z.strictObject({ stage: z.number().min(0).max(100), at: isoTime.optional() }).optional(),
  watch: z.strictObject({ started: isoTime, days: z.number().int().min(0) }).optional(),
});
export type Release = z.output<typeof releaseSchema>;

/** hub/cases/TC-0001.yaml: one thing QA checks. */
export const testCaseSchema = z.strictObject({
  schema_version: schemaVersion,
  title: z.string().min(1, "Say what the case checks").max(200),
  ac: z.string().regex(/^AC-\d+[a-z]?$/, "Write the criterion as AC-NN").optional(),
  /** The platforms it runs on; all of them when left out. */
  on: z.array(z.string().min(1)).optional(),
  steps: z.string().max(4000).optional(),
  expect: z.string().min(1, "Say what must happen").max(2000),
  run: z.enum(["person", "autotest"]),
  /** The autotest: its file or its address. */
  test: z.string().max(300).optional(),
  /** The bug it comes from. */
  from: z.string().regex(/^BUG-\d{4,}$/).optional(),
  by: z.string().min(1),
  at: isoTime,
});
export type TestCase = z.output<typeof testCaseSchema>;

/** docs/releases/<team>-<version>.yaml: what one team ships together. */
export const teamReleaseSchema = z.strictObject({
  schema_version: schemaVersion,
  team: kebab,
  version: z.string().min(1).max(60).regex(/^[^\r\n]+$/, "Write the version on one line"),
  created: z.strictObject({ by: z.string().min(1), at: isoTime }),
  /** The slugs of the features in it. */
  features: z.array(kebab),
  /** The fixes in it, as slug/BUG-0001. */
  bugs: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*\/BUG-\d{4,}$/, "Write a fix as <slug>/BUG-0001")),
  /** What people read about it. */
  notes: z.string().max(4000),
  /** When it went to the store for review. */
  sent: isoTime.optional(),
  /** Recorded, not run: the person rolls out in their own tool. */
  rollout: z.strictObject({ stage: z.number().min(0).max(100), at: isoTime, by: z.string().min(1) }).optional(),
});
export type TeamRelease = z.output<typeof teamReleaseSchema>;

/** docs/servers/<id>.yaml: the feature a test server is held by. */
export const holdSchema = z.strictObject({ schema_version: schemaVersion, feature: kebab, by: z.string().min(1), /** Who tests there. */ tester: z.string().min(1).optional(), at: isoTime, /** Who gets it after this one, first come first. */ next: z.array(z.strictObject({ feature: kebab, by: z.string().min(1), tester: z.string().min(1).optional(), at: isoTime })).optional() });
export type Hold = z.output<typeof holdSchema>;

/** hub/builds.yaml: the test builds of each team, newest last. */
export const buildsSchema = z.array(
  z.strictObject({
    team: kebab,
    version: z.string().min(1).max(60),
    url: z.string().regex(/^https:\/\/\S+$/, "The link to a build starts with https://"),
    by: z.string().min(1),
    at: isoTime,
    /** The bugs this build fixes, for the retest. */
    fixes: z.array(z.string().regex(/^BUG-\d{4,}$/)).optional(),
  }),
);
export type Build = z.output<typeof buildsSchema>[number];

// --- hub-state: events, test runs, team snapshots

export const eventSchema = z.strictObject({
  step: kebab,
  event: z.enum(["started", "finished", "returned"]),
  role: z.string(),
  assistant: z.enum(["claude", "codex", "cursor"]).optional(),
  at: isoTime,
  // The event log carries no username and no token counts; the site names the person from the git author.
  user: z.never({ error: "Events carry no username; the person comes from the git author" }).optional(),
  tokens: z.never({ error: "Events carry no token counts" }).optional(),
});
export type HubEvent = z.output<typeof eventSchema>;

/** One test run: a CI pipeline of a team repository, or a local run. A pipeline reports its result only; a run with counts may leave the result out. */
export const testRunSchema = z
  .strictObject({
    source: z.enum(["ci", "local"]),
    team: kebab,
    platform: z.string().optional(),
    result: z.enum(["passed", "failed"]).optional(),
    passed: z.number().int().min(0).optional(),
    failed: z.number().int().min(0).optional(),
    at: isoTime,
    url: z.string().optional(),
    ref: z.string().optional(),
    skipped: z.number().int().min(0).optional(),
    /** Each test, from the run's report file when it has one: the failed first. */
    tests: z.array(z.strictObject({ name: z.string(), result: z.enum(["passed", "failed", "skipped"]), message: z.string().optional(), ms: z.number().int().min(0).optional() })).optional(),
    /** The server a local run tested (Settings, Servers). */
    server: z.string().optional(),
    /** Who ran a local run. */
    user: z.string().optional(),
  })
  .superRefine((r, ctx) => {
    if (r.result === undefined && (r.passed === undefined || r.failed === undefined)) ctx.addIssue({ code: "custom", message: "Give the result, or the passed and failed counts" });
  })
  .transform((r) => ({ ...r, result: r.result ?? ((r.failed ?? 0) > 0 ? ("failed" as const) : ("passed" as const)) }));
export type TestRun = z.output<typeof testRunSchema>;

export const TRACKER_STATUSES = ["todo", "in_progress", "blocked", "review", "done"] as const;

export const sddTaskSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string(),
  layer: z.string(),
  deps: z.array(z.string()),
  acs: z.array(z.string()),
  dod: z.string().optional(),
  files_hint: z.array(z.string()).optional(),
  file: z.string().optional(),
});
export type SddTask = z.output<typeof sddTaskSchema>;

export const trackerRowSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().optional(),
  status: z.enum(TRACKER_STATUSES),
  /** Ids from the free-text Blocked by column. `<team-id>:<task-id>` is a wait on another team. */
  blocked_by: z.array(z.string()),
  /** The Owner column: the developer the lead gave the task to, as their roles.yaml user. None while it is TBD. */
  owner: z.string().min(1).optional(),
});
export type TrackerRow = z.output<typeof trackerRowSchema>;

export const teamSnapshotSchema = z.strictObject({
  schema_version: schemaVersion,
  team: kebab,
  slug: kebab,
  /** The commit of the team repository the snapshot was built from. */
  source_commit: z.string().nullable(),
  generated_at: isoTime,
  /** SDD artifacts present in docs/features/<slug>/, relative to it. */
  files: z.array(z.string()),
  /** The content hash of each shared file the branch has (copies from product-specs), to tell an older copy. */
  shared: z.record(z.string(), z.string()).optional(),
  /** `target_surfaces` from the front matter of the team's sad.md, when it has one. */
  target_surfaces: z.array(z.string()).nullable().optional(),
  /** The open items of sad.md's risks table: what must be settled, by whom, before which step. */
  open_items: z.array(z.strictObject({ text: z.string(), severity: z.string(), mitigation: z.string(), owner: z.string().optional(), before: z.string().optional(), gate: z.string().optional(), file: z.string().optional() })).optional(),
  /** Answers given after the design that ask for work: the tasks are checked again until the split is newer. */
  settled_work: z.array(z.strictObject({ text: z.string(), outcome: z.string(), by: z.string(), at: isoTime })).optional(),
  tasks: z.array(sddTaskSchema).nullable(),
  /** When tasks.json last changed on the reported branch, from its git history: the time the team's tasks count from. */
  tasks_changed_at: isoTime.nullable().optional(),
  tracker: z.array(trackerRowSchema).nullable(),
  review: z.strictObject({ file: z.string(), verdict: z.enum(["PASS", "CHANGES REQUESTED"]) }).nullable(),
  mr: z
    .strictObject({
      iid: z.number().int(),
      state: z.enum(["opened", "merged", "closed"]),
      url: z.string().optional(),
      author: z.string().optional(),
      source_branch: z.string().optional(),
    })
    .nullable(),
  pipeline: z.strictObject({ status: z.enum(["success", "failed", "running", "pending", "canceled"]), url: z.string().optional(), at: isoTime.optional() }).nullable(),
  warnings: z.array(z.string()),
  /** Tasks blocked on another team now, since when: carried from one snapshot to the next by hub-report. */
  waits: z.array(z.strictObject({ task: z.string(), on: z.array(z.string()), since: isoTime })).optional(),
  /** Waits that ended, for the days a team waited. */
  waited: z.array(z.strictObject({ task: z.string(), on: z.array(z.string()), from: isoTime, to: isoTime })).optional(),
});
export type TeamSnapshot = z.output<typeof teamSnapshotSchema>;
