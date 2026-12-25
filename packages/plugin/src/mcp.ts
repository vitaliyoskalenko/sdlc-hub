// The MCP server the hub skills call: `node hub/cli.js mcp`, over stdio, started by the assistant.
// The tools are thin: each one calls the function in tools.ts and returns its text.

import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { hubAdoptPlan, hubAdoptSave, hubBug, hubCases, hubCasesAdd, hubConnected, hubCopyPlan, hubContract, hubLink, hubNew, hubPush, hubUpdateBranch, hubDecide, hubTools, hubToolsFix, hubValidation, hubNext, hubRecord, hubQa, hubRelease, hubReleaseEdit, hubSignoff, hubStatus, hubTest, hubVerdicts, type ToolContext, type ToolResult } from "./tools.ts";

const text = (r: ToolResult) => ({ content: [{ type: "text" as const, text: r.text }], ...(r.isError ? { isError: true } : {}) });
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/).describe("The feature's folder name under docs/features, for example tasks-issues");
const step = z.string().regex(/^[a-z0-9][a-z0-9-]*$/).describe("A step id from .hub/flow.yaml, for example clarify or tech-design");

/** The small release records that can be saved one by one or together. */
const releaseItems = [
  z.object({ kind: z.literal("check"), item: z.string(), done: z.boolean() }),
  z.object({ kind: z.literal("add-item"), item: z.string() }),
  z.object({ kind: z.literal("version"), team: z.string().describe("The team id, such as backend"), value: z.string().describe("The version shipped, such as v2.30.0; empty clears it") }),
] as const;

