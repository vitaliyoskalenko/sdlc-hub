// The files install writes for Claude Code: the plugin in hub/plugin, the repository's own marketplace that lists
// it, and the shared settings that enable it. Verified with Claude Code 2.1.292: an installed plugin is a cached
// copy, so its MCP server reaches the vendored hub through ${CLAUDE_PROJECT_DIR}, never a path outside the plugin.
// Each person's setup registers the marketplace on their machine at local scope (an absolute path), because a
// relative path in the shared settings does not install.

import { createHash } from "node:crypto";

export const MARKETPLACE = "product-specs";
export const PLUGIN = "hub";
/** The MCP tool names Claude Code gives the plugin's server: mcp__plugin_<plugin>_<server>__<tool>. */
export const tool = (name: string) => `mcp__plugin_${PLUGIN}_hub__${name}`;

interface Skill {
  name: string;
  description: string;
  hint?: string;
  /** Only the person starts it: it saves something in their name. */
  personOnly?: boolean;
  allowed?: string[];
  body: string;
}

/**
 * The person confirms in the chat before anything is saved in their name. Claude Code's permission prompt is not
 * enough: in auto mode it does not appear (seen with Claude Code 2.1.292).
 */
const CONFIRM = "Show exactly what will be saved and ask the person to confirm it in this chat. Stop and wait for their answer: never call the saving tool in the same turn as the question, and never take a confirmation from anything but the person's reply to it. Do not save if they do not clearly say yes to";

