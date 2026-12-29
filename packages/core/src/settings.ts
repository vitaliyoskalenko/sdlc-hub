// Settings: what the admin changes in .hub/config.yaml from the site. The file keeps its comments and order; the
// result must load, or the edit is refused. Repositories, teams and the engine are not edited here.

import { isMap, isSeq, parseDocument } from "yaml";
import type { Change } from "./access.ts";
import { parseConfig } from "./files.ts";
import { MESSENGERS, NOTIFY_SEND, SERVER_KINDS, TEAM_KINDS } from "./schema/project.ts";

export type GuardCheck = "files" | "signoffs" | "pushers" | "members";
const CHECKS: GuardCheck[] = ["files", "signoffs", "pushers", "members"];

export interface SettingsEdit {
  headless?: boolean;
  assistants?: { codex?: boolean; cursor?: boolean };
  links?: { confluence?: string; figma?: string };
  /** The whole tracker, as config.yaml has it: what the edit leaves out goes. */
  tracker?: { type: "none" | "jira" | "taskme"; url?: string; project_key?: string; mirror_bugs?: boolean; mirror_tasks?: boolean };
  guard?: { mode?: "enforce" | "advisory"; checks?: Partial<Record<GuardCheck, boolean>> };
  /** USD per million tokens by model id prefix, over the hub's table; null removes an override. */
  prices?: Record<string, { input: number; cache_write_5m: number; cache_write_1h: number; cache_read: number; output: number } | null>;
  /** A team repository added after install, in the same group or organization. */
  addTeam?: { name: string; repo: string; kind: string };
  /** A team's name, repository, kind, test command or API contract; its id stays, as features refer to it. */
  editTeam?: { id: string; name?: string; repo?: string; kind?: string; test?: string; api_contract?: boolean; released_by?: "ops" | "lead" };
  /** A team removed by its id. */
  removeTeam?: string;
  /** MCP servers by id: set one (the whole entry), or null to remove it. */
  mcp?: Record<string, McpEdit | null>;
  /** The whole list of QA groups. */
  qa?: { id: string; name: string; checks: string[]; repo?: string; test?: string; people?: string[] }[];
  /** The whole list of servers, and what frees a held one. */
  servers?: { id: string; url: string; kind: (typeof SERVER_KINDS)[number]; team?: string; hold?: boolean; tests?: string[] }[];
  hold_until?: "verify" | "qa-final";
  /** The messenger, or null to turn the messages off. Its address never comes through here. */
  notify?: { to: (typeof MESSENGERS)[number]; channel?: string; send?: (typeof NOTIFY_SEND)[number]; quiet?: { from: string; to: string; zone: string; weekends?: boolean }; remind_days?: number } | null;
}

export interface McpEdit {
  url?: string;
  command?: string;
  args?: string[];
  roles: string[];
  steps?: string[];
  purpose?: string;
}
const MCP_KEYS = ["url", "command", "args", "roles", "steps", "purpose"];

/** A team id from its name, as setup makes it: "Desktop App" is desktop-app. */
export const teamIdOf = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "team";

const PATH = ".hub/config.yaml";
const PRICE_KEYS = ["input", "cache_write_5m", "cache_write_1h", "cache_read", "output"] as const;
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const bools = (x: unknown, keys: readonly string[], what: string): string | undefined => {
  if (!isObj(x)) return `${what} must be a list of switches`;
  for (const [k, v] of Object.entries(x)) {
    if (!keys.includes(k)) return `${what} has no ${k}`;
    if (typeof v !== "boolean") return `${what}.${k} must be on or off`;
  }
  return undefined;
};