export function createHubMcp(ctx: ToolContext, version = "0.0.0"): McpServer {
  const server = new McpServer({ name: "hub", version });
  /** The answer from the newest main, and a line under it when the checkout could not take it. */
  const fresh = async (answer: () => ToolResult | Promise<ToolResult>) => {
    const old = await ctx.refresh?.().catch(() => undefined);
    const r = await answer();
    return text(old ? { ...r, text: `${r.text}\n\n${old}` } : r);
  };

  server.registerTool(
    "hub_status",
    {
      title: "Where features are",
      description: "Where every feature is, or one feature: its current step, who it waits on, waits between teams, and what is next for you. Reads files and changes nothing.",
      inputSchema: z.object({ slug: slug.optional() }),
      annotations: { readOnlyHint: true },
    },
    async ({ slug: s }) => fresh(() => hubStatus(ctx, s)),
  );

  server.registerTool(
    "hub_next",
    {
      title: "Your next step",
      description:
        "Checks the gate for your next step on a feature (or a named step): that the steps before it are done and that your role owns it. Returns the engine command to run unchanged, with the hub's prompt, or what is missing. When it hands out a stage, it records that the stage started (for the site); it changes no file.",
      inputSchema: z.object({ slug: slug.optional(), step: step.optional() }),
      annotations: { readOnlyHint: false, destructiveHint: false },
    },
    async ({ slug: s, step: st }) => fresh(() => hubNext(ctx, s, st)),
  );

  server.registerTool(
    "hub_new",
    {
      title: "Start a feature",
      description:
        "Starts a feature, for the person who owns the first step (the PO): its folder and hub/feature.yaml with the title, in this checkout, then the engine command of that step to run unchanged, as hub_next gives it. The files reach main with the stage's result, through hub_record.",
      inputSchema: z.object({ slug, title: z.string().min(1).describe("The feature's title, as people call it") }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s, title }) => text(hubNew(ctx, s, title)),
  );

  server.registerTool(
    "hub_record",
    {
      title: "Record that a stage finished",
      description: "Records that the stage hub_next handed out has finished, for the site's Running status and lead time, and saves what the stage left in this checkout (the files the person's role may change) as one merge request in their name that merges itself when hub-guard passes. Call it once the engine command has run to its end, in product-specs.",
      inputSchema: z.object({ slug, step }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s, step: st }) => text(await hubRecord(ctx, s, st)),
  );

  server.registerTool(
    "hub_signoff",
    {
      title: "Sign off a gate",
      description: "Records your sign-off of a step's gate in signoffs.yaml, through a merge request in your name that merges itself when hub-guard passes. Call it only after the person confirmed the sign-off.",
      inputSchema: z.object({ step, slug }),
      annotations: { destructiveHint: false },
    },
    async ({ step: st, slug: s }) => fresh(() => hubSignoff(ctx, st, s, "pass")),
  );

  server.registerTool(
    "hub_return",
    {
      title: "Return a step",
      description: "Sends a step back instead of signing it off, with the person's reason, through a merge request in their name. flow.yaml says where it goes back to. Call it only after the person confirmed the reason.",
      inputSchema: z.object({ step, slug, reason: z.string().min(1).describe("What has to change, in the person's words") }),
      annotations: { destructiveHint: false },
    },
    async ({ step: st, slug: s, reason }) => fresh(() => hubSignoff(ctx, st, s, "return", reason)),
  );

  server.registerTool(
    "hub_confirm",
    {
      title: "Confirm a step still holds",
      description:
        "After something a step is built on changed (hub_status lists them as To recheck): records the owner's no change needed for that step in signoffs.yaml, through a merge request in their name. With step clarify, the PO records that only the wording of the spec changed, which answers every document the spec change marked. Call it only after the person confirmed.",
      inputSchema: z.object({ step, slug }),
      annotations: { destructiveHint: false },
    },
    async ({ step: st, slug: s }) => fresh(() => hubSignoff(ctx, st, s, "confirm")),
  );

  server.registerTool(
    "hub_bug",
    {
      title: "File a bug",
      description: "Files a bug in the feature as hub/bugs/BUG-NNNN.md, through a merge request. QA files bugs; the owning team fixes them.",
      inputSchema: z.object({
        slug,
        title: z.string().min(1),
        team: z.string().describe("The id of the team that owns the bug, from .hub/config.yaml"),
        severity: z.enum(["critical", "high", "medium", "low"]),
        ac: z.string().optional().describe("The acceptance criterion it breaks, for example AC-04"),
        platforms: z.array(z.string()).optional(),
        body: z.string().optional().describe("Steps, expected and actual"),
      }),
      annotations: { destructiveHint: false },
    },
    async (a) => text(await hubBug(ctx, a)),
  );

  server.registerTool(
    "hub_cases",
    {
      title: "Test cases of a feature",
      description: "The criteria, the platforms, the test cases there are and the bugs. Reads files and changes nothing.",
      inputSchema: z.object({ slug }),
      annotations: { readOnlyHint: true },
    },
    async ({ slug: s }) => fresh(() => hubCases(ctx, s)),
  );

  server.registerTool(
    "hub_cases_add",
    {
      title: "Add test cases",
      description: "Adds QA's test cases to the feature as hub/cases/TC-NNNN.yaml, all in one merge request in the person's name. Call it only after the person confirmed the cases.",
      inputSchema: z.object({
        slug,
        cases: z
          .array(
            z.object({
              title: z.string().min(1).describe("What it checks"),
              ac: z.string().optional().describe("The criterion, for example AC-04"),
              on: z.array(z.string()).optional().describe("The platforms; all of them when left out"),
              steps: z.string().optional(),
              expect: z.string().min(1).describe("What must happen"),
              run: z.enum(["person", "autotest"]),
              from: z.string().optional().describe("The bug it comes from, for example BUG-0006"),
            }),
          )
          .min(1),
      }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s, cases }) => text(await hubCasesAdd(ctx, s, cases)),
  );

  server.registerTool(
    "hub_qa",
    {
      title: "QA state of a feature",
      description: "The verdict of every criterion on every platform, the bugs, the latest CI run of each team and the final decisions so far. Reads files and changes nothing.",
      inputSchema: z.object({ slug }),
      annotations: { readOnlyHint: true },
    },
    async ({ slug: s }) => fresh(() => hubQa(ctx, s)),
  );

  const verdict = z.object({
    ac: z.string().regex(/^AC-\d+[a-z]?$/).describe("The criterion, for example AC-04 or AC-02b"),
    platform: z.string().describe("A platform of the feature, as hub_qa lists them"),
    verdict: z.enum(["pass", "fail", "na"]),
    bugs: z.array(z.string().regex(/^BUG-\d{4,}$/)).optional().describe("For a fail: the bug or bugs it found"),
  });
  server.registerTool(
    "hub_verdicts",
    {
      title: "Record verdicts",
      description: "Records QA's verdicts at verify in hub/verification.yaml, through a merge request in the person's name. A fail names its bug: file it with hub_bug first. Call it only after the person confirmed the verdicts.",
      inputSchema: z.object({ slug, verdicts: z.array(verdict).min(1) }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s, verdicts }) => text(await hubVerdicts(ctx, s, verdicts)),
  );

  server.registerTool(
    "hub_decide",
    {
      title: "The QA decision",
      description: "QA's final check (qa-final): pass to release, or return to verify with the reason and the bugs. Saved through a merge request in the person's name. Call it only after the person confirmed the decision.",
      inputSchema: z.object({ slug, decision: z.enum(["pass", "return"]), reason: z.string().optional(), bugs: z.array(z.string().regex(/^BUG-\d{4,}$/)).optional() }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s, decision, reason, bugs }) => text(await hubDecide(ctx, s, decision, reason, bugs)),
  );

  server.registerTool(
    "hub_release",
    {
      title: "Release state of a feature",
      description: "The staging smoke check, the acceptance and the go or no-go, the checklist, the rollout and the watch period. Reads files and changes nothing.",
      inputSchema: z.object({ slug }),
      annotations: { readOnlyHint: true },
    },
    async ({ slug: s }) => fresh(() => hubRelease(ctx, s)),
  );

  server.registerTool(
    "hub_release_edit",
    {
      title: "Record a release change",
      description:
        "Records a release change in release.yaml through a merge request: the smoke check, a checklist item done or not, a new item, a team's version, or the rollout stage (Ops); the go or no-go (PM). Checklist items and versions the person confirmed together go in one call, as a batch: one merge request. It records what people did; it never starts a production job. Call it only after the person confirmed the change.",
      inputSchema: z.object({
        slug,
        edit: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("batch"), edits: z.array(z.discriminatedUnion("kind", releaseItems)).min(1) }),
          z.object({ kind: z.literal("smoke"), value: z.enum(["pending", "passed", "failed"]) }),
          z.object({ kind: z.literal("go"), value: z.enum(["go", "no-go"]), reason: z.string().optional().describe("Why not, for a no-go") }),
          z.object({ kind: z.literal("rollout"), stage: z.number().min(0).max(100) }),
          ...releaseItems,
        ]),
      }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s, edit }) => text(await hubReleaseEdit(ctx, s, edit)),
  );

  server.registerTool(
    "hub_test",
    {
      title: "Run the autotests locally",
      description: "Runs the team's test command from .hub/config.yaml in the person's clone of the team repository and records the run in hub-state with the label local. A local run never counts for the autotests gate.",
      inputSchema: z.object({ slug, team: z.string().optional().describe("One team; by default the person's own team") }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s, team }) => text(hubTest(ctx, s, team)),
  );

  server.registerTool(
    "hub_validation",
    {
      title: "Save a validation report",
      description: "Saves a validation report as hub/validation/<time>.md in the feature, through a merge request. Call it only after the person asked to save the report; never in a headless run.",
      inputSchema: z.object({ slug, report: z.string().min(1).describe("The report in Markdown: a heading per document, then Consistent or the conflicts with a proposed fix") }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s, report }) => text(await hubValidation(ctx, s, report)),
  );

  server.registerTool(
    "hub_link",
    {
      title: "Save a link of a feature",
      description:
        "Saves one link of a feature in its feature.yaml (jira, taskme, confluence, figma or staging), through a merge request in the person's name. The designer saves the feature's Figma page this way, which is all of feature.yaml their role may change. Call it once the person has the link.",
      inputSchema: z.object({ slug, kind: z.enum(["jira", "taskme", "confluence", "figma", "staging"]), url: z.string().regex(/^https:\/\/\S+$/).describe("The link, https") }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s, kind, url }) => text(await hubLink(ctx, s, kind, url)),
  );

  server.registerTool(
    "hub_reply",
    {
      title: "Answer the return of a step",
      description:
        "For whoever reworks a returned step: records that nothing had to change, and why, in signoffs.yaml through a merge request in the person's name. The gate then asks its signers again, with this answer. Call it only after the person said nothing had to change and gave the reason in this chat.",
      inputSchema: z.object({ step: z.string(), slug, reason: z.string().min(1).describe("Why nothing had to change, in the person's words") }),
      annotations: { destructiveHint: false },
    },
    async ({ step: st, slug: s, reason }) => fresh(() => hubSignoff(ctx, st, s, "reply", reason)),
  );

  server.registerTool(
    "hub_push",
    {
      title: "Push the feature's branch of your team repository",
      description:
        "Pushes feat/<slug> of the person's clone of their team's repository to its origin, so the team's pipeline publishes the stage's result for everyone. Never with force. Call it only after the person said yes to pushing it in this chat.",
      inputSchema: z.object({ slug }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s }) => text(await hubPush(ctx, s)),
  );

  server.registerTool(
    "hub_update_branch",
    {
      title: "Bring the feature's branch up to date",
      description:
        "Merges the remote's feat/<slug> and main into feat/<slug> of the person's clone of their team's repository, before a stage starts or after a refused push. Settles conflicts in the shared files (main's copy) and in tasks/tracker.md (both sides' rows); any other conflict undoes the merge and names the files. Refuses with uncommitted changes. Never pushes.",
      inputSchema: z.object({ slug }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s }) => text(hubUpdateBranch(ctx, s)),
  );

  server.registerTool(
    "hub_contract",
    {
      title: "Open the contract merge request to product-specs",
      description:
        "For the contract team's lead after the api stage: copies sad.md, data-model.md and contracts/ of the feature, as feat/<slug> of the contract team's repository has them on its remote, into the feature's folder of product-specs as one merge request in the person's name. It completes the api step; the other teams' leads then sign it off. Refused while the clone has unpushed commits: push first. Call it only after the person said yes in this chat.",
      inputSchema: z.object({ slug }),
      annotations: { destructiveHint: false },
    },
    async ({ slug: s }) => text(await hubContract(ctx, s)),
  );

  server.registerTool(
    "hub_tools",
    {
      title: "Your assistant's tools",
      description:
        "What this person's assistant has for the hub: the CLI and its sign-in, the hub's plugin, the engine, and the MCP servers of their role (Figma, Jira and Confluence, TaskMe, the git host, a browser) with whether each is added and signed in to. Reads and changes nothing.",
      inputSchema: z.object({ server: z.string().optional().describe("One MCP server, by its name in config.yaml") }),
      annotations: { readOnlyHint: true },
    },
    async ({ server: x }) => text(await hubTools(ctx, x)),
  );

  server.registerTool(
    "hub_tools_fix",
    {
      title: "Fix one of your tools",
      description:
        "Runs the hub's own fix of one check from hub_tools: plugin (the hub's plugin), engine (the engine's plugin), or mcp:<server> (adds that MCP server of the person's role to their assistant, for this checkout). The person signs in to a server themself. Call it only after the person said yes.",
      inputSchema: z.object({ id: z.string().regex(/^(plugin|engine|mcp:[a-z][a-z0-9-]*)$/).describe("The check's id, as hub_tools lists it") }),
      annotations: { destructiveHint: false },
    },
    async ({ id }) => text(await hubToolsFix(ctx, id)),
  );

  server.registerTool(
    "hub_connected",
    {
      title: "Record that an MCP server works",
      description: "Records on this machine whether an MCP server of the project answered in this assistant, after calling one of its read-only tools. The site's Your guide and the hub's prompts use it.",
      inputSchema: z.object({ server: z.string().describe("The server's name in config.yaml, such as figma"), ok: z.boolean(), note: z.string().optional().describe("What failed, in a few words") }),
      annotations: { destructiveHint: false },
    },
    async ({ server: x, ok, note }) => text(hubConnected(ctx, x, ok, note)),
  );

  const link = z.string().regex(/^https:\/\/\S+$/);
  const links = z.object({ jira: link.optional(), taskme: link.optional(), confluence: link.optional(), figma: link.optional(), staging: link.optional() });
  server.registerTool(
    "hub_adopt_plan",
    {
      title: "How to adopt a source",
      description:
        "For a project the hub joins mid-way: what to read in one source (figma, jira, taskme, confluence or repos) through its MCP server, read only, the hub's features and conventions, and the items to propose. Reads and changes nothing.",
      inputSchema: z.object({ source: z.enum(["figma", "jira", "taskme", "confluence", "repos"]) }),
      annotations: { readOnlyHint: true },
    },
    async ({ source }) => text(hubAdoptPlan(ctx, source)),
  );

  server.registerTool(
    "hub_adopt_save",
    {
      title: "Save what a source already has",
      description:
        "Saves what /hub:adopt read from a source as docs/adopt/<source>.yaml (the items, for the site) and .md (the report, for people), through a merge request in the person's name. Nothing in the source changes. Call it only after the person confirmed the items.",
      inputSchema: z.object({
        source: z.enum(["figma", "jira", "taskme", "confluence", "repos"]),
        items: z.array(
          z.discriminatedUnion("kind", [
            z.object({ kind: z.literal("link"), feature: slug, links, name: z.string(), why: z.string().optional() }),
            z.object({ kind: z.literal("feature"), slug, title: z.string(), links: links.optional(), name: z.string(), why: z.string().optional() }),
            z.object({ kind: z.literal("design-system"), content: z.string(), name: z.string(), why: z.string().optional() }),
            z.object({ kind: z.literal("unmatched"), name: z.string(), link: link.optional(), why: z.string().optional() }),
          ]),
        ),
        report: z.string().min(1).describe("Markdown for people: what was read, what matched, what did not"),
      }),
      annotations: { destructiveHint: false },
    },
    async ({ source, items, report }) => text(await hubAdoptSave(ctx, source, items, report)),
  );

  server.registerTool(
    "hub_copy_plan",
    {
      title: "What to copy to the tracker",
      description:
        "For the one-way copy of a feature's tasks and bugs to the project's tracker (Jira or TaskMe): each item with the key its copy is found by, where it goes and how to write it through the tracker's MCP server. Reads and changes nothing.",
      inputSchema: z.object({ slug }),
      annotations: { readOnlyHint: true },
    },
    async ({ slug: s }) => fresh(() => hubCopyPlan(ctx, s)),
  );

  return server;
}
