// What the five setup screens collect, and the files it becomes. Nothing here talks to the host.

import { DEFAULT_FLOW_YAML, DEFAULT_SDD_ENGINE_YAML, DEFAULT_PLAIN_ENGINE_YAML, MCP_PRESETS, PLAIN_PROMPTS, parseConfig, parseRoles, type Issue } from "@sdlc-hub/core";

import type { Config } from "@sdlc-hub/core";

export interface SetupAnswers {
  host: "gitlab" | "github";
  /** gitlab.example.com, or a full address such as http://localhost:8929 */
  address: string;
  namespace: string;
  repoMode: "existing" | "new";
  repo: string;
  teams: { name: string; repo: string; kind: "backend" | "web" | "android" | "ios" | "desktop" | "other" }[];
  /** QA groups with a repository of their own: it gets the hub-report job, and no shared files. */
  qa?: { id: string; name: string; repo: string }[];
  /** Index of the team that publishes the API contract, or -1. */
  contract: number;
  project: string;
  tracker: { type: "none" | "jira" | "taskme"; url?: string; key?: string; /** Copy bugs, and tasks, to the tracker: /hub:copy. */ mirror?: boolean; mirrorTasks?: boolean };
  links: { confluence?: string; figma?: string };
  assistants: { claude: true; codex: boolean; cursor: boolean };
  engine: "sdd" | "plain" | "custom";
  headless: boolean;
  /** How strict hub-guard is; enforce with every check on when left out. */
  guard?: { mode: "enforce" | "advisory"; checks: { files: boolean; signoffs: boolean; pushers: boolean; members: boolean } };
  /** false where the host has no auto-merge (GitHub Free with private repositories); set by the install, not asked. */
  autoMerge?: boolean;
  /** The MCP servers the hub knows that the assistants get (figma, atlassian, taskme, gitlab, github, playwright); the ones that fit the answers when left out. */
  mcp?: string[];
}

/** The MCP servers the hub suggests for these answers: Figma with a Figma link, Jira and Confluence with either, TaskMe with TaskMe, the git host, a browser. */
export function suggestedMcp(a: Pick<SetupAnswers, "host" | "address" | "tracker" | "links">): string[] {
  const config = mcpConfigOf(a);
  return MCP_PRESETS.filter((p) => p.server(config) && p.suggested(config)).map((p) => p.id);
}

const mcpConfigOf = (a: Pick<SetupAnswers, "host" | "address" | "tracker" | "links">) => ({
  git: { provider: a.host, host: a.address.trim(), namespace: "", repo: "" },
  tracker: { type: a.tracker.type, ...(a.tracker.url ? { url: a.tracker.url } : {}) },
  links: { ...(a.links.confluence?.trim() ? { confluence: a.links.confluence.trim() } : {}), ...(a.links.figma?.trim() ? { figma: a.links.figma.trim() } : {}) },
});

/** The setup answers config.yaml stands for, to run install's steps again from the hub (hub connect-teams). */
export function answersOf(config: Config): SetupAnswers {
  const ns = config.git.namespace;
  return {
    host: config.git.provider,
    address: config.git.host,
    namespace: ns,
    repoMode: "existing",
    repo: config.git.repo,
    teams: config.teams.map((t) => ({ name: t.name, repo: t.repo.startsWith(`${ns}/`) ? t.repo.slice(ns.length + 1) : t.repo, kind: t.kind })),
    ...(config.qa?.some((g) => g.repo) ? { qa: config.qa.flatMap((g) => (g.repo ? [{ id: g.id, name: g.name, repo: g.repo.startsWith(`${ns}/`) ? g.repo.slice(ns.length + 1) : g.repo }] : [])) } : {}),
    contract: config.teams.findIndex((t) => t.api_contract),
    project: config.project.name,
    tracker: config.tracker.type === "jira" ? { type: "jira", url: config.tracker.url ?? "", key: config.tracker.project_key ?? "", mirror: !!config.tracker.mirror_bugs, mirrorTasks: !!config.tracker.mirror_tasks } : config.tracker.type === "taskme" ? { type: "taskme", mirror: !!config.tracker.mirror_bugs, mirrorTasks: !!config.tracker.mirror_tasks } : { type: "none" },
    links: { ...(config.links?.confluence ? { confluence: config.links.confluence } : {}), ...(config.links?.figma ? { figma: config.links.figma } : {}) },
    assistants: { claude: true, codex: config.assistants.includes("codex"), cursor: config.assistants.includes("cursor") },
    engine: config.engine === "sdd" || config.engine === "plain" ? config.engine : "custom",
    headless: config.headless.enabled,
    ...(config.git.auto_merge === false ? { autoMerge: false } : {}),
    mcp: Object.keys(config.mcp ?? {}).filter((id) => MCP_PRESETS.some((p) => p.id === id)),
  };
}