/** Checks an edit that came from the site; the error says what is wrong. */
export function settingsEdit(x: unknown): SettingsEdit | string {
  if (!isObj(x)) return "Send the settings to change";
  for (const k of Object.keys(x)) if (!["headless", "assistants", "links", "tracker", "guard", "addTeam", "editTeam", "removeTeam", "prices", "mcp", "notify", "servers", "hold_until", "qa"].includes(k)) return `${k} is not changed in Settings`;
  if (x["hold_until"] !== undefined && x["hold_until"] !== "verify" && x["hold_until"] !== "qa-final") return "A held server is freed by the check or the final check";
  if (x["qa"] !== undefined) {
    if (!Array.isArray(x["qa"])) return "qa must be a list of groups";
    for (const g of x["qa"] as unknown[]) {
      if (!isObj(g) || typeof g["id"] !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(g["id"]) || typeof g["name"] !== "string" || !g["name"].trim()) return "A QA group needs a name";
      if (!Array.isArray(g["checks"]) || !g["checks"].length || !g["checks"].every((t) => typeof t === "string")) return `Choose what ${g["name"]} checks`;
      if (g["repo"] !== undefined && (typeof g["repo"] !== "string" || !/^[A-Za-z0-9._-]+$/.test(g["repo"].trim()))) return "The repository is its name in the group, such as qa-api";
      if (g["test"] !== undefined && (typeof g["test"] !== "string" || !g["test"].trim() || /[\r\n]/.test(g["test"]) || g["test"].length > 300)) return `The test command of ${g["name"]} is one line`;
      if (g["people"] !== undefined && (!Array.isArray(g["people"]) || !g["people"].every((u) => typeof u === "string"))) return `The people of ${g["name"]} are a list of names`;
      for (const k of Object.keys(g)) if (!["id", "name", "checks", "repo", "people", "test"].includes(k)) return `A QA group has no ${k}`;
    }
  }
  if (x["servers"] !== undefined) {
    if (!Array.isArray(x["servers"])) return "servers must be a list";
    for (const s of x["servers"] as unknown[]) {
      if (!isObj(s) || typeof s["id"] !== "string" || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s["id"])) return "A server's name is lower-case words joined by hyphens, such as dev-1";
      if (typeof s["url"] !== "string" || !/^https?:\/\/[^\s@]+$/.test(s["url"])) return `The address of ${s["id"]} must start with https:// or http://, with no user or password in it`;
      if (!(SERVER_KINDS as readonly unknown[]).includes(s["kind"])) return `${s["id"]} is a dev, a staging or a production server`;
      for (const k of Object.keys(s)) if (!["id", "url", "kind", "team", "hold", "tests"].includes(k)) return `A server has no ${k}`;
      if (s["tests"] !== undefined && (!Array.isArray(s["tests"]) || !s["tests"].every((t) => typeof t === "string"))) return `The tests of ${s["id"]} are a list of QA groups`;
    }
  }
  if (x["notify"] !== undefined && x["notify"] !== null) {
    const n = x["notify"];
    if (!isObj(n) || !(MESSENGERS as readonly unknown[]).includes(n["to"])) return "Choose Slack, Discord or Rocket.Chat";
    for (const k of Object.keys(n)) if (!["to", "channel", "send", "quiet", "remind_days"].includes(k)) return `The messenger has no ${k}: its address stays in the host's CI variables`;
    if (n["send"] !== undefined && !(NOTIFY_SEND as readonly unknown[]).includes(n["send"])) return "Send what needs someone, everything or only releases";
    if (n["channel"] !== undefined && (typeof n["channel"] !== "string" || /:\/\//.test(n["channel"]))) return "Write the channel's name, never its webhook address";
  }
  if (x["mcp"] !== undefined) {
    if (!isObj(x["mcp"])) return "mcp must name servers";
    for (const [id, m] of Object.entries(x["mcp"])) {
      if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(id)) return `"${id}" is not a server name: lower-case words joined by hyphens`;
      if (m === null) continue;
      if (!isObj(m)) return `The server ${id} is not valid`;
      for (const k of Object.keys(m)) if (!MCP_KEYS.includes(k)) return `An MCP server has no ${k}: only its address or command, the roles and steps, and what it is for. Each person signs in from their assistant, so no header or token goes here`;
      if (!Array.isArray(m["roles"]) || !m["roles"].length || !m["roles"].every((r) => typeof r === "string")) return `Name the roles that use ${id}`;
      if (m["steps"] !== undefined && (!Array.isArray(m["steps"]) || !m["steps"].every((r) => typeof r === "string"))) return `The steps of ${id} are a list of step ids`;
      if (m["args"] !== undefined && (!Array.isArray(m["args"]) || !m["args"].every((r) => typeof r === "string"))) return `The args of ${id} are a list of words`;
      if ((typeof m["url"] === "string") === (typeof m["command"] === "string")) return `Give ${id} either an address or a command`;
      if (typeof m["url"] === "string" && !/^https?:\/\/\S+$/.test(m["url"])) return `The address of ${id} must start with https:// (or http:// on a host without https)`;
      if (m["purpose"] !== undefined && typeof m["purpose"] !== "string") return `What ${id} is for is a few words`;
    }
  }
  if (x["removeTeam"] !== undefined && typeof x["removeTeam"] !== "string") return "Name the team to remove by its id";
  if (x["editTeam"] !== undefined) {
    const t = x["editTeam"];
    if (!isObj(t) || typeof t["id"] !== "string") return "Name the team to change by its id";
    for (const [k, v] of Object.entries(t)) {
      if (!["id", "name", "repo", "kind", "test", "api_contract", "released_by"].includes(k)) return `A team has no ${k}`;
      if (k === "released_by" && v !== "ops" && v !== "lead") return "A team is released by Ops or by its lead";
      if (k === "api_contract" ? typeof v !== "boolean" : typeof v !== "string") return `The team's ${k} is not valid`;
    }
    if (typeof t["kind"] === "string" && !(TEAM_KINDS as readonly string[]).includes(t["kind"])) return `A team's kind is one of ${TEAM_KINDS.join(", ")}`;
    if (typeof t["repo"] === "string" && !/^[A-Za-z0-9._-]+$/.test(t["repo"].trim())) return "The repository is its name in the group, such as web-admin";
    if (typeof t["name"] === "string" && !t["name"].trim()) return "A team needs a name";
  }
  if (x["prices"] !== undefined) {
    if (!isObj(x["prices"])) return "prices must name models";
    for (const [model, p] of Object.entries(x["prices"])) {
      if (!/^[a-z0-9][a-z0-9.-]*$/.test(model)) return `"${model}" is not a model id, such as claude-opus-5-5`;
      if (p === null) continue;
      if (!isObj(p) || !PRICE_KEYS.every((k) => typeof p[k] === "number" && Number.isFinite(p[k]) && (p[k] as number) >= 0) || Object.keys(p).length !== PRICE_KEYS.length)
        return `A price of ${model} needs ${PRICE_KEYS.join(", ")}, each 0 or more, in USD per million tokens`;
    }
  }
  if (x["addTeam"] !== undefined) {
    const t = x["addTeam"];
    if (!isObj(t) || typeof t["name"] !== "string" || !t["name"].trim() || typeof t["repo"] !== "string" || !/^[A-Za-z0-9._-]+$/.test(t["repo"].trim())) return "A new team needs a name and a repository name in the group";
    if (typeof t["kind"] !== "string" || !(TEAM_KINDS as readonly string[]).includes(t["kind"])) return `A team's kind is one of ${TEAM_KINDS.join(", ")}`;
  }
  if (x["headless"] !== undefined && typeof x["headless"] !== "boolean") return "headless must be on or off";
  if (x["assistants"] !== undefined) {
    const e = bools(x["assistants"], ["codex", "cursor"], "assistants");
    if (e) return e;
  }
  if (x["links"] !== undefined) {
    if (!isObj(x["links"])) return "links must name confluence or figma";
    for (const [k, v] of Object.entries(x["links"])) {
      if (!["confluence", "figma"].includes(k)) return `links has no ${k}`;
      if (typeof v !== "string" || (v.trim() && !/^https:\/\/\S+$/.test(v.trim()))) return `The ${k} link must start with https://, or be empty`;
    }
  }
  if (x["tracker"] !== undefined) {
    const t = x["tracker"];
    if (!isObj(t) || !["none", "jira", "taskme"].includes(t["type"] as string)) return "The tracker is none, Jira or TaskMe";
    const allowed = { none: [], jira: ["url", "project_key", "mirror_bugs", "mirror_tasks"], taskme: ["mirror_bugs", "mirror_tasks"] }[t["type"] as "none"] as string[];
    for (const [k, v] of Object.entries(t)) {
      if (k === "type") continue;
      if (!allowed.includes(k)) return `The tracker ${t["type"]} has no ${k}`;
      if (k.startsWith("mirror") ? typeof v !== "boolean" : typeof v !== "string") return `The tracker's ${k} must be ${k.startsWith("mirror") ? "on or off" : "text"}`;
    }
    if (typeof t["url"] === "string" && t["url"].trim() && !/^https:\/\/\S+$/.test(t["url"].trim())) return "The Jira address must start with https://";
  }
  if (x["guard"] !== undefined) {
    const g = x["guard"];
    if (!isObj(g)) return "guard must have a mode or checks";
    for (const k of Object.keys(g)) if (!["mode", "checks"].includes(k)) return `guard has no ${k}`;
    if (g["mode"] !== undefined && g["mode"] !== "enforce" && g["mode"] !== "advisory") return "guard mode is enforce or advisory";
    if (g["checks"] !== undefined) {
      const e = bools(g["checks"], CHECKS, "guard checks");
      if (e) return e;
    }
  }
  return x as SettingsEdit;
}