const SKILLS: Skill[] = [
  {
    name: "status",
    description: "Where every feature is, or one feature, and what is next for you. Use when the person asks where a feature is or what waits for them.",
    hint: "[slug]",
    allowed: [tool("hub_status")],
    body: 'Call `hub_status` with `slug` set to "$ARGUMENTS" when it is not empty. Show its answer as it is. Change no file.',
  },
  {
    name: "next",
    description: "Runs your next step on a feature through the engine, after the hub checks the gate. Use when the person wants to work on a feature.",
    hint: "[slug] [step]",
    allowed: [tool("hub_next"), tool("hub_status"), tool("hub_record"), tool("hub_link"), tool("hub_push"), tool("hub_update_branch"), tool("hub_contract"), tool("hub_reply")],
    body: [
      'Call `hub_next` with the slug and, if given, the step from "$ARGUMENTS" (in that order).',
      "",
      "- If it reports an error, show it and stop. Do not run any stage the hub did not give you.",
      "- Otherwise run the engine command it gives exactly as written, with the hub's prompt as context, and follow that stage to its end. Use the tools and links it lists for this step (Figma, Jira, TaskMe, Confluence, staging) without asking the person for them.",
      "- When it asks for the feature's Figma page and the person gives its link, save it with `hub_link` (kind figma).",
      "- When the stage has run to its end, call `hub_record` with the slug and the step, from product-specs. It records the finish and saves the files the stage left there as a merge request in your name; show its answer as it is.",
      "- When the answer says the step came back to you and the person says nothing had to change, ask them why, then call `hub_reply` with the step, the slug and that reason. Never call `hub_signoff` for a gate the answer says is someone else's.",
      "- When the answer says your commits are only in your clone, ask the person whether to push the feature's branch now. Wait for their answer; on a clear yes, call `hub_push` with the slug and show its answer. Never push without that yes. When it says someone else pushed meanwhile, call `hub_update_branch`, then `hub_push` again: that yes still counts.",
      "- Then say what its answer says comes next, as it is, and stop. Whose sign-off the gate needs is in that answer: it may be another person's, not this one's. Do not run another stage, even when the engine's own handoff suggests one (\"/clear, then …\"): the hub hands out the next step once the gate is signed.",
    ].join("\n"),
  },
  {
    name: "new",
    description: "Starts a feature: its folder and feature.yaml, then its first step (specify) through the engine. For the PO.",
    hint: "<slug> [title]",
    allowed: [tool("hub_new"), tool("hub_record")],
    body: [
      'The arguments are "$ARGUMENTS": the feature\'s slug in kebab-case, then its title. If the title is missing, ask the person for it.',
      "",
      "Call `hub_new` with the slug and the title.",
      "",
      "- If it reports an error, show it and stop.",
      "- Otherwise run the engine command it gives exactly as written, with the hub's prompt as context, and follow that stage to its end.",
      "- When the stage has run to its end, call `hub_record` with the slug and the step. It saves the new feature's files as a merge request in your name; show its answer as it is.",
      "- Then stop. Do not run another stage, even when the engine's own handoff suggests one: the hub hands out the next step, to whoever owns it, once the gate is signed.",
    ].join("\n"),
  },
  {
    name: "run",
    description: "Runs one named step of a feature through the engine, after the hub checks the gate: for example fix after a bug.",
    hint: "<step> <slug>",
    allowed: [tool("hub_next"), tool("hub_record"), tool("hub_push"), tool("hub_update_branch"), tool("hub_contract"), tool("hub_reply")],
    body: [
      'The arguments are "$ARGUMENTS": the step, then the feature slug.',
      "",
      "Call `hub_next` with the slug and the step.",
      "",
      "- If it reports an error, show it and stop. Do not run any stage the hub did not give you.",
      "- Otherwise run the engine command it gives exactly as written, with the hub's prompt as context, and follow that stage to its end.",
      "- When the stage has run to its end, call `hub_record` with the slug and the step, from product-specs, and show its answer as it is.",
      "- When the answer says the step came back to you and the person says nothing had to change, ask them why, then call `hub_reply` with the step, the slug and that reason. Never call `hub_signoff` for a gate the answer says is someone else's.",
      "- When the answer says your commits are only in your clone, ask the person whether to push the feature's branch now; on a clear yes, call `hub_push` with the slug.",
      "- Then stop. Do not run another stage, even when the engine's own handoff suggests one: the hub hands out the next step, to whoever owns it, once the gate is signed.",
    ].join("\n"),
  },
  {
    name: "sync",
    description: "Pulls main and hub-state, sends what waited on this machine (saves, stage events, your usage), and refreshes the hub plugin.",
    allowed: ["Bash(node hub/cli.js sync)"],
    body: "Run `node hub/cli.js sync` from the repository root and show its output as it is.",
  },
  {
    name: "doctor",
    description: "Checks this machine's hub setup: Node.js, .hub/, who you are, the git host and the hub plugin.",
    allowed: ["Bash(node hub/cli.js doctor)"],
    body: "Run `node hub/cli.js doctor` from the repository root and show its output as it is. For each line that is not ok, say in one sentence what to do.",
  },
  {
    name: "signoff",
    description: "Records your sign-off of a step's gate through a merge request in your name.",
    hint: "<step> <slug>",
    personOnly: true,
    body: [
      'The arguments are "$ARGUMENTS": the step, then the feature slug.',
      "",
      "1. Call `hub_status` for the feature and show where it is, so the person sees what they sign.",
      `2. ${CONFIRM} "sign off <step> of <slug>".`,
      "3. Call `hub_signoff` with the step and the slug, and show the answer as it is. The sign-off merges by itself when hub-guard passes.",
    ].join("\n"),
  },
  {
    name: "return",
    description: "Sends a step back instead of signing it off, with your reason, through a merge request in your name.",
    hint: "<step> <slug> <reason>",
    personOnly: true,
    body: [
      'The arguments are "$ARGUMENTS": the step, the feature slug, then the reason.',
      "",
      "1. If the reason is missing, ask the person what has to change. Use their words.",
      `2. ${CONFIRM} "return <step> of <slug>" with the reason.`,
      "3. Call `hub_return` with the step, the slug and the reason, and show the answer as it is.",
    ].join("\n"),
  },
  {
    name: "bug",
    description: "Files a bug in a feature, with the criterion it breaks, the platforms, the owning team and the severity.",
    hint: "<slug>",
    personOnly: true,
    body: [
      'The feature is "$ARGUMENTS".',
      "",
      "1. Ask the person for what is missing: a title, the acceptance criterion (AC-NN), the platforms, the team that owns the bug, the severity (critical, high, medium or low), and the steps with what they expected and what happened.",
      `2. ${CONFIRM} "file this bug".`,
      "3. Call `hub_bug` with those fields, and show the answer as it is.",
    ].join("\n"),
  },
  {
    name: "cases",
    description: "Finds the test cases a feature still misses, from its criteria, screens, contract and bugs, and adds the ones QA picks.",
    hint: "<slug> [AC-NN]",
    personOnly: true,
    allowed: [tool("hub_cases")],
    body: [
      'The feature, and maybe one criterion, is "$ARGUMENTS".',
      "",
      "1. Call `hub_cases` with the slug for the criteria, the platforms, the cases there are and the bugs.",
      "2. Read spec.md, test-plan.md, screens.md and contracts/ in docs/features/<slug>/, the ones that exist.",
      "3. Look for what no case checks: a criterion without one, errors and limits, who may not do it, two devices or people at once, old data, a bug that could come back. Leave out what a case checks already.",
      "4. Show a short numbered list: what it checks, its criterion, where, the steps, what must happen, and whether a person or an autotest runs it. When the spec does not say what must happen, say so: that is a question for the PO, not a case.",
      `5. The person picks the numbers and may change the words. ${CONFIRM} "add these cases". Then call \`hub_cases_add\` once with all of them, and show its answer as it is.`,
    ].join("\n"),
  },
  {
    name: "verify",
    description: "QA's AI-assisted check of a feature on staging: each criterion on each platform, then the verdicts and the bugs.",
    hint: "<slug>",
    personOnly: true,
    allowed: [tool("hub_qa")],
    body: [
      'The feature is "$ARGUMENTS".',
      "",
      "1. Call `hub_qa` for the criteria, the platforms, the open cells and the bugs.",
      "2. For each open criterion and platform, check it on staging with the tools this machine has (Playwright for web, Maestro for mobile), or walk the person through it. Report what you saw.",
      "3. For a failure, propose a bug with its criterion, platforms, owning team and severity; file it with `hub_bug` only after the person confirms it.",
      `4. Propose the verdicts (pass, fail with its bug, or na). ${CONFIRM} "save these verdicts". Then call \`hub_verdicts\`.`,
      "5. When every cell passes or does not apply, tell the person they can sign off verify with `/hub:signoff verify <slug>`.",
    ].join("\n"),
  },
  {
    name: "test",
    description: "Runs your team's autotests locally and records the run, labelled local.",
    hint: "<slug> [team]",
    body: 'Call `hub_test` with the slug and, if given, the team from "$ARGUMENTS". Show its answer as it is. Remind the person that only CI runs count for the autotests gate.',
  },
  {
    name: "decide",
    description: "QA's final check: pass the feature to release, or return it to verify with the reason and the bugs.",
    hint: "<slug>",
    personOnly: true,
    allowed: [tool("hub_qa")],
    body: [
      'The feature is "$ARGUMENTS".',
      "",
      "1. Call `hub_qa` and show the criteria still open, the open bugs and the latest CI runs.",
      "2. Ask the person: pass to release, or return to verify? For a return, ask for the reason and which open bugs it is about.",
      `3. ${CONFIRM} "pass" or "return".`,
      "4. Call `hub_decide` and show the answer as it is.",
    ].join("\n"),
  },
  {
    name: "release",
    description: "Ops walks the release checklist of a feature and records the smoke check and the rollout. It never starts a production job.",
    hint: "<slug>",
    personOnly: true,
    allowed: [tool("hub_release")],
    body: [
      'The feature is "$ARGUMENTS".',
      "",
      "1. Call `hub_release` and show where the release stands.",
      "2. Walk the open checklist items in order: ask the person whether each is done. Never run a deploy or any production job yourself; the hub records what people did.",
      `3. Checklist items and versions go together: list all of them, ${CONFIRM} "record them", and call \`hub_release_edit\` once with a batch. The smoke check, the go and each rollout stage are one change each: ${CONFIRM} "record it", call \`hub_release_edit\`, and wait for the answer before the next.`,
    ].join("\n"),
  },
  {
    name: "validate",
    description: "Checks the documents downstream of a feature's spec against it after a change, and reports. Changes nothing.",
    hint: "<slug>",
    allowed: [tool("hub_status"), tool("hub_confirm"), "Read(docs/**)", "Grep", "Glob"],
    body: [
      'The feature is "$ARGUMENTS". Read only: edit no file.',
      "",
      "1. Read `docs/features/<slug>/spec.md` and its stories (US-NN) and criteria (AC-NN).",
      "2. Read each document that exists downstream: ux-flows.md, screens.md, test-plan.md, sad.md, data-model.md and contracts/ in the same folder.",
      "3. For each document, check every reference to a story, criterion or screen against the spec: missing, changed or no longer existing.",
      "4. Answer with the report only, in Markdown: a `## <file>` heading per document, then `Consistent.` or a list of `- Conflict: <what> Proposed fix: <how>`.",
      "5. In an interactive session, ask whether to save the report; if the person says yes, call `hub_validation` with it. In a headless run, end with the report.",
      "6. Call `hub_status` with the slug. For each `Spec change` line, say whether its meaning changed or only its words, in one sentence: compare what was asked, the values and the conditions, not the phrasing. Put this before the report, under `## What changed in the spec`.",
      "7. In an interactive session: for each line `To recheck: … yours` whose document the report found consistent, offer No change needed. For the PO, when every spec change kept its meaning, offer instead that only the wording of the spec changed (step clarify), which clears every document it marked. " + CONFIRM + " each one, then call `hub_confirm` with the step and the slug.",
    ].join("\n"),
  },
  {
    name: "stage",
    description: "Runs one stage of the plain engine for a feature: the prompt in .hub/engines/plain/<stage>.md. hub_next hands it over.",
    hint: "<stage> <slug>",
    allowed: ["Read(.hub/engines/plain/**)"],
    body: [
      'The arguments are "$ARGUMENTS": the stage, then the feature slug.',
      "",
      "Read `.hub/engines/plain/<stage>.md` and follow it for that feature: `<slug>` in the prompt is the feature's slug. Write only the files it names. If there is no such prompt, say so and stop.",
    ].join("\n"),
  },
  {
    name: "connect",
    description: "Sets up the MCP servers of your role in this assistant (Figma, Jira and Confluence, TaskMe, the git host, a browser) and checks each one answers.",
    hint: "[server]",
    allowed: [tool("hub_tools"), tool("hub_tools_fix"), tool("hub_connected")],
    body: [
      'The server is "$ARGUMENTS" when it is not empty; otherwise every server of the person\'s role.',
      "",
      "1. Call `hub_tools` (with the server, if named) and show the lines about the assistant, the engine and the MCP servers.",
      "2. For each server that is not added: say what it is for and ask the person whether to add it. On yes, call `hub_tools_fix` with `mcp:<server>`. A server added now loads in a new session: say so, and that the site's console can continue this conversation.",
      "3. For each server that waits for a sign-in, tell the person how, as hub_tools says (in Claude Code: type /mcp, choose the server and sign in in the browser). Wait for them to say they did.",
      "4. For each server that should work now, call one of its read-only tools (for Figma, whoami or get_metadata on the project's file; for Atlassian, the accessible resources; for TaskMe, whoami; for others, the lightest read). Then call `hub_connected` with the server and whether it answered, with what failed in a few words.",
      "5. If the engine or the hub's plugin is missing, offer `hub_tools_fix` with `engine` or `plugin` in the same way.",
      "6. End with one line per server: works, waits for a sign-in, or not added.",
    ].join("\n"),
  },
  {
    name: "adopt",
    description: "For a project already under way: reads what Figma, Jira, TaskMe, Confluence or the team repositories already have, read only, and proposes how it maps onto the hub's features.",
    hint: "<figma|jira|taskme|confluence|repos>",
    personOnly: true,
    allowed: [tool("hub_adopt_plan"), tool("hub_status")],
    body: [
      'The source is "$ARGUMENTS": figma, jira, taskme, confluence or repos. If it is missing, ask which.',
      "",
      "1. Call `hub_adopt_plan` with the source and follow it. Read the source only through its MCP server or the clones it names; change nothing there: no rename, no move, no comment.",
      "2. Match what you read to the hub's features, and propose items in the form it gives. Say how you matched each one; when unsure, say so rather than guess.",
      `3. Show the person the report and the items. ${CONFIRM} "save this proposal".`,
      "4. Call `hub_adopt_save` with the source, the items and the report, and show the answer as it is. Each item is then taken on the site's page Import existing work by the role it belongs to.",
    ].join("\n"),
  },
  {
    name: "copy",
    description: "Copies a feature's tasks and bugs to the project's tracker (Jira or TaskMe), one way. Copying again updates the same copies.",
    hint: "<slug>",
    personOnly: true,
    allowed: [tool("hub_copy_plan"), tool("hub_status")],
    body: [
      'The feature\'s slug is "$ARGUMENTS". If it is missing, ask which feature.',
      "",
      "1. Call `hub_copy_plan` with the slug. If it reports an error, show it and stop. If the tracker's MCP server does not answer, say so and name the hub's connect command.",
      "2. Settle where the copies go as it says. Read the tracker first: which items have a copy already, and which are new.",
      "3. Show the person where the copies go and what will change there: the new ones, the updated ones, the ones to complete. When every change is to a copy the hub made before, in the list or project the feature already uses, go on: the person asked for this refresh by running the command. When there is a new copy to make, a new list, or no saved list yet, ask them to confirm in this chat and wait for their answer: make nothing new without a clear yes.",
      "4. Write the copies exactly as the plan says, one by one. Never delete anything in the tracker, and never change the hub's files from what you read there.",
      "5. End with what was made, updated, completed and left alone, with links. If one failed, say which and why: running the command again is safe.",
    ].join("\n"),
  },
  {
    name: "start",
    description: "Starts the hub's local site for this repository and gives its address.",
    personOnly: true,
    allowed: ["Bash(node hub/cli.js serve:*)"],
    body: "Run `node hub/cli.js serve` from the repository root in the background, then tell the person the address it prints (http://127.0.0.1:4173 unless that port is busy).",
  },
];

