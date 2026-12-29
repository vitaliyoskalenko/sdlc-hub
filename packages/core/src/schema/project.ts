// .hub/config.yaml, .hub/roles.yaml, .hub/flow.yaml and .hub/engines/<id>.yaml

import { z } from "zod";
import { BUILTIN_ROLES, kebab, KEBAB, requirement, ROUTES, schemaVersion } from "./common.ts";

// --- config.yaml

export const TEAM_KINDS = ["backend", "web", "android", "ios", "desktop", "other"] as const;

const team = z.strictObject({
  id: kebab,
  name: z.string().min(1),
  repo: z.string().regex(/^[^/\s]+(\/[^/\s]+)+$/, "Write the repository as group/name"),
  kind: z.enum(TEAM_KINDS),
  api_contract: z.boolean().optional(),
  /** Who releases it: Ops, or the team's lead. Left out, the lead for android and ios, Ops for the rest. */
  released_by: z.enum(["ops", "lead"]).optional(),
  /** The command that runs the team's autotests in its repository, for a local run (hub test). */
  test: z.string().min(1).optional(),
});

/**
 * An MCP server people's assistants use beside the hub's own (Figma, Jira and Confluence, the git host, a browser),
 * for the roles that need it. Only its address or its command: each person signs in from their own assistant, so no
 * header, environment or token is ever written here.
 */
const mcpServer = z
  .strictObject({
    /** A remote server (streamable HTTP); http only for a self-managed host that has no https, such as a local GitLab. */
    url: z.string().regex(/^https?:\/\/\S+$/, "An MCP server's address starts with https:// (or http:// on a host without https)").optional(),
    /** A local server the assistant starts, such as npx @playwright/mcp@latest. */
    command: z.string().min(1).optional(),
    args: z.array(z.string()).optional(),
    /** The roles whose assistants get it. */
    roles: z.array(z.string()).min(1, "Name the roles that use this server"),
    /** The steps whose prompt tells the assistant about it; every step of those roles when left out. */
    steps: z.array(kebab).optional(),
    /** What it is for, in a few words, for the person and the stage. */
    purpose: z.string().optional(),
  })
  .superRefine((m, ctx) => {
    if ((m.url === undefined) === (m.command === undefined)) ctx.addIssue({ code: "custom", message: "Give an MCP server either a url or a command" });
    if (m.args && !m.command) ctx.addIssue({ code: "custom", path: ["args"], message: "Only a command takes args" });
  });
export type McpServerConfig = z.output<typeof mcpServer>;

export const MESSENGERS = ["slack", "discord", "rocketchat"] as const;
export const NOTIFY_SEND = ["needs", "everything", "releases"] as const;

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write the time as 20:00");
export const isZone = (z: string): boolean => {
  try {
    new Intl.DateTimeFormat("en", { timeZone: z });
    return true;
  } catch {
    return false;
  }
};

export const SERVER_KINDS = ["dev", "staging", "production"] as const;

