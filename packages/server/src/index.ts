// The local server: bound to 127.0.0.1, it checks Host and Origin on every request, gives the page an HttpOnly
// session cookie, and serves a REST API, server-sent events and the web app. It changes nothing itself: a POST goes
// to the setup handler or, for saves, to the action handler, which pushes a branch whose merge request merges itself.
// See the specification, "Architecture" and "Security".

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { costOf, decryptWith, DEFAULT_PRICES, PRICES_AS_OF, usageRecordSchema, type TotalRow, type Tokens } from "@sdlc-hub/usage";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";
import { activityOf, readCases, featureReleases, itemOf, notesFrom, releasable, releasedBy, releasersOf, teamReleases, watchEndOf, holdOf, holdUntil, readBuilds, type Config, loadLimits, MESSENGER, NOTIFY_STATE, parseNotifyState, adoptReportPath, contentHash, designOf, type FeatureDesign, type Signoff, editScope, adoptRoles, adoptState, MCP_PRESETS, readAdoptions, awaitsSignoff, CONTRACT_LEAD_RULES, guardSettings, parseSignoffs, platformsOf, releaseView, verificationMatrix, parsePersonState, personStatePath, scriptName, setupScript, type FileSource, DEFAULT_ROLE_RULES, detectFeature, LEAD_RULES, listDocuments, listFeatures, parseFeature, type FeatureState, type Issue, type Project, type ProjectView } from "@sdlc-hub/core";

export interface OpenedProject {
  root: string;
  view: ProjectView;
  project?: Project;
  issues: Issue[];
}

/** What an action may look at: the project and the detected state of a feature, and a way to tell the pages. */
export interface ActionContext {
  project: Project;
  /** product-specs as this machine has it. */
  specs: FileSource;
  state: (slug: string) => FeatureState | undefined;
  emit: (event: string, data?: unknown) => void;
}

/** Saves from the site: POST /api/actions/<name> and GET /api/saves. */
export interface ActionHandler {
  handle(method: "GET" | "POST", path: string, user: string, body: unknown, ctx: ActionContext): Promise<{ status: number; body: unknown }>;
}

/** One console session: the person's assistant started from the site with a command. */
export interface ConsoleSession {
  id: string;
  assistant: string;
  command: string;
  startedAt: string;
  /** running: output comes; waiting: quiet, it waits for the person; exited; external: in the system's own terminal. */
  status: "running" | "waiting" | "exited" | "external";
  exitCode?: number | null;
  /** It waits for the person or ended, and nobody looked since. */
  attention: boolean;
  /** It continues the assistant's last conversation instead of starting on the command. */
  resumed?: boolean;
  /** The feature the command is about, for the way back to it when the session ends. */
  slug?: string;
  /** A stage run in a team's clone: which repository, in words. */
  where?: string;
  /** The assistant's own id of the conversation, from its hooks, so continuing picks this one. */
  conversation?: string;
}

/** The console: the site starts the person's assistant interactively and shows it (see packages/cli/src/console.ts). */
export interface ConsoleHandler {
  mode(): { kind: "pty" } | { kind: "external"; where: string };
  list(): ConsoleSession[];
  onChange(f: (all: ConsoleSession[]) => void): () => void;
  /**
   * With resume, the assistant continues a conversation instead of starting on the command: the one of the session
   * resumeOf names, when its hooks said which, or else its last one in that folder.
   */
  start(assistant: string, command: string, opts: { size?: { cols: number; rows: number }; resume?: boolean; resumeOf?: string; serverUrl: string }): { session: ConsoleSession } | { error: string };
  /** The assistant's own hooks say it works or waits, with the session's secret; true when it was that session's. */
  signal(id: string, token: string, state: string, conversation?: string): boolean;
  /** The team repositories with a clone beside product-specs, where the console can run their stages. */
  clones?(): Record<string, boolean>;
  input(id: string, text: string): boolean;
  resize(id: string, cols: number, rows: number): boolean;
  seen(id: string): boolean;
  close(id: string): boolean;
  /** The output so far, then each new chunk; undefined when there is no such session. */
  subscribe(id: string, f: (chunk: string) => void): (() => void) | undefined;
  stopAll(): void;
}

/**
 * Whether the person's assistant is ready for the hub: its CLI and sign-in, the hub's plugin, the engine and the MCP
 * servers of their roles (see packages/cli/src/readiness.ts). fix runs the hub's own fix of one check.
 */
export interface ReadinessHandler {
  get(user: string, assistant: string | undefined, fresh: boolean): Promise<unknown>;
  fix(user: string, id: string, assistant: string | undefined): Promise<{ ok: boolean; text: string }>;
}

/** The first-install site's API. */
export interface SetupHandler {
  handle(method: string, path: string, body: unknown, emit: (event: string, data: unknown) => void): Promise<{ status: number; body: unknown }>;
}

export interface ServerOptions {
  /** Opens the project; called again after every change. Not used in setup mode. */
  open: () => OpenedProject;
  /** Setup mode: serve the setup site at /setup and its API. */
  setup?: SetupHandler;
  /** This machine's private usage key, for the per-person costs the admin and the PM may see. */
  usageKey?: () => string | undefined;
  /** Saves from the site. Without it the site is read only. */
  actions?: ActionHandler;
  /** The console. Without it the site only offers commands to copy. */
  console?: ConsoleHandler;
  /** The person's assistant and its tools. Without it Your guide lists them without their state. */
  readiness?: ReadinessHandler;
  /** The roles.yaml user this site is for. */
  user: string;
  /** Demo mode: the page may view as any person with ?as=<user>. */
  demo?: boolean;
  /** The built web app, as a folder. */
  webRoot?: string;
  /** The built web app, as path → base64, when it is bundled into the CLI. */
  assets?: Record<string, string> | null;
  /** 0 picks a free port. */
  port?: number;
}