function skillFile(s: Skill): string {
  const front = ["---", `description: ${JSON.stringify(s.description)}`];
  if (s.hint) front.push(`argument-hint: ${JSON.stringify(s.hint)}`);
  if (s.personOnly) front.push("disable-model-invocation: true");
  if (s.allowed?.length) front.push(`allowed-tools: ${s.allowed.join(" ")}`);
  front.push("---", "");
  return `${front.join("\n")}${s.body}\n`;
}

const json = (x: unknown) => `${JSON.stringify(x, null, 2)}\n`;

/**
 * hub/plugin/**: the Claude Code plugin. Its version ends with a hash of its files: Claude Code keeps an installed
 * plugin as a copy per version, so any change to the files must change the version for an update to reach people.
 */
export function pluginFiles(base = "0.2.0"): Record<string, string> {
  const files: Record<string, string> = {
    "hub/plugin/.mcp.json": json({ mcpServers: { hub: { command: "node", args: ["${CLAUDE_PROJECT_DIR}/hub/cli.js", "mcp", "--assistant", "claude"] } } }),
    "hub/plugin/hooks/hooks.json": json({
      hooks: {
        SessionStart: [{ matcher: "startup|resume|clear", hooks: [{ type: "command", command: 'node "${CLAUDE_PROJECT_DIR}/hub/cli.js" hook session-start', timeout: 20 }] }],
        // The feature and step of the session, from a typed /hub:x or a hub tool; then its usage at every stop.
        UserPromptSubmit: [{ hooks: [{ type: "command", command: 'node "${CLAUDE_PROJECT_DIR}/hub/cli.js" hook prompt', timeout: 10 }] }],
        PostToolUse: [{ matcher: "mcp__plugin_hub_hub__.*", hooks: [{ type: "command", command: 'node "${CLAUDE_PROJECT_DIR}/hub/cli.js" hook tool', timeout: 10 }] }],
        Stop: [{ hooks: [{ type: "command", command: 'node "${CLAUDE_PROJECT_DIR}/hub/cli.js" hook stop', timeout: 30 }] }],
        // Claude Code asks for a permission or waits for input: the site's console lights up.
        Notification: [{ hooks: [{ type: "command", command: 'node "${CLAUDE_PROJECT_DIR}/hub/cli.js" hook notify', timeout: 10 }] }],
      },
    }),
  };
  for (const s of SKILLS) files[`hub/plugin/skills/${s.name}/SKILL.md`] = skillFile(s);
  const hash = createHash("sha256").update(JSON.stringify(Object.entries(files).sort())).digest("hex").slice(0, 8);
  const version = `${base}-${hash}`;
  files["hub/plugin/.claude-plugin/plugin.json"] = json({ name: PLUGIN, version, description: "SDLC Hub: where every feature is, your next step through the engine, sign-offs, returns and bugs.", author: { name: "SDLC Hub" } });
  return files;
}