export const configSchema = z
  .strictObject({
    schema_version: schemaVersion,
    git: z.strictObject({
      provider: z.enum(["gitlab", "github"]),
      host: z.string().min(1),
      namespace: z.string().min(1),
      repo: z.string().min(1),
      /** Requests merge by themselves when hub-guard passes; false where the host has no auto-merge (GitHub Free, private). */
      auto_merge: z.boolean().optional(),
    }),
    /**
     * How strict hub-guard is. advisory: it lists what breaks a rule, on the request, in hub-state and on the site,
     * and passes. Each check can be switched off; .hub/ and hub/ stay the admin's whatever the switches say.
     */
    guard: z
      .strictObject({
        mode: z.enum(["enforce", "advisory"]).optional(),
        checks: z
          .strictObject({
            /** Who may change which files (roles.yaml). */
            files: z.boolean().optional(),
            /** Who signs which gate, and the QA decision. */
            signoffs: z.boolean().optional(),
            /** Everyone who pushed to the branch, not only its author. */
            pushers: z.boolean().optional(),
            /** People not in roles.yaml are refused. */
            members: z.boolean().optional(),
          })
          .optional(),
      })
      .optional(),
    project: z.strictObject({ name: z.string().min(1) }),
    teams: z.array(team).min(1, "List at least one team repository"),
    tracker: z.strictObject({
      type: z.enum(["none", "jira", "taskme"]),
      url: z.string().optional(),
      project_key: z.string().optional(),
      /** What /hub:copy copies to the tracker, one way. */
      mirror_bugs: z.boolean().optional(),
      mirror_tasks: z.boolean().optional(),
    }),
    links: z.strictObject({ confluence: z.string().optional(), figma: z.string().optional() }).optional(),
    assistants: z.array(z.enum(["claude", "codex", "cursor"])).min(1),
    /** The MCP servers of the project, by the name each assistant gives them. */
    mcp: z.record(kebab, mcpServer).optional(),
    /**
     * The messenger the pipeline on main writes to. Its webhook address is a secret: it stays in the host's CI, in the
     * variable the hub names (HUB_SLACK_WEBHOOK), and is refused here.
     */
    notify: z
      .strictObject({
        to: z.enum(MESSENGERS),
        /** The channel's name, for people; the webhook decides where a message goes. */
        channel: z.string().min(1).max(80).refine((c) => !/:\/\//.test(c), "Write the channel's name here, never its webhook address").optional(),
        /** needs: only what waits for someone (the default); everything; releases: the go, the rollout, the release. */
        send: z.enum(NOTIFY_SEND).optional(),
        /** No messages from one time to the other, in this time zone, and none on weekends; they wait for the next run. */
        quiet: z.strictObject({ from: clock, to: clock, zone: z.string().refine(isZone, "Write a time zone such as Europe/Kyiv"), weekends: z.boolean().optional() }).optional(),
        /** Say it again when a step still waits for its person after so many days. */
        remind_days: z.number().int().min(1).max(30).optional(),
      })
      .optional(),
    /** QA's groups: what each checks, and the repository of its own tests when it keeps them apart. */
    qa: z
      .array(
        z.strictObject({
          id: kebab,
          name: z.string().min(1).max(60),
          /** The teams it checks. */
          checks: z.array(kebab).min(1, "Choose what the group checks"),
          repo: z.string().regex(/^[^/\s]+(\/[^/\s]+)+$/, "Write the repository as group/name").optional(),
          /** How its tests run on a person's computer, in its own repository. */
          test: z.string().min(1).max(300).optional(),
          /** Its people: what these teams need from QA waits for them. Every QA when left out. */
          people: z.array(z.string().min(1)).optional(),
        }),
      )
      .optional(),
    /** Where people test and where the product runs. Only an address: no password goes here. */
    servers: z
      .array(
        z.strictObject({
          id: kebab,
          url: z.string().regex(/^https?:\/\/[^\s@]+$/, "A server's address starts with https:// or http://, with no user or password in it"),
          kind: z.enum(SERVER_KINDS),
          /** The team it is for; every team when left out. */
          team: kebab.optional(),
          /** One feature holds it while it is tested, and a deploy of another is refused. */
          hold: z.boolean().optional(),
          /** The QA groups whose tests run after a deploy to it, each in its own repository. */
          tests: z.array(kebab).min(1).optional(),
        }),
      )
      .optional(),
    /** The sign-off that frees a held server: QA's check (the default) or the final check. */
    hold_until: z.enum(["verify", "qa-final"]).optional(),
    engine: kebab,
    headless: z.strictObject({ enabled: z.boolean() }),
    /** USD per million tokens, by model id prefix; overrides the hub's default table for those models. */
    prices: z
      .record(
        z.string(),
        z.strictObject({
          input: z.number().nonnegative(),
          cache_write_5m: z.number().nonnegative(),
          cache_write_1h: z.number().nonnegative(),
          cache_read: z.number().nonnegative(),
          output: z.number().nonnegative(),
        }),
      )
      .optional(),
  })
  .superRefine((c, ctx) => {
    const specRepo = `${c.git.namespace}/${c.git.repo}`;
    const seenRepo = new Map<string, number>();
    const seenId = new Map<string, number>();
    c.teams.forEach((t, i) => {
      if (t.repo === specRepo)
        ctx.addIssue({ code: "custom", path: ["teams", i, "repo"], message: "A team repository cannot be the specifications repository" });
      if (seenRepo.has(t.repo))
        ctx.addIssue({ code: "custom", path: ["teams", i, "repo"], message: `Two rows use the same repository (${t.repo})` });
      if (seenId.has(t.id)) ctx.addIssue({ code: "custom", path: ["teams", i, "id"], message: `Two teams use the id ${t.id}` });
      seenRepo.set(t.repo, i);
      seenId.set(t.id, i);
    });
    (c.qa ?? []).forEach((g, i) => {
      if (seenId.has(g.id)) ctx.addIssue({ code: "custom", path: ["qa", i, "id"], message: `${g.id} is a team or another group already` });
      for (const t of g.checks) if (!c.teams.some((x) => x.id === t)) ctx.addIssue({ code: "custom", path: ["qa", i, "checks"], message: `${g.name} checks the team ${t}, which is not listed` });
      if (g.repo && (g.repo === specRepo || seenRepo.has(g.repo))) ctx.addIssue({ code: "custom", path: ["qa", i, "repo"], message: `${g.repo} belongs to a team, another group or the specifications: leave it out when the tests live with the code` });
      seenId.set(g.id, -1);
      if (g.repo) seenRepo.set(g.repo, -1);
    });
    const servers = new Set<string>();
    (c.servers ?? []).forEach((s, i) => {
      if (servers.has(s.id)) ctx.addIssue({ code: "custom", path: ["servers", i, "id"], message: `Two servers are called ${s.id}` });
      servers.add(s.id);
      if (s.team && !c.teams.some((t) => t.id === s.team)) ctx.addIssue({ code: "custom", path: ["servers", i, "team"], message: `${s.id} is for the team ${s.team}, which is not listed` });
      if (s.hold && s.kind === "production") ctx.addIssue({ code: "custom", path: ["servers", i, "hold"], message: "No feature holds production" });
      for (const id of s.tests ?? []) {
        const g = c.qa?.find((x) => x.id === id);
        if (s.kind === "production") ctx.addIssue({ code: "custom", path: ["servers", i, "tests"], message: "QA's tests never run on production" });
        else if (!g) ctx.addIssue({ code: "custom", path: ["servers", i, "tests"], message: `${s.id} runs the tests of ${id}, which is not a QA group` });
        else if (!g.repo) ctx.addIssue({ code: "custom", path: ["servers", i, "tests"], message: `${g.name} has no repository of its own: its tests run in the team's pipeline already` });
      }
    });
    const contract = c.teams.flatMap((t, i) => (t.api_contract ? [i] : []));
    for (const i of contract.slice(1))
      ctx.addIssue({ code: "custom", path: ["teams", i, "api_contract"], message: "Only one team can publish the API contract" });
    if (c.tracker.type === "jira" && (!c.tracker.url || !c.tracker.project_key))
      ctx.addIssue({ code: "custom", path: ["tracker"], message: "Jira needs an address and a project key" });
    if (!c.assistants.includes("claude"))
      ctx.addIssue({ code: "custom", path: ["assistants"], message: "Claude Code is always on" });
  });
export type Config = z.output<typeof configSchema>;

export interface GuardSettings {
  mode: "enforce" | "advisory";
  checks: { files: boolean; signoffs: boolean; pushers: boolean; members: boolean };
}

/** The guard settings of a project, with the defaults: enforce, every check on. */
export function guardSettings(config: Config): GuardSettings {
  const c = config.guard?.checks ?? {};
  return { mode: config.guard?.mode ?? "enforce", checks: { files: c.files ?? true, signoffs: c.signoffs ?? true, pushers: c.pushers ?? true, members: c.members ?? true } };
}
export type Team = Config["teams"][number];

export const contractTeam = (c: Config): Team | undefined => c.teams.find((t) => t.api_contract);

// --- roles.yaml

const person = z
  .strictObject({
    user: z.string().min(1),
    name: z.string().min(1),
    role: z.string().optional(),
    roles: z.array(z.string()).min(1).optional(),
    team: z.string().optional(),
    lead: z.boolean().optional(),
    os: z.enum(["macos", "linux", "windows"]).optional(),
    assistant: z.enum(["claude", "codex", "cursor"]).optional(),
  })
  .superRefine((p, ctx) => {
    if ((p.role === undefined) === (p.roles === undefined))
      ctx.addIssue({ code: "custom", message: "Give either role (one) or roles (a list)" });
    if (p.lead && !p.team) ctx.addIssue({ code: "custom", path: ["lead"], message: "A lead needs a team" });
  })
  .transform(({ role, roles, ...rest }) => ({ ...rest, roles: roles ?? (role ? [role] : []) }));

export const rolesSchema = z
  .strictObject({
    schema_version: schemaVersion,
    people: z.array(person),
    roles: z.record(kebab, z.strictObject({ write: z.array(z.string()) })).optional(),
  })
  .superRefine((r, ctx) => {
    const known = new Set<string>([...BUILTIN_ROLES, ...Object.keys(r.roles ?? {})]);
    const users = new Set<string>();
    r.people.forEach((p, i) => {
      // Zod runs this check even when a person failed its own check, before the transform: guard the shape.
      for (const role of Array.isArray(p.roles) ? p.roles : [])
        if (!known.has(role)) ctx.addIssue({ code: "custom", path: ["people", i], message: `Unknown role "${role}"` });
      if (users.has(p.user)) ctx.addIssue({ code: "custom", path: ["people", i, "user"], message: `${p.user} is listed twice` });
      users.add(p.user);
    });
  });
export type Roles = z.output<typeof rolesSchema>;
export type Person = Roles["people"][number];

// --- flow.yaml

export const GATE_BY = ["role", "team-leads", "other-team-leads", "contract-lead"] as const;

const gate = z.strictObject({
  /** A role id, or `auto` for a gate that checks itself (tests, CI). */
  role: z.string(),
  /**
   * Whose entries the gate needs: anyone with the role, every lead of the feature's teams, the lead of every
   * team except the contract team, or the contract team's lead. Leads are named in feature.yaml.
   */
  by: z.enum(GATE_BY).default("role"),
  text: z.string(),
  /** Where a return sends the work. Defaults to the step itself. */
  returns_to: kebab.optional(),
});

const step = z.strictObject({
  id: kebab,
  role: z.string(),
  kind: z.enum(["engine", "hub"]),
  /** False for steps that cost no tokens ("hub, no LLM"). */
  llm: z.boolean().optional(),
  /** Evidence for hub steps. Engine steps take theirs from the engine adapter. */
  evidence: z.array(requirement).optional(),
  gate: gate.optional(),
  /** Token estimate in millions: low and high. */
  estimate_tokens_m: z.tuple([z.number(), z.number()]).optional(),
});

export const flowSchema = z
  .strictObject({
    schema_version: schemaVersion,
    lanes: z.array(z.string()).min(1),
    release: z.strictObject({
      watch_days: z.number().int().min(0),
      /** The release checklist each feature starts with; Ops ticks it and may add items. */
      checklist: z.array(z.string().min(1)).optional(),
    }),
    steps: z.array(step).min(1),
  })
  .superRefine((f, ctx) => {
    const index = new Map<string, number>();
    f.steps.forEach((s, i) => {
      if (index.has(s.id)) ctx.addIssue({ code: "custom", path: ["steps", i, "id"], message: `Step ${s.id} is listed twice` });
      index.set(s.id, i);
      if (!f.lanes.includes(s.role))
        ctx.addIssue({ code: "custom", path: ["steps", i, "role"], message: `Role ${s.role} has no lane` });
      if (s.gate && s.gate.role !== "auto" && !f.lanes.includes(s.gate.role))
        ctx.addIssue({ code: "custom", path: ["steps", i, "gate", "role"], message: `Gate role ${s.gate.role} has no lane` });
      if (s.kind === "hub" && !s.evidence?.length)
        ctx.addIssue({ code: "custom", path: ["steps", i], message: "A hub step needs evidence" });
      if (s.kind === "engine" && s.evidence)
        ctx.addIssue({ code: "custom", path: ["steps", i, "evidence"], message: "An engine step takes its evidence from the engine adapter" });
    });
    f.steps.forEach((s, i) => {
      const target = s.gate?.returns_to;
      if (!target) return;
      const t = index.get(target);
      if (t === undefined || t > i)
        ctx.addIssue({ code: "custom", path: ["steps", i, "gate", "returns_to"], message: `A return can only go to this step or an earlier one (${target})` });
      else if (!f.steps[t]?.gate || f.steps[t]?.gate?.role === "auto")
        ctx.addIssue({ code: "custom", path: ["steps", i, "gate", "returns_to"], message: `${target} has no human gate, so a return there could never be answered` });
    });
  });
export type Flow = z.output<typeof flowSchema>;
export type FlowStep = Flow["steps"][number];

// --- engines/<id>.yaml

const where = z.enum(["specs", "contract", "teams", "owning-team"]);
export type EvidenceSource = z.output<typeof where>;

const engineStep = z
  .strictObject({
    stage: z.string().optional(),
    stages: z.array(z.string()).min(1).optional(),
    /** In a team other than the contract team, these stages instead: a client team designs its own part first. */
    client_stages: z.array(z.string()).min(1).optional(),
    in: where,
    skippable_on: z.array(z.enum(ROUTES)).optional(),
    done_when: z.array(requirement).min(1),
  })
  .superRefine((s, ctx) => {
    if ((s.stage === undefined) === (s.stages === undefined))
      ctx.addIssue({ code: "custom", message: "Give either stage or stages" });
  })
  .transform(({ stage, stages, ...rest }) => ({ ...rest, stages: stages ?? (stage ? [stage] : []) }));

/**
 * What an assistant needs before it can run the engine's stages, and how to get it: `plugin:<id>` (a Claude Code
 * plugin), `skill:<name>` (a skill folder of Codex or Cursor) or `file:<path>` (in the checkout). The hub checks it in
 * hub doctor, hub setup and before the console starts a stage, so the engine stays replaceable.
 */
const engineRequirement = z.strictObject({
  check: z.string().regex(/^(plugin|skill|file):\S+$/, "Write the check as plugin:<id>, skill:<name> or file:<path>"),
  /** The command that installs it, as an argument list; setup runs it, and the site offers it as a fix. */
  install: z.array(z.string().min(1)).min(1).optional(),
  /** What to do by hand, when no command installs it. */
  hint: z.string().optional(),
});
export type EngineRequirement = z.output<typeof engineRequirement>;

export const engineSchema = z.strictObject({
  id: kebab,
  source: z.string(),
  version: z.string(),
  artifacts: z.string(),
  invoke: z.strictObject({ claude: z.string(), codex: z.string(), cursor: z.string() }),
  requires: z.strictObject({ claude: engineRequirement.optional(), codex: engineRequirement.optional(), cursor: engineRequirement.optional() }).optional(),
  steps: z.record(z.string().regex(KEBAB), engineStep),
  returns: z
    .record(
      z.string().regex(KEBAB),
      z
        .strictObject({ stage: z.string(), from: z.union([kebab, z.array(kebab).min(1)]), in: where, done_when: z.array(requirement).min(1) })
        .transform(({ from, ...rest }) => ({ ...rest, from: Array.isArray(from) ? from : [from] })),
    )
    .optional(),
});
export type Engine = z.output<typeof engineSchema>;
export type EngineStep = Engine["steps"][string];