export interface RunningServer {
  port: number;
  address: string;
  /** Re-reads the files and tells every open page. */
  notify(): void;
  close(): Promise<void>;
}

const HOST = "127.0.0.1";
/**
 * The session cookie's name carries the port: a browser keeps cookies by host, not by port, so two sites on
 * 127.0.0.1 (a person's site and the demo, or the cycle's people) would otherwise overwrite each other's session.
 */
const cookieName = (port: number) => `hub_session_${port}`;
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};
const SECURITY = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

/** The feature a server is held by now, with its title. */
function heldNow(opened: OpenedProject, config: Config, id: string) {
  const h = holdOf(opened.view.specs, config, id);
  if (!h) return null;
  const { schema_version: _v, next, ...rest } = h;
  const title = (slug: string) => parseFeature(opened.view.specs.read(`docs/features/${slug}/hub/feature.yaml`) ?? "", "feature.yaml").value?.title ?? slug;
  return { ...rest, title: title(h.feature), next: (next ?? []).map((x) => ({ ...x, title: title(x.feature) })) };
}

/** The messenger as config.yaml has it, the variable its address belongs in, and the last messages from hub-state. */
function notifyOf(opened: OpenedProject, config: Config) {
  const text = opened.view.hubState?.read(NOTIFY_STATE);
  const st = text ? parseNotifyState(text).value : undefined;
  return { ...(config.notify ?? { to: null }), send: config.notify?.send ?? "needs", options: Object.entries(MESSENGER).map(([id, m]) => ({ id, ...m })), reached: !!config.notify && st?.to === config.notify.to, last: config.notify ? (st?.last ?? []) : [] };
}