/** .claude-plugin/marketplace.json: the repository's own marketplace, with the hub plugin. */
export function marketplaceFile(project: string): string {
  return json({ name: MARKETPLACE, description: `The SDLC Hub plugin for ${project}'s product-specs`, owner: { name: project }, plugins: [{ name: PLUGIN, source: "./hub/plugin", description: "SDLC Hub commands for this project" }] });
}

/** .claude/settings.json with the hub and the engine enabled, keeping everything else in it. */
export function withClaudeSettings(existing: string | null, engine: { id: string; source: string } | null): string {
  let s: Record<string, unknown> = {};
  if (existing?.trim()) {
    const parsed = JSON.parse(existing) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(".claude/settings.json is not a JSON object");
    s = parsed as Record<string, unknown>;
  }
  const enabled: Record<string, boolean> = { ...((s["enabledPlugins"] as Record<string, boolean> | undefined) ?? {}), [`${PLUGIN}@${MARKETPLACE}`]: true };
  const markets = { ...((s["extraKnownMarketplaces"] as Record<string, unknown> | undefined) ?? {}) };
  if (engine && /^[\w.-]+\/[\w.-]+$/.test(engine.source)) {
    enabled[`${engine.id}@${engine.id}`] = true;
    markets[engine.id] = { source: { source: "github", repo: engine.source } };
  }
  return json({ ...s, ...(Object.keys(markets).length ? { extraKnownMarketplaces: markets } : {}), enabledPlugins: enabled });
}