/** The new config.yaml for an edit, or why it cannot be made. */
export function settingsChange(base: string, edit: SettingsEdit): Change | string {
  const before = parseConfig(base, PATH).value;
  if (!before) return "config.yaml on main does not load; fix it by hand first";
  const doc = parseDocument(base);
  if (edit.headless !== undefined) doc.setIn(["headless", "enabled"], edit.headless);
  if (edit.assistants) {
    const on = new Set(before.assistants);
    for (const [k, v] of Object.entries(edit.assistants)) v ? on.add(k as "codex" | "cursor") : on.delete(k as "codex" | "cursor");
    const list = (["claude", "codex", "cursor"] as const).filter((a) => on.has(a));
    const node = doc.createNode(list);
    node.flow = true;
    doc.set("assistants", node);
  }
  for (const [k, v] of Object.entries(edit.links ?? {})) {
    if (v?.trim()) doc.setIn(["links", k], v.trim());
    else if (doc.hasIn(["links", k])) doc.deleteIn(["links", k]);
  }
  if (doc.hasIn(["links"]) && !Object.keys((doc.toJS() as { links?: object }).links ?? {}).length) doc.delete("links");
  if (edit.tracker) {
    const { type, url, project_key, mirror_bugs, mirror_tasks } = edit.tracker;
    const node = doc.createNode({ type, ...(url?.trim() ? { url: url.trim() } : {}), ...(project_key?.trim() ? { project_key: project_key.trim() } : {}), ...(mirror_bugs ? { mirror_bugs } : {}), ...(mirror_tasks ? { mirror_tasks } : {}) });
    const old = doc.get("tracker");
    if (isMap(node) && isMap(old)) node.flow = old.flow ?? false;
    doc.set("tracker", node);
  }
  if (edit.qa) {
    if (edit.qa.length) {
      const node = doc.createNode(edit.qa.map((g) => ({ id: g.id, name: g.name.trim(), checks: g.checks, ...(g.repo?.trim() ? { repo: `${before.git.namespace}/${g.repo.trim()}` } : {}), ...(g.repo?.trim() && g.test?.trim() ? { test: g.test.trim() } : {}), ...(g.people?.length ? { people: g.people } : {}) })));
      if (isSeq(node)) for (const item of node.items) if (isMap(item)) item.flow = true;
      doc.set("qa", node);
    } else doc.delete("qa");
  }
  if (edit.servers) {
    if (edit.servers.length) {
      const node = doc.createNode(edit.servers.map((s) => ({ id: s.id, url: s.url, kind: s.kind, ...(s.team ? { team: s.team } : {}), ...(s.hold ? { hold: true } : {}), ...(s.tests?.length ? { tests: s.tests } : {}) })));
      if (isSeq(node)) for (const item of node.items) if (isMap(item)) item.flow = true;
      doc.set("servers", node);
    } else doc.delete("servers");
  }
  if (edit.hold_until) edit.hold_until === "verify" ? doc.delete("hold_until") : doc.set("hold_until", edit.hold_until);
  if (edit.notify) {
    const node = doc.createNode({ to: edit.notify.to, ...(edit.notify.channel?.trim() ? { channel: edit.notify.channel.trim() } : {}), ...(edit.notify.send && edit.notify.send !== "needs" ? { send: edit.notify.send } : {}), ...(edit.notify.quiet ? { quiet: edit.notify.quiet } : {}), ...(edit.notify.remind_days ? { remind_days: edit.notify.remind_days } : {}) });
    if (isMap(node)) node.flow = true;
    doc.set("notify", node);
  } else if (edit.notify === null) doc.delete("notify");
  if (edit.guard?.mode) doc.setIn(["guard", "mode"], edit.guard.mode);
  for (const [k, v] of Object.entries(edit.guard?.checks ?? {})) doc.setIn(["guard", "checks", k], v);
  // No folding: a long flow map such as git: { ... } stays on its line.
  for (const [model, p] of Object.entries(edit.prices ?? {})) {
    if (p) {
      const node = doc.createNode(p);
      if (isMap(node)) node.flow = true;
      doc.setIn(["prices", model], node);
    } else if (doc.hasIn(["prices", model])) doc.deleteIn(["prices", model]);
  }
  for (const [id, m] of Object.entries(edit.mcp ?? {})) {
    if (m) {
      const entry = Object.fromEntries(MCP_KEYS.filter((k) => (m as unknown as Record<string, unknown>)[k] !== undefined).map((k) => [k, (m as unknown as Record<string, unknown>)[k]]));
      const node = doc.createNode(entry);
      // One line per server, its lists in brackets.
      if (isMap(node)) node.flow = true;
      doc.setIn(["mcp", id], node);
    } else if (doc.hasIn(["mcp", id])) doc.deleteIn(["mcp", id]);
  }
  const mcp = doc.get("mcp");
  if (isMap(mcp) && !mcp.items.length) doc.delete("mcp");
  const prices = doc.get("prices");
  if (isMap(prices) && !prices.items.length) doc.delete("prices");
  if (edit.editTeam || edit.removeTeam) {
    const teams = doc.get("teams");
    const id = edit.editTeam?.id ?? edit.removeTeam!;
    const at = isSeq(teams) ? teams.items.findIndex((x) => isMap(x) && x.get("id") === id) : -1;
    if (!isSeq(teams) || at < 0) return `There is no team ${id}`;
    if (edit.removeTeam) {
      if (teams.items.length === 1) return "A project needs at least one team";
      teams.items.splice(at, 1);
      // A QA group no longer checks it; a group that checked only this team goes too.
      const qa = doc.get("qa");
      if (isSeq(qa)) {
        for (const g of qa.items) if (isMap(g)) { const c = g.get("checks"); if (isSeq(c)) c.items = c.items.filter((x) => String((x as { value?: unknown }).value ?? x) !== id); }
        qa.items = qa.items.filter((g) => { const c = isMap(g) ? g.get("checks") : undefined; return !isSeq(c) || c.items.length > 0; });
        if (!qa.items.length) doc.delete("qa");
      }
      // Its servers stay on the list, for every team.
      const servers = doc.get("servers");
      if (isSeq(servers)) for (const s of servers.items) if (isMap(s) && s.get("team") === id) s.delete("team");
    } else {
      const e = edit.editTeam!;
      const item = teams.items[at] as import("yaml").YAMLMap;
      if (e.name !== undefined) item.set("name", e.name.trim());
      if (e.repo !== undefined) item.set("repo", `${before.git.namespace}/${e.repo.trim()}`);
      if (e.kind !== undefined) item.set("kind", e.kind);
      if (e.test !== undefined) e.test.trim() ? item.set("test", e.test.trim()) : item.delete("test");
      if (e.released_by !== undefined) item.set("released_by", e.released_by);
      if (e.api_contract !== undefined) {
        // One team publishes the API contract.
        if (e.api_contract) for (const other of teams.items) if (isMap(other)) other.delete("api_contract");
        e.api_contract ? item.set("api_contract", true) : item.delete("api_contract");
      }
    }
  }
  if (edit.addTeam) {
    const team = doc.createNode({ id: teamIdOf(edit.addTeam.name), name: edit.addTeam.name.trim(), repo: `${before.git.namespace}/${edit.addTeam.repo.trim()}`, kind: edit.addTeam.kind });
    const teams = doc.get("teams");
    // In the style of the teams before it: one line each, when they are written so.
    if (isSeq(teams)) {
      if (isMap(teams.items[0]) && teams.items[0].flow && isMap(team)) team.flow = true;
      teams.add(team);
    }
  }
  // A QA group that went, or gave up its own repository, runs no tests after a deploy.
  if (edit.qa || edit.removeTeam) {
    const qa = doc.get("qa"), servers = doc.get("servers");
    const left = new Set(isSeq(qa) ? qa.items.filter(isMap).filter((g) => g.has("repo")).map((g) => String(g.get("id"))) : []);
    if (isSeq(servers))
      for (const s of servers.items) {
        const tests = isMap(s) ? s.get("tests") : undefined;
        if (!isMap(s) || !isSeq(tests)) continue;
        tests.items = tests.items.filter((x) => left.has(String((x as { value?: unknown }).value ?? x)));
        if (!tests.items.length) s.delete("tests");
      }
  }
  const next = doc.toString({ lineWidth: 0 });
  const after = parseConfig(next, PATH);
  if (!after.value) return after.issues.map((i) => i.message).join("; ");
  if (JSON.stringify(after.value) === JSON.stringify(before)) return "Nothing to change";
  return { path: PATH, base, next };
}