export function startServer(opts: ServerOptions): Promise<RunningServer> {
  const token = randomBytes(32).toString("hex");
  const clients = new Set<ServerResponse>();
  let port = 0;
  let cache: { opened: OpenedProject; states: Map<string, FeatureState> } | undefined;

  const data = () => {
    if (!cache) cache = { opened: opts.open(), states: new Map() };
    return cache;
  };
  const state = (slug: string): FeatureState | undefined => {
    const d = data();
    if (!d.opened.project) return undefined;
    if (!d.states.has(slug)) d.states.set(slug, detectFeature(d.opened.project, d.opened.view, slug));
    return d.states.get(slug);
  };

  const server: Server = createServer((req, res) => {
    try {
      handle(req, res);
    } catch (e) {
      send(res, 500, { error: "The server failed to answer", detail: String(e) });
    }
  });

  function handle(req: IncomingMessage, res: ServerResponse) {
    // Another site in the browser must not reach this server: check Host (DNS rebinding) and Origin.
    const own = [`${HOST}:${port}`, `localhost:${port}`];
    if (!own.includes(req.headers.host ?? "")) return send(res, 403, { error: "Wrong host" });
    const origin = req.headers.origin;
    if (origin !== undefined && !own.map((h) => `http://${h}`).includes(origin)) return send(res, 403, { error: "Wrong origin" });
    const url = new URL(req.url ?? "/", `http://${HOST}:${port}`);
    if (opts.setup && url.pathname.startsWith("/api/setup/") && req.method === "POST") {
      if (!hasSession(req)) return send(res, 401, { error: "Open the setup page first: the session cookie is missing" });
      // A form on another site cannot send JSON without a preflight; together with the Origin check this stops CSRF.
      if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) return send(res, 415, { error: "Send JSON" });
      return readJson(req, res, (body) => setupCall("POST", url.pathname.slice("/api/setup".length), body, res));
    }
    // The assistant's hooks in a console session: no browser, so no cookie; the session's secret instead.
    const sig = /^\/api\/console\/([0-9a-f]{12})\/signal$/.exec(url.pathname);
    if (opts.console && !opts.setup && sig && req.method === "POST") {
      const secret = String(req.headers["x-hub-console-token"] ?? "");
      return readJson(req, res, (body) => {
        const state = (body as Record<string, unknown> | null)?.["state"];
        const conv = (body as Record<string, unknown> | null)?.["conversation"];
        const ok = typeof state === "string" && opts.console!.signal(sig[1]!, secret, state, typeof conv === "string" && /^[\w.:-]{1,128}$/.test(conv) ? conv : undefined);
        send(res, ok ? 200 : 403, ok ? { ok } : { error: "Not this session's secret" });
      });
    }
    if (opts.console && !opts.setup && url.pathname.startsWith("/api/console/") && req.method === "POST") {
      if (!hasSession(req)) return send(res, 401, { error: "Open the site first: the session cookie is missing" });
      if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) return send(res, 415, { error: "Send JSON" });
      return readJson(req, res, (body) => consoleCall(url.pathname.slice("/api/console/".length).split("/"), body as Record<string, unknown>, res));
    }
    if (opts.readiness && !opts.setup && url.pathname === "/api/readiness/fix" && req.method === "POST") {
      if (!hasSession(req)) return send(res, 401, { error: "Open the site first: the session cookie is missing" });
      if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) return send(res, 415, { error: "Send JSON" });
      return readJson(req, res, (body) => {
        const b = (body ?? {}) as Record<string, unknown>;
        if (typeof b["id"] !== "string") return send(res, 400, { error: "Name the check to fix" });
        opts.readiness!.fix(actor(url), b["id"], typeof b["assistant"] === "string" ? b["assistant"] : undefined).then(
          (r) => send(res, r.ok ? 200 : 409, r),
          (e) => send(res, 500, { error: String(e instanceof Error ? e.message : e) }),
        );
      });
    }
    if (opts.actions && !opts.setup && url.pathname.startsWith("/api/actions/") && req.method === "POST") {
      if (!hasSession(req)) return send(res, 401, { error: "Open the site first: the session cookie is missing" });
      if (!/^application\/json\b/.test(req.headers["content-type"] ?? "")) return send(res, 415, { error: "Send JSON" });
      return readJson(req, res, (body) => action("POST", url.pathname.slice("/api/actions".length), body, url, res));
    }
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: "This site saves through actions only" }, { allow: "GET, HEAD" });

    if (url.pathname.startsWith("/api/")) {
      if (!hasSession(req)) return send(res, 401, { error: "Open the site first: the session cookie is missing" });
      if (opts.setup && url.pathname === "/api/setup/events") return events(res, setupClients);
      if (opts.setup && url.pathname.startsWith("/api/setup/")) return setupCall("GET", url.pathname.slice("/api/setup".length), null, res);
      if (opts.setup) return send(res, 404, { error: "Setup mode serves the setup API only" });
      return api(url, res);
    }
    return page(url, res);
  }

  function hasSession(req: IncomingMessage): boolean {
    const m = new RegExp(`(?:^|;\\s*)${cookieName(port)}=([0-9a-f]{64})`).exec(req.headers.cookie ?? "");
    return !!m && timingSafeEqual(Buffer.from(m[1]!), Buffer.from(token));
  }

  function page(url: URL, res: ServerResponse) {
    const cookie = `${cookieName(port)}=${token}; HttpOnly; SameSite=Strict; Path=/`;
    if (!opts.webRoot && opts.assets) {
      let path: string;
      try {
        path = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      } catch {
        return send(res, 404, { error: "Not found" });
      }
      const known = Object.hasOwn(opts.assets, path) ? path : undefined;
      if (!known && extname(path)) return send(res, 404, { error: "Not found" });
      const name = known ?? (opts.setup ? "setup.html" : "index.html");
      const type = TYPES[extname(name)] ?? "application/octet-stream";
      const headers: Record<string, string> = { "content-type": type, ...SECURITY };
      if (type.startsWith("text/html")) Object.assign(headers, { "set-cookie": cookie, "cache-control": "no-store" });
      res.writeHead(200, headers);
      return res.end(Buffer.from(opts.assets[name] ?? "", "base64"));
    }
    if (!opts.webRoot) {
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "set-cookie": cookie, ...SECURITY });
      return res.end("SDLC Hub: the web app is not built. Run npm run build -w @sdlc-hub/web.");
    }
    const root = resolve(opts.webRoot);
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return send(res, 404, { error: "Not found" });
    }
    const file = resolve(root, "." + path);
    if (file !== root && !file.startsWith(root + sep)) return send(res, 404, { error: "Not found" });
    const isFile = existsSync(file) && statSync(file).isFile();
    if (!isFile && extname(path)) return send(res, 404, { error: "Not found" });
    const target = isFile ? file : resolve(root, opts.setup ? "setup.html" : "index.html"); // the app's own routes
    const type = TYPES[extname(target)] ?? "application/octet-stream";
    const headers: Record<string, string> = { "content-type": type, ...SECURITY };
    if (type.startsWith("text/html")) Object.assign(headers, { "set-cookie": cookie, "cache-control": "no-store" });
    res.writeHead(200, headers);
    res.end(readFileSync(target));
  }

  function api(url: URL, res: ServerResponse) {
    const parts = url.pathname.split("/").filter(Boolean).slice(1); // after "api"
    const { opened } = data();
    const project = opened.project;

    if (parts[0] === "events" && parts.length === 1) return events(res);

    if (parts[0] === "console") {
      if (!opts.console) return send(res, 200, { mode: null, sessions: [] });
      if (parts.length === 1) return send(res, 200, { mode: opts.console.mode(), sessions: opts.console.list(), clones: opts.console.clones?.() ?? {} });
      if (parts.length === 3 && parts[2] === "stream") return consoleStream(parts[1]!, res);
      return send(res, 404, { error: "No such console call" });
    }

    if (parts[0] === "readiness" && parts.length === 1) {
      if (!opts.readiness) return send(res, 200, { readiness: null });
      opts.readiness.get(actor(url), url.searchParams.get("assistant") ?? undefined, url.searchParams.get("fresh") === "1").then(
        (r) => send(res, 200, { readiness: r }),
        (e) => send(res, 500, { error: String(e instanceof Error ? e.message : e) }),
      );
      return;
    }

    if (parts[0] === "session" && parts.length === 1) {
      const asked = opts.demo ? url.searchParams.get("as") : null;
      const user = asked ?? opts.user;
      const p = project?.roles.people.find((x) => x.user === user);
      const people = project?.roles.people.map(({ user: u, name, roles, team, lead }) => ({ user: u, name, roles, team: team ?? null, lead: !!lead })) ?? [];
      return send(res, 200, {
        me: p ? { user: p.user, name: p.name, roles: p.roles, team: p.team ?? null, lead: !!p.lead, assistant: p.assistant ?? "claude" } : null,
        demo: !!opts.demo,
        people: opts.demo ? people : [],
        ...(p ? {} : { problem: `${user} is not in roles.yaml. Ask the admin to add you on the Team page.` }),
      });
    }

    if (!project) return send(res, 503, { error: "The project in .hub/ does not load", issues: opened.issues });

    if (parts[0] === "project" && parts.length === 1) {
      const { config, flow, engine, roles } = project;
      return send(res, 200, {
        project: { name: config.project.name, provider: config.git.provider, host: config.git.host, namespace: config.git.namespace, repo: config.git.repo },
        flow: { lanes: flow.lanes, watchDays: flow.release.watch_days, steps: flow.steps.map((s) => ({ id: s.id, role: s.role, kind: s.kind, llm: s.llm !== false, gate: s.gate ?? null, stages: engine.steps[s.id]?.stages ?? [], in: engine.steps[s.id]?.in ?? null })) },
        teams: config.teams.map((t) => ({ ...t, released_by: releasedBy(t) })),
        people: roles.people.map(({ user, name, roles: r, team, lead, assistant }) => ({ user, name, roles: r, team: team ?? null, lead: !!lead, assistant: assistant ?? "claude" })),
        engine: { id: engine.id, source: engine.source, version: engine.version, invoke: engine.invoke, requires: engine.requires ?? {} },
        // The MCP servers of the project, and the ones the hub knows for Settings.
        mcp: config.mcp ?? {},
        mcpPresets: MCP_PRESETS.flatMap((x) => {
          const server = x.server(config);
          return server ? [{ id: x.id, name: x.name, use: x.use, server, suggested: x.suggested(config) }] : [];
        }),
        tracker: config.tracker,
        // The messenger, and how the last messages went; the address itself is only in the host's CI.
        notify: notifyOf(opened, config),
        // The groups of QA.
        qaGroups: config.qa ?? [],
        // The servers, each with the feature that holds it now.
        servers: (config.servers ?? []).map((x) => ({ ...x, held: heldNow(opened, config, x.id) })),
        holdUntil: holdUntil(config),
        // Restrictions for the assistants: the project's, and what each team added.
        limits: (({ project: p, teams }) => ({ project: p, teams }))(loadLimits(opened.view.specs, config.teams.map((t) => t.id))),
        headless: config.headless.enabled,
        // What Settings shows and the admin changes.
        settings: { assistants: config.assistants, links: config.links ?? {}, guard: guardSettings(config), autoMerge: config.git.auto_merge !== false, engine: config.engine, prices: { asOf: PRICES_AS_OF, defaults: DEFAULT_PRICES, overrides: config.prices ?? {} } },
        // What each role may write, for Your guide: the same rules the guard applies.
        rules: { roles: { ...DEFAULT_ROLE_RULES, ...Object.fromEntries(Object.entries(roles.roles ?? {}).map(([r, v]) => [r, v.write])) }, lead: LEAD_RULES, contractLead: CONTRACT_LEAD_RULES },
        issues: opened.issues,
      });
    }

    if (parts[0] === "adopt" && parts.length === 1) {
      // What /hub:adopt read from each source, each item with where it stands on main and whose it is.
      const specs = opened.view.specs;
      return send(res, 200, {
        sources: readAdoptions(specs).map((r) => ({
          source: r.source,
          ...(r.error ? { error: r.error } : {}),
          ...(r.adoption ? { readAt: r.adoption.read_at, items: r.adoption.items.map((i) => ({ ...i, state: adoptState(specs, i), roles: adoptRoles(r.source, i) })) } : {}),
          report: specs.read(adoptReportPath(r.source)) ?? null,
        })),
      });
    }

    if (parts[0] === "checklist" && parts.length === 1) {
      if (!opts.actions) return send(res, 200, { error: "This site does not read the host" });
      return action("GET", "/checklist", null, url, res);
    }

    if (parts[0] === "members" && parts.length === 1) {
      if (!opts.actions) return send(res, 200, { error: "This site does not check membership" });
      return action("GET", "/members", null, url, res);
    }

    if (parts[0] === "contract-drift" && parts.length === 1) {
      if (!opts.actions) return send(res, 200, { files: [], ahead: 0 });
      return action("GET", "/contract-drift", { slug: url.searchParams.get("slug") }, url, res);
    }

    if (parts[0] === "fix" && parts.length === 1) {
      if (!opts.actions) return send(res, 200, { repo: "", files: [], commits: [], why: "This checkout has no remote to send to." });
      return action("GET", "/fix", { slug: url.searchParams.get("slug") }, url, res);
    }

    if (parts[0] === "saves" && parts.length === 1) {
      if (!opts.actions) return send(res, 200, { saves: [], enabled: false });
      return action("GET", "/saves", null, url, res);
    }

    if (parts[0] === "people" && parts.length === 1) {
      // Each person with what hub setup reported from their machine, for the Team page.
      const people = project.roles.people.map((p) => {
        const text = opened.view.hubState?.read(personStatePath(p.user));
        return { user: p.user, name: p.name, roles: p.roles, team: p.team ?? null, lead: !!p.lead, os: p.os ?? null, assistant: p.assistant ?? "claude", setup: text ? (parsePersonState(text, personStatePath(p.user)).value ?? null) : null };
      });
      return send(res, 200, { people, release: release(opened) });
    }

    if (parts[0] === "script" && parts.length === 1) {
      const person = project.roles.people.find((p) => p.user === url.searchParams.get("user"));
      const shell = url.searchParams.get("shell") === "powershell" ? "powershell" : "bash";
      if (!person) return send(res, 404, { error: "No such person in roles.yaml" });
      try {
        const text = setupScript({ config: project.config, person, shell, release: release(opened), date: opened.view.now.slice(0, 10), by: actor(url) });
        return send(res, 200, { name: scriptName(person.user, shell), text, release: release(opened) });
      } catch (e) {
        return send(res, 422, { error: (e as Error).message });
      }
    }

    if (parts[0] === "releases" && parts.length === 1) {
      // Ops' view across features: every feature from staging on, and a released one until its watch period ends.
      const from = project.flow.steps.findIndex((x) => x.id === "staging");
      const rows = listFeatures(opened.view.specs).flatMap((slug) => {
        const st = state(slug)!;
        const rel = releaseView(opened.view.specs, project.flow, slug);
        const watchEnds = rel.watch ? new Date(Date.parse(rel.watch.started) + rel.watch.days * 86_400_000).toISOString().replace(/\.\d+Z$/, "Z") : null;
        const at = project.flow.steps.findIndex((x) => x.id === st.current);
        const released = st.current === "released";
        if (!(released ? !!watchEnds && watchEnds > opened.view.now : from >= 0 && at >= from)) return [];
        // Out team by team: how many of its teams are at 100%.
        const parts = featureReleases(opened.view.specs, slug);
        const out = parts ? { live: parts.filter((x) => x.release?.rollout?.stage === 100).length, of: parts.length } : null;
        return [{ summary: summary(slug, st, opened), release: { ...rel, watchEnds }, out }];
      });
      const specs = opened.view.specs;
      const stand = listFeatures(specs).map((slug) => {
        const st = state(slug)!;
        const at = project.flow.steps.findIndex((x) => x.id === st.current);
        return { slug, atStaging: from >= 0 && at >= from, released: st.current === "released" };
      });
      return send(res, 200, {
        releases: rows,
        now: opened.view.now,
        // Each team's own releases, newest first, and what waits for one.
        teamReleases: teamReleases(specs)
          .sort((a, b) => Date.parse(b.created.at) - Date.parse(a.created.at))
          .map(({ schema_version: _v, ...r }) => ({ ...r, items: [...r.features, ...r.bugs].map((id) => itemOf(specs, id) ?? { id, title: id, ready: false }), draft: notesFrom(specs, r), watchEnds: watchEndOf(r, project.flow) })),
        waiting: project.config.teams.map((t) => ({ team: t.id, releasers: releasersOf(project.config, project.roles, t.id), items: releasable(specs, t.id, stand) })),
      });
    }

    if (parts[0] === "features" && parts.length === 1) {
      const features = listFeatures(opened.view.specs).map((slug) => summary(slug, state(slug)!, opened));
      return send(res, 200, { features, now: opened.view.now });
    }

    const slug = parts[1];
    if (parts[0] === "features" && slug && /^[a-z0-9][a-z0-9-]*$/.test(slug) && listFeatures(opened.view.specs).includes(slug)) {
      const dir = `docs/features/${slug}`;
      if (parts.length === 2) {
        const feature = parseFeature(opened.view.specs.read(`${dir}/hub/feature.yaml`) ?? "", "feature.yaml").value ?? null;
        const st = state(slug)!;
        // The gates that wait for a sign-off now: the site offers Sign off and Return there.
        const awaiting = project.flow.steps.filter((x) => awaitsSignoff(project, st, x.id)).map((x) => x.id);
        // The QA and Release screens: the verdict matrix, the final decisions so far, and the release as it stands.
        const platforms = platformsOf(project.config, st);
        const signoffs = parseSignoffs(opened.view.specs.read(`${dir}/hub/signoffs.yaml`) ?? "[]", "signoffs.yaml").value ?? [];
        const rel = releaseView(opened.view.specs, project.flow, slug);
        const watchEnds = rel.watch ? new Date(Date.parse(rel.watch.started) + rel.watch.days * 86_400_000).toISOString().replace(/\.\d+Z$/, "Z") : null;
        return send(res, 200, {
          feature,
          state: st,
          summary: summary(slug, st, opened),
          // Each document with what the viewer may edit of it on the site, or why not.
          documents: listDocuments(opened.view.specs, slug).map((d) => ({ ...d, ...changesSince(opened, slug, signoffs, d), edit: editScope(project, opened.view.specs, slug, d.path, actor(url), d.owner) })),
          awaiting,
          // The approved design: screens.md's manifest, its snapshots and whether the stamp matches them.
          design: withChanges(opened, slug, signoffs, designOf(opened.view.specs, slug)),
          // The step the contract merge request completes, for the contract team's card; none without a contract step.
          contractStep: Object.entries(project.engine.steps).find(([, es]) => es.done_when.some((r) => r.anyOf.some((a) => a.kind === "mr-contract")))?.[0] ?? null,
          qa: { matrix: verificationMatrix(opened.view.specs, slug, platforms), decisions: signoffs.filter((e) => ["verify", "qa-final", "accept"].includes(e.step)) },
          release: { ...rel, watchEnds, now: opened.view.now },
          builds: readBuilds(opened.view.specs, slug),
          cases: readCases(opened.view.specs, slug),
          // Which release takes it out in each team; null until a team release names it.
          teamReleases: featureReleases(opened.view.specs, slug)?.map((p) => ({ team: p.team, releasers: releasersOf(project.config, project.roles, p.team), ...(p.release ? { release: { id: p.release.id, version: p.release.version, stage: p.release.rollout?.stage ?? 0, ...(p.release.sent ? { sent: p.release.sent } : {}) } } : {}) })) ?? null,
        });
      }
      if (parts.length === 3 && parts[2] === "activity") return send(res, 200, { activity: activityOf(project, opened.view, slug), now: opened.view.now });
      if (parts.length === 3 && parts[2] === "costs") {
        const viewer = project.roles.people.find((p) => p.user === actor(url));
        const mayPerPerson = !!viewer && (viewer.roles.includes("admin") || viewer.roles.includes("pm"));
        costsOf(slug, opened, project, mayPerPerson ? opts.usageKey?.() : undefined).then(
          (c) => send(res, 200, { ...c, perPerson: mayPerPerson }),
          (e) => send(res, 500, { error: String(e) }),
        );
        return;
      }
      // A file of the approved design, as its bytes: under the feature's design/ only. Images show as they are; HTML and
      // SVG (a design's prototype) in a sandbox of their own origin, so their scripts never reach this site; text as
      // plain text; anything else as a download.
      if (parts.length === 3 && parts[2] === "asset") {
        const path = url.searchParams.get("path") ?? "";
        if (!/^design\/[^/]/.test(path) || /[\\\0]/.test(path) || path.split("/").some((x) => x === ".." || x === "." || x === ""))
          return send(res, 400, { error: "Give a file under the feature's design/" });
        // before=1: the file as the last sign-off of screens approved it, to compare with what it is now.
        const bytes = url.searchParams.get("before") === "1" ? signedDesign(opened, slug, parseSignoffs(opened.view.specs.read(`${dir}/hub/signoffs.yaml`) ?? "[]", "signoffs.yaml").value ?? [])?.version.bytes(`${dir}/${path}`) : opened.view.specs.bytes?.(`${dir}/${path}`);
        if (!bytes) return send(res, 404, { error: "No such file in this feature's design" });
        const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? "";
        const image: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
        const sandboxed: Record<string, string> = { html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", svg: "image/svg+xml", pdf: "application/pdf" };
        const text = ["css", "json", "md", "txt", "js", "ts", "tsx", "jsx", "yaml", "yml", "csv"];
        const name = path.split("/").pop()!.replace(/[^\w.-]/g, "_");
        const headers: Record<string, string> = image[ext]
          ? { "content-type": image[ext]!, ...SECURITY }
          : sandboxed[ext]
            ? { "content-type": sandboxed[ext]!, ...SECURITY, "content-security-policy": "sandbox allow-scripts; default-src * data: blob: 'unsafe-inline'; frame-ancestors 'none'", "x-frame-options": "DENY" }
            : text.includes(ext)
              ? { "content-type": "text/plain; charset=utf-8", ...SECURITY }
              : { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${name}"`, ...SECURITY };
        res.writeHead(200, { "cache-control": "no-store", ...headers });
        return res.end(Buffer.from(bytes));
      }
      if (parts.length === 3 && parts[2] === "file") {
        const path = url.searchParams.get("path") ?? "";
        if (!path || path.startsWith("/") || path.includes("\\") || path.includes("\0") || path.split("/").some((x) => x === ".." || x === "." || x === ""))
          return send(res, 400, { error: "Give a path inside the feature folder" });
        const text = opened.view.specs.read(`${dir}/${path}`);
        if (text === undefined) return send(res, 404, { error: "No such file in this feature" });
        res.writeHead(200, { "content-type": "text/plain; charset=utf-8", ...SECURITY });
        return res.end(text);
      }
    }
    return send(res, 404, { error: "Not found" });
  }

  function events(res: ServerResponse, to: Set<ServerResponse> = clients) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", ...SECURITY });
    res.write(": connected\n\n");
    to.add(res);
    res.on("close", () => to.delete(res));
  }

  /** The person acting: the site's own, or in the demo the person it views as. */
  const actor = (url: URL) => (opts.demo ? url.searchParams.get("as") : null) ?? opts.user;
  function action(method: "GET" | "POST", path: string, body: unknown, url: URL, res: ServerResponse) {
    const project = data().opened.project;
    if (!project) return send(res, 503, { error: "The project in .hub/ does not load" });
    const emit = (event: string, d?: unknown) => clients.forEach((c) => c.write(`event: ${event}\ndata: ${JSON.stringify(d ?? null)}\n\n`));
    opts.actions!.handle(method, path, actor(url), body, { project, specs: data().opened.view.specs, state, emit }).then(
      (r) => send(res, r.status, r.body),
      (e) => send(res, 500, { error: String(e instanceof Error ? e.message : e) }),
    );
  }

  /** POST /api/console/start, and /<id>/input, /resize, /seen, /close. */
  function consoleCall(parts: string[], body: Record<string, unknown>, res: ServerResponse) {
    const c = opts.console!;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
    if (parts.length === 1 && parts[0] === "start") {
      if (typeof body["command"] !== "string" || typeof body["assistant"] !== "string") return send(res, 400, { error: "Give the command and the assistant" });
      const cols = num(body["cols"]), rows = num(body["rows"]);
      const r = c.start(body["assistant"], body["command"], { ...(cols && rows ? { size: { cols, rows } } : {}), resume: body["resume"] === true, ...(typeof body["resumeOf"] === "string" ? { resumeOf: body["resumeOf"] } : {}), serverUrl: `http://${HOST}:${port}` });
      return "error" in r ? send(res, 400, r) : send(res, 200, r);
    }
    const [id, what] = parts as [string, string];
    const ok =
      what === "input" && typeof body["text"] === "string"
        ? c.input(id, body["text"])
        : what === "resize" && num(body["cols"]) && num(body["rows"])
          ? c.resize(id, num(body["cols"])!, num(body["rows"])!)
          : what === "seen"
            ? (c.seen(id), true)
            : what === "close"
              ? c.close(id)
              : undefined;
    if (ok === undefined) return send(res, 400, { error: "No such console call" });
    return send(res, ok ? 200 : 404, ok ? { ok } : { error: "There is no such console session, or it ended" });
  }

  /** A session's output: what it printed so far, then each chunk, as server-sent events. */
  function consoleStream(id: string, res: ServerResponse) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", connection: "keep-alive", ...SECURITY });
    const stop = opts.console!.subscribe(id, (chunk) => res.write(`data: ${JSON.stringify(chunk)}\n\n`));
    if (!stop) {
      res.write("event: gone\ndata: null\n\n");
      return res.end();
    }
    res.on("close", stop);
  }
  // Every page hears when a session starts, waits for the person, ends or closes, for the console's icon.
  const stopConsole = opts.console?.onChange((all) => clients.forEach((c) => c.write(`event: console\ndata: ${JSON.stringify(all)}\n\n`)));

  const setupClients = new Set<ServerResponse>();
  function setupCall(method: string, path: string, body: unknown, res: ServerResponse) {
    const emit = (event: string, data: unknown) => setupClients.forEach((c) => c.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    opts.setup!.handle(method, path, body, emit).then(
      (r) => send(res, r.status, r.body),
      (e) => send(res, 500, { error: String(e instanceof Error ? e.message : e) }),
    );
  }

  function readJson(req: IncomingMessage, res: ServerResponse, then: (body: unknown) => void) {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > 1_000_000) {
        send(res, 413, { error: "Too large" });
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => {
      if (res.headersSent) return;
      try {
        then(JSON.parse(Buffer.concat(chunks).toString("utf8") || "null"));
      } catch {
        send(res, 400, { error: "Not valid JSON" });
      }
    });
  }

  const heartbeat = setInterval(() => clients.forEach((c) => c.write(": ping\n\n")), 25_000);
  heartbeat.unref();

  return new Promise((resolveStart, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 4173, HOST, () => {
      const addr = server.address();
      port = typeof addr === "object" && addr ? addr.port : 0;
      resolveStart({
        port,
        address: typeof addr === "object" && addr ? addr.address : "",
        notify() {
          cache = undefined;
          clients.forEach((c) => c.write("event: changed\ndata: {}\n\n"));
        },
        close: () =>
          new Promise<void>((done) => {
            clearInterval(heartbeat);
            stopConsole?.();
            opts.console?.stopAll();
            clients.forEach((c) => c.end());
            setupClients.forEach((c) => c.end());
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}

/**
 * The costs of one feature: the open totals by step for every month (groups of three people or more), the estimates,
 * and, decrypted with this machine's key for the admin and the PM, each person's usage.
 */
async function costsOf(slug: string, opened: OpenedProject, project: Project, key: string | undefined) {
  const state = opened.view.hubState;
  const months = [...new Set((state?.list("metrics") ?? []).map((p) => /^metrics\/(\d{4}-\d{2})\//.exec(p)?.[1]).filter((m): m is string => !!m))].sort().reverse();
  const totals = months.map((month) => {
    const rows = (state?.read(`metrics/${month}/usage.jsonl`) ?? "")
      .split("\n")
      .filter(Boolean)
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as TotalRow];
        } catch {
          return [];
        }
      });
    return { month, feature: rows.find((r) => r.dimension === "feature" && r.key === slug) ?? null, steps: rows.filter((r) => r.dimension === "feature-step" && r.key.startsWith(`${slug}/`)).map((r) => ({ ...r, step: r.key.slice(slug.length + 1) })) };
  });
  const people: { month: string; user: string; step: string | null; model: string; messages: number; tokens: Tokens; cost: number | null }[] = [];
  if (key) {
    for (const p of state?.list("metrics") ?? []) {
      const m = /^metrics\/(\d{4}-\d{2})\/([^/]+)\/[^/]+\.jsonl\.age$/.exec(p);
      if (!m) continue;
      const text = await decryptWith(state!.read(p) ?? "", [key]);
      for (const line of (text ?? "").split("\n").filter(Boolean)) {
        const r = usageRecordSchema.safeParse(JSON.parse(line));
        if (!r.success || r.data.slug !== slug) continue;
        people.push({ month: m[1]!, user: m[2]!, step: r.data.step ?? null, model: r.data.model, messages: r.data.messages, tokens: r.data.tokens, cost: costOf(r.data.model, r.data.tokens, project.config.prices) ?? null });
      }
    }
  }
  const feature = parseFeature(opened.view.specs.read(`docs/features/${slug}/hub/feature.yaml`) ?? "", "feature.yaml").value;
  return {
    months,
    totals,
    people,
    estimate: { feature: feature?.estimate?.tokens_m ?? null, steps: Object.fromEntries(project.flow.steps.filter((s) => s.estimate_tokens_m).map((s) => [s.id, s.estimate_tokens_m!])) },
    pricesAsOf: PRICES_AS_OF,
  };
}

/** The hub release a setup script expects: a short hash of hub/cli.js on main, or "none" before it is vendored. */
function release(opened: OpenedProject): string {
  const text = opened.view.specs.read("hub/cli.js");
  return text === undefined ? "none" : createHash("sha256").update(text).digest("hex").slice(0, 12);
}

/** The design as the last sign-off of screens approved it, when screens.md changed since. */
function signedDesign(opened: OpenedProject, slug: string, signoffs: Signoff[]) {
  const dir = `docs/features/${slug}`;
  const last = signoffs.filter((e) => e.step === "screens" && e.decision === "pass" && e.hash).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  const now = opened.view.specs.read(`${dir}/screens.md`);
  if (!last?.hash || now === undefined || contentHash(now) === last.hash) return undefined;
  const version = opened.view.signedVersion?.(`${dir}/screens.md`, last.hash, `${dir}/design`);
  return version ? { last, version } : undefined;
}

/** What changed in a document since the sign-off that approved it, for whoever signs it again. */
function changesSince(opened: OpenedProject, slug: string, signoffs: Signoff[], d: { path: string; signoff: string }) {
  if (d.signoff !== "stale") return {};
  const file = `docs/features/${slug}/${d.path}`;
  const last = signoffs.filter((e) => e.file === file && e.decision === "pass" && e.hash).sort((a, b) => a.at.localeCompare(b.at)).at(-1);
  const lines = last?.hash ? opened.view.signedVersion?.(file, last.hash, file)?.lines(file) : undefined;
  return lines?.length ? { changes: { at: last!.at, user: last!.user, total: lines.length, lines: lines.slice(0, 40) } } : {};
}

/** The design with the snapshots that changed since the last sign-off, so whoever signs again sees those first. */
function withChanges(opened: OpenedProject, slug: string, signoffs: Signoff[], design: FeatureDesign | undefined) {
  if (!design) return null;
  const s = signedDesign(opened, slug, signoffs);
  if (!s) return design;
  const dir = `docs/features/${slug}/`;
  return { ...design, since: { at: s.last.at, user: s.last.user, changed: s.version.changed.map((p) => ({ path: p.slice(dir.length), before: s.version.bytes(p) !== undefined })) } };
}

/** One row of the Features list. */
function summary(slug: string, s: FeatureState, opened: OpenedProject) {
  const flow = opened.project!.flow;
  const released = s.current === "released";
  const cur = s.steps.find((x) => x.id === s.current);
  const counted = s.steps.filter((x) => x.status !== "skipped");
  const done = counted.filter((x) => x.status === "done").length;
  const step = flow.steps.find((x) => x.id === s.current);
  const ballRole = !cur || !step ? null : cur.status === "signoff" && step.gate && step.gate.role !== "auto" ? step.gate.role : step.role;
  return {
    slug,
    title: s.title ?? slug,
    size: s.size ?? null,
    route: s.route,
    routeDefaulted: s.routeDefaulted,
    current: s.current,
    index: released ? flow.steps.length : flow.steps.findIndex((x) => x.id === s.current) + 1,
    /** Steps before the current one that came back: changed since their sign-off, or returned. */
    earlier: released ? [] : s.steps.slice(0, Math.max(0, s.steps.findIndex((x) => x.id === s.current))).flatMap((x) => (x.status === "signoff" || x.status === "returned" ? [{ step: x.id, status: x.status, waitingOn: x.waitingOn ?? [], reason: x.reason ?? null, stale: !!x.stale }] : [])),
    status: released ? "done" : (cur?.status ?? "todo"),
    role: ballRole,
    waitingOn: cur?.waitingOn ?? [],
    by: cur?.by ?? null,
    reason: cur?.reason ?? null,
    released,
    progress: released ? 100 : Math.round((done / Math.max(1, counted.length)) * 100),
    waits: s.waits.filter((w) => !w.done).length,
    blockingBugs: s.blockingBugs,
    watch: s.watch ?? null,
    /** Documents built on an older version of what they depend on, for Home and the owner's next actions. */
    rechecks: s.rechecks,
    cycle: s.cycle,
    warnings: s.warnings.length,
    /** The status of every step, in flow order, for the Features graph. */
    statuses: s.steps.map((x) => x.status),
    /** Unfinished waits between teams, grouped by the task waited for, so every screen can show them. */
    crossWaits: crossWaits(s),
    /** Tasks a lead gave to another developer, for both their next actions on Home. */
    delegated: s.delegated,
    /** Steps a lead gave to a developer: the lead does not get them as their own move. */
    stepOwners: s.stepOwners,
    /** The current step's evidence is only in this machine's clone of a team repository, not published yet. */
    unpublished: !!cur?.unpublished,
    questions: s.questions.filter((q) => q.open),
    // The current step's result is only in this machine's clone: done, waiting for a sign-off, or a contract waiting
    // for its merge request to product-specs.
    pushed: !!cur?.pushed,
    redCi: s.redCi,
    bugWork: s.bugWork,
    /** Teams done with the current step before the others, and what they go on with. */
    ahead: s.ahead.map((a) => (s.steps.find((x) => x.id === a.step)?.changesAsked?.some((c) => c.team === a.team) ? { ...a, changes: true } : a)),
    sharedBehind: s.sharedBehind,
    changesAsked: (cur?.changesAsked ?? []).map((c) => c.team),
    localOnly: !!cur && cur.source === "local-clone" && (["signoff", "done"].includes(cur.status) || !!cur.awaitsContract),
  };
}

function crossWaits(s: FeatureState): { on: string; teams: string[]; tasks: { team: string; task: string }[] }[] {
  const by = new Map<string, { team: string; task: string }[]>();
  for (const w of s.waits.filter((x) => !x.done)) by.set(w.on, [...(by.get(w.on) ?? []), { team: w.team, task: w.task }]);
  return [...by].map(([on, tasks]) => ({ on, teams: [...new Set(tasks.map((t) => t.team))], tasks }));
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SECURITY, ...headers });
  res.end(JSON.stringify(body));
}