export const DEFAULT_GUARD: NonNullable<SetupAnswers["guard"]> = { mode: "enforce", checks: { files: true, signoffs: true, pushers: true, members: true } };

export const hostUrl = (address: string) => (/^https?:\/\//.test(address) ? address.replace(/\/+$/, "") : `https://${address.replace(/\/+$/, "")}`);

/** A team id made from its name, used in references such as backend:T2. */
export function teamId(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "team";
}

/** What blocks the screen from moving on, in plain words; empty when it may. */
export function problem(a: SetupAnswers, screen: number): string {
  if (screen === 1) {
    if (!a.namespace.trim()) return `Enter the ${a.host === "gitlab" ? "group" : "organization"}`;
    if (!a.repo.trim()) return "Name the specifications repository";
    if (!a.teams.length) return "Add at least one team repository";
    if (a.teams.some((t) => !t.name.trim() || !t.repo.trim())) return "Every team needs a name and a repository";
    const repos = a.teams.map((t) => t.repo.trim().toLowerCase());
    if (repos.includes(a.repo.trim().toLowerCase())) return "A team repository cannot be the specifications repository";
    if (new Set(repos).size < repos.length) return "Two rows use the same repository";
    const ids = a.teams.map((t) => teamId(t.name));
    if (new Set(ids).size < ids.length) return "Two teams have the same name";
  }
  if (screen === 2) {
    if (!a.project.trim()) return "Enter the project name";
    if (a.tracker.type === "jira" && (!a.tracker.url?.trim() || !a.tracker.key?.trim())) return "Jira needs an address and a project key";
  }
  return "";
}

const q = (s: string) => (/^[\w./:@-]+$/.test(s) ? s : JSON.stringify(s));

export function configYaml(a: SetupAnswers): string {
  const ns = a.namespace.trim();
  const L = [
    "schema_version: 1",
    "git:",
    `  provider: ${a.host}`,
    `  host: ${q(a.address.trim())}`,
    `  namespace: ${q(ns)}`,
    `  repo: ${q(a.repo.trim())}`,
    ...(a.autoMerge === false ? ["  auto_merge: false"] : []),
    "project:",
    `  name: ${q(a.project.trim())}`,
    "teams:",
  ];
  a.teams.forEach((t, i) => {
    L.push(`  - id: ${teamId(t.name)}`, `    name: ${q(t.name.trim())}`, `    repo: ${q(`${ns}/${t.repo.trim()}`)}`, `    kind: ${t.kind}`);
    if (a.contract === i) L.push("    api_contract: true");
  });
  L.push("tracker:", `  type: ${a.tracker.type}`);
  if (a.tracker.type === "jira") L.push(`  url: ${q(a.tracker.url!.trim())}`, `  project_key: ${q(a.tracker.key!.trim())}`);
  if (a.tracker.type !== "none") L.push(`  mirror_bugs: ${!!a.tracker.mirror}`, `  mirror_tasks: ${!!a.tracker.mirrorTasks}`);
  if (a.links.confluence?.trim() || a.links.figma?.trim()) {
    L.push("links:");
    if (a.links.confluence?.trim()) L.push(`  confluence: ${q(a.links.confluence.trim())}`);
    if (a.links.figma?.trim()) L.push(`  figma: ${q(a.links.figma.trim())}`);
  }
  const assts = ["claude", ...(a.assistants.codex ? ["codex"] : []), ...(a.assistants.cursor ? ["cursor"] : [])];
  L.push(`assistants: [${assts.join(", ")}]`, `engine: ${a.engine}`, "headless:", `  enabled: ${a.headless}`);
  // The MCP servers, one line each, as the hub knows them for this host; Settings changes them later.
  const servers = (a.mcp ?? suggestedMcp(a)).flatMap((id) => {
    const server = MCP_PRESETS.find((p) => p.id === id)?.server(mcpConfigOf(a));
    return server ? [`  ${id}: ${JSON.stringify(server)}`] : [];
  });
  if (servers.length) L.push("mcp:", ...servers);
  const g = a.guard ?? DEFAULT_GUARD;
  L.push("guard:", `  mode: ${g.mode}`, "  checks:", ...(["files", "signoffs", "pushers", "members"] as const).map((k) => `    ${k}: ${g.checks[k]}`));
  return L.join("\n") + "\n";
}

export function rolesYaml(admin: { user: string; name: string }): string {
  return `schema_version: 1\npeople:\n  - user: ${q(admin.user)}\n    name: ${q(admin.name)}\n    role: admin\n`;
}

const CUSTOM_ENGINE = `# Fill in one command per stage before the first feature. See the specification, "Engine adapter".
id: custom
source: your/engine
version: "0.0.0"
artifacts: docs/features/{slug}
invoke:
  claude: "/engine:{stage} {slug}"
  codex: "$engine-{stage} {slug}"
  cursor: "/engine-{stage} {slug}"
${DEFAULT_SDD_ENGINE_YAML.slice(DEFAULT_SDD_ENGINE_YAML.indexOf("steps:"))}`;

/** The files of .hub/ for these answers, checked with core's validators. */
export function hubFiles(a: SetupAnswers, admin: { user: string; name: string }): { files: Record<string, string>; issues: Issue[] } {
  const files: Record<string, string> = {
    ".hub/config.yaml": configYaml(a),
    ".hub/roles.yaml": rolesYaml(admin),
    ".hub/flow.yaml": DEFAULT_FLOW_YAML,
    [`.hub/engines/${a.engine}.yaml`]: a.engine === "sdd" ? DEFAULT_SDD_ENGINE_YAML : a.engine === "plain" ? DEFAULT_PLAIN_ENGINE_YAML : CUSTOM_ENGINE,
  };
  // The plain engine's stages are prompt files the hub's stage command runs.
  if (a.engine === "plain") for (const [stage, text] of Object.entries(PLAIN_PROMPTS)) files[`.hub/engines/plain/${stage}.md`] = text;
  const issues = [...parseConfig(files[".hub/config.yaml"]!, ".hub/config.yaml").issues, ...parseRoles(files[".hub/roles.yaml"]!, ".hub/roles.yaml").issues];
  return { files, issues };
}

// --- sections the hub adds to files it does not own

const START = "<!-- sdlc-hub:start -->";
const END = "<!-- sdlc-hub:end -->";

/** Adds or replaces the hub's block in a Markdown file, leaving the rest as it was. */
export function withBlock(existing: string | null, block: string): string {
  const body = `${START}\n${block.trim()}\n${END}\n`;
  if (!existing) return body;
  const s = existing.indexOf(START);
  const e = existing.indexOf(END);
  if (s >= 0 && e > s) return existing.slice(0, s) + body + existing.slice(e + END.length).replace(/^\n/, "");
  return existing.replace(/\n*$/, "\n\n") + body;
}

export const CLAUDE_BLOCK = `## SDLC Hub

This repository holds the specifications and the SDLC Hub. Run \`node hub/cli.js serve\` to open the site at http://127.0.0.1:4173. The flow, roles and engine are in \`.hub/\`. Feature documents live in \`docs/features/<slug>/\`.

Work on a feature through the hub commands: \`/hub:status\` shows where every feature is and \`/hub:next <slug>\` runs your next step through the engine after the hub checks the gate. Sign-offs, returns and bugs go through \`/hub:signoff\`, \`/hub:return\` and \`/hub:bug\`, which save them through merge requests in your name. Never edit \`.hub/\`, \`hub/\` or \`signoffs.yaml\` by hand.`;

/** The hub section of AGENTS.md, which Codex and Cursor read. */
export const AGENTS_BLOCK = `## SDLC Hub

This repository holds the specifications and the SDLC Hub. Run \`node hub/cli.js serve\` to open the site at http://127.0.0.1:4173. The flow, roles and engine are in \`.hub/\`. Feature documents live in \`docs/features/<slug>/\`.

Work on a feature through the hub commands, \`$hub-<name>\` in Codex and \`/hub-<name>\` in Cursor: \`hub-status\` shows where every feature is and \`hub-next <slug>\` runs your next step through the engine after the hub checks the gate. Sign-offs, returns and bugs go through \`hub-signoff\`, \`hub-return\` and \`hub-bug\`, which save them through merge requests in your name. Never edit \`.hub/\`, \`hub/\` or \`signoffs.yaml\` by hand.`;

/** Adds a line to .gitignore once. */
export function withIgnore(existing: string | null, line: string): string {
  const text = existing ?? "";
  if (text.split("\n").some((l) => l.trim() === line)) return text;
  return text.replace(/\n*$/, text ? "\n" : "") + line + "\n";
}