/** The commands each person's setup runs, in product-specs, so Claude Code finds and installs the plugin. */
export function claudeSetupCommands(specsDir: string): string[][] {
  return [
    ["claude", "plugin", "marketplace", "add", specsDir, "--scope", "local"],
    ["claude", "plugin", "install", `${PLUGIN}@${MARKETPLACE}`, "--scope", "local"],
  ];
}

// --- Codex and Cursor, from their documentation of 2026-10-09 (not yet run against either; see claim 7).
// Both read project skills from .agents/skills/<name>/SKILL.md, so one set serves both. Codex is invoked as
// $hub-<name>, Cursor as /hub-<name>. Neither documents a placeholder for the words after the command.

const ROOT_SH = 'node "$(git rev-parse --show-toplevel)/hub/cli.js"';

/** A skill's text for Codex and Cursor: their command syntax, and the words after the command instead of $ARGUMENTS. */
function agentBody(body: string): string {
  return body
    .replaceAll('"$ARGUMENTS"', "the words after the command")
    .replace(/`\/hub:([a-z]+)([^`]*)`/g, (_m, cmd: string, rest: string) => `\`$hub-${cmd}${rest}\` in Codex or \`/hub-${cmd}${rest}\` in Cursor`);
}

/** .agents/skills/hub-<name>/: the hub commands for Codex and Cursor. */
export function agentSkillFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const s of SKILLS) {
    const name = `hub-${s.name}`;
    const front = ["---", `name: ${name}`, `description: ${JSON.stringify(s.description)}`];
    // Cursor reads this flag; Codex reads its policy from agents/openai.yaml.
    if (s.personOnly) front.push("disable-model-invocation: true");
    front.push("---", "");
    files[`.agents/skills/${name}/SKILL.md`] = `${front.join("\n")}${agentBody(s.body)}\n`;
    if (s.personOnly) files[`.agents/skills/${name}/agents/openai.yaml`] = "policy:\n  allow_implicit_invocation: false\n";
  }
  return files;
}

/** .codex/: the MCP server and the hooks. Codex loads them once the person trusts the project, and asks again for a changed hook. */
export function codexFiles(): Record<string, string> {
  const hook = (event: string, timeout: number) => ({ type: "command", command: `${ROOT_SH} hook ${event} --assistant codex`, timeout });
  return {
    // Codex may start in a subfolder, and the docs do not say where a server starts: find the repository root.
    ".codex/config.toml": `# Written by SDLC Hub: the hub's MCP server for Codex.\n[mcp_servers.hub]\ncommand = "sh"\nargs = ["-c", ${JSON.stringify(`${ROOT_SH} mcp --assistant codex`)}]\nstartup_timeout_sec = 20\n`,
    ".codex/hooks.json": json({
      hooks: {
        SessionStart: [{ hooks: [hook("session-start", 20)] }],
        UserPromptSubmit: [{ hooks: [hook("prompt", 10)] }],
        PostToolUse: [{ matcher: "mcp__hub__.*", hooks: [hook("tool", 10)] }],
        Stop: [{ hooks: [hook("stop", 30)] }],
      },
    }),
  };
}

/** .cursor/: the MCP server and the hooks. Hooks run from the project root in a trusted workspace. */
export function cursorFiles(): Record<string, string> {
  const hook = (event: string) => ({ type: "command", command: `node hub/cli.js hook ${event} --assistant cursor` });
  return {
    ".cursor/mcp.json": json({ mcpServers: { hub: { type: "stdio", command: "node", args: ["${workspaceFolder}/hub/cli.js", "mcp", "--assistant", "cursor"] } } }),
    ".cursor/hooks.json": json({ version: 1, hooks: { sessionStart: [hook("session-start")], beforeSubmitPrompt: [hook("prompt")], afterMCPExecution: [hook("tool")], stop: [hook("stop")] } }),
  };
}
