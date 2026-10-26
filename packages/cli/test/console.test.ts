import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { commandSlug, consoleCommand, consoleHandler } from "../src/console.ts";
import type { ConsoleSession } from "@sdlc-hub/server";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A stand-in for Claude Code on PATH: says what it was asked, its terminal size, then echoes what is typed. */
function fakeAssistant(): { root: string; env: NodeJS.ProcessEnv } {
  const bin = mkdtempSync(join(tmpdir(), "hub-console-bin-"));
  const root = mkdtempSync(join(tmpdir(), "hub-console-root-"));
  dirs.push(bin, root);
  writeFileSync(
    join(bin, "claude"),
    `#!/bin/sh
echo "asked: $*"
echo "hub: $HUB_CONSOLE_URL $HUB_CONSOLE_TOKEN"
[ -t 0 ] && echo "a terminal, $(tput cols)x$(tput lines)"
trap 'echo "resized to $(tput cols)x$(tput lines)"' WINCH
while read -r line; do echo "you said: $line"; [ "$line" = bye ] && exit 3; done
`,
  );
  chmodSync(join(bin, "claude"), 0o755);
  const python = dirname(execFileSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).trim());
  return { root, env: { PATH: `${bin}:${python}:/usr/bin:/bin`, HOME: root } };
}

const until = async (f: () => boolean, ms = 8000) => {
  const end = Date.now() + ms;
  while (!f()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
};

describe("the console's commands", () => {
  it("runs the hub's own commands for the chosen assistant, and nothing typed in by hand", () => {
    expect(consoleCommand("claude", "/hub:next returns-portal")).toBe("/hub:next returns-portal");
    expect(consoleCommand("claude", "/hub:run tasks bulk-order-export")).toBe("/hub:run tasks bulk-order-export");
    expect(consoleCommand("codex", "$hub-next returns-portal")).toBe("$hub-next returns-portal");
    expect(consoleCommand("cursor", "/hub-validate returns-portal")).toBe("/hub-validate returns-portal");
    expect(consoleCommand("claude", "$hub-next returns-portal")).toBeUndefined();
    expect(consoleCommand("claude", '/hub:return clarify x "<reason>"')).toBeUndefined();
    expect(consoleCommand("claude", "/hub:next x; rm -rf ~")).toBeUndefined();
    expect(consoleCommand("claude", "/sdd:clarify returns-portal")).toBeUndefined();
    expect(consoleCommand("claude", "/hub:connect figma")).toBe("/hub:connect figma");
    expect(consoleCommand("codex", "$hub-adopt figma")).toBe("$hub-adopt figma");
  });

  it("knows the feature a command is about, for the way back once it ends", () => {
    expect(commandSlug("/hub:next returns-portal")).toBe("returns-portal");
    expect(commandSlug("/hub:run tasks bulk-order-export")).toBe("bulk-order-export");
    expect(commandSlug("$hub-signoff clarify returns-portal")).toBe("returns-portal");
    expect(commandSlug("/hub:connect figma")).toBeUndefined();
    expect(commandSlug("/hub:status")).toBeUndefined();
  });
});

describe.skipIf(process.platform === "win32")("a console session", () => {
  it("starts the assistant in a terminal with the command, sized, takes input and a resize, waits, and ends", async () => {
    const { root, env } = fakeAssistant();
    const c = consoleHandler({ root, assistants: () => ["claude"], env, quietMs: 300 });
    expect(c.mode()).toEqual({ kind: "pty" });
    const states: ConsoleSession[][] = [];
    c.onChange((all) => states.push(all));
    const r = c.start("claude", "/hub:next returns-portal", { size: { cols: 90, rows: 25 }, serverUrl: "http://127.0.0.1:1" });
    if ("error" in r) throw new Error(r.error);
    let out = "";
    c.subscribe(r.session.id, (chunk) => (out += chunk));
    await until(() => out.includes("a terminal, 90x25"));
    expect(out).toContain("asked: /hub:next returns-portal");
    // Quiet after output: it waits for the person.
    await until(() => c.list()[0]!.status === "waiting");
    expect(c.list()[0]!.attention).toBe(true);
    c.seen(r.session.id);
    expect(c.list()[0]!.attention).toBe(false);
    c.resize(r.session.id, 120, 40);
    await until(() => out.includes("resized to 120x40"));
    c.input(r.session.id, "hello\r");
    await until(() => out.includes("you said: hello"));
    expect(c.list()[0]!.status).toBe("running");
    // A page that opens it again gets what it printed so far.
    let again = "";
    c.subscribe(r.session.id, (chunk) => (again += chunk));
    expect(again).toContain("asked: /hub:next returns-portal");
    c.input(r.session.id, "bye\r");
    await until(() => c.list()[0]!.status === "exited");
    expect(c.list()[0]).toMatchObject({ exitCode: 3, attention: true });
    expect(states.length).toBeGreaterThan(3);
    expect(c.close(r.session.id)).toBe(true);
    expect(c.list()).toEqual([]);
  });

  it("keeps a character whole when its bytes arrive in two pieces", async () => {
    const { root, env } = fakeAssistant();
    // "─" is three bytes, e2 94 80: the first two, a pause so they go as their own chunk, then the last.
    writeFileSync(join(env["PATH"]!.split(":")[0]!, "claude"), `#!/bin/sh\nprintf 'a\\342\\224'\nsleep 0.4\nprintf '\\200b\\n'\nsleep 0.2\n`);
    const c = consoleHandler({ root, assistants: () => ["claude"], env, quietMs: 300 });
    const r = c.start("claude", "/hub:next returns-portal", { size: { cols: 90, rows: 25 }, serverUrl: "http://127.0.0.1:1" });
    if ("error" in r) throw new Error(r.error);
    let out = "";
    c.subscribe(r.session.id, (chunk) => (out += chunk));
    await until(() => c.list().find((x) => x.id === r.session.id)?.status === "exited");
    expect(out).toContain("a─b");
    expect(out).not.toContain("\uFFFD");
  });
  it("takes the assistant's hooks at their word, with the session's secret, and continues the last conversation", async () => {
    const { root, env } = fakeAssistant();
    const c = consoleHandler({ root, assistants: () => ["claude"], env, quietMs: 200, claudePluginDirs: ["/x/hub/plugin"] });
    const r = c.start("claude", "/hub:next returns-portal", { serverUrl: "http://127.0.0.1:4173" });
    if ("error" in r) throw new Error(r.error);
    let out = "";
    c.subscribe(r.session.id, (chunk) => (out += chunk));
    // The plugin folder comes first, then the command; the hooks get where to send and the session's secret.
    await until(() => /hub: http:\/\/127\.0\.0\.1:4173 [0-9a-f]{48}/.test(out));
    expect(out).toContain("asked: --plugin-dir /x/hub/plugin /hub:next returns-portal");
    const token = /hub: \S+ ([0-9a-f]{48})/.exec(out)![1]!;
    expect(c.signal(r.session.id, "0".repeat(48), "waiting")).toBe(false);
    expect(c.signal(r.session.id, token, "waiting")).toBe(true);
    expect(c.list()[0]).toMatchObject({ status: "waiting", attention: true });
    // Working again by its word, the output's quiet no longer makes it "waiting".
    expect(c.signal(r.session.id, token, "working")).toBe(true);
    c.input(r.session.id, "hi\r");
    await until(() => out.includes("you said: hi"));
    await new Promise((res) => setTimeout(res, 500));
    expect(c.list()[0]).toMatchObject({ status: "running", attention: false });
    c.close(r.session.id);
    // Continue: the last conversation instead of the command.
    const again = c.start("claude", "/hub:next returns-portal", { resume: true, serverUrl: "http://127.0.0.1:4173" });
    if ("error" in again) throw new Error(again.error);
    expect(again.session.resumed).toBe(true);
    let more = "";
    c.subscribe(again.session.id, (chunk) => (more += chunk));
    await until(() => more.includes("asked: --plugin-dir /x/hub/plugin --continue"));
    c.close(again.session.id);
  });

  it("continues the conversation its hooks named, not merely the last one in the folder", async () => {
    const { root, env } = fakeAssistant();
    const c = consoleHandler({ root, assistants: () => ["claude"], env, quietMs: 60_000 });
    const r = c.start("claude", "/hub:next returns-portal", { serverUrl: "http://127.0.0.1:4173" });
    if ("error" in r) throw new Error(r.error);
    let out = "";
    c.subscribe(r.session.id, (chunk) => (out += chunk));
    await until(() => /hub: \S+ [0-9a-f]{48}/.test(out));
    const token = /hub: \S+ ([0-9a-f]{48})/.exec(out)![1]!;
    expect(c.signal(r.session.id, token, "waiting", "0f1e2d3c-conv")).toBe(true);
    expect(c.list()[0]).toMatchObject({ conversation: "0f1e2d3c-conv", slug: "returns-portal" });
    c.input(r.session.id, "bye\r");
    await until(() => c.list()[0]!.status === "exited");
    const again = c.start("claude", "/hub:anything", { resume: true, resumeOf: r.session.id, serverUrl: "http://127.0.0.1:4173" });
    if ("error" in again) throw new Error(again.error);
    expect(again.session).toMatchObject({ command: "/hub:next returns-portal", resumed: true, conversation: "0f1e2d3c-conv" });
    let more = "";
    c.subscribe(again.session.id, (chunk) => (more += chunk));
    await until(() => more.includes("asked: --resume 0f1e2d3c-conv"));
    c.close(again.session.id);
  });

  it("runs an engine stage only where engineRun says, in that folder", async () => {
    const { root, env } = fakeAssistant();
    const team = mkdtempSync(join(tmpdir(), "hub-console-team-"));
    dirs.push(team);
    const c = consoleHandler({
      root,
      assistants: () => ["claude"],
      env,
      engineRun: (_a, command) => (command === "/sdd:review order-notes" ? { cwd: team, slug: "order-notes", where: "Web's repository" } : command.startsWith("/sdd:") ? { error: "review of x is not yours to run now" } : undefined),
    });
    expect(c.start("claude", "/sdd:review x", { serverUrl: "http://127.0.0.1:1" })).toEqual({ error: "review of x is not yours to run now" });
    const r = c.start("claude", "/sdd:review order-notes", { serverUrl: "http://127.0.0.1:1" });
    if ("error" in r) throw new Error(r.error);
    expect(r.session).toMatchObject({ slug: "order-notes", where: "Web's repository" });
    c.close(r.session.id);
  });

  it("refuses another command, an assistant the project has off, and one that is not installed", () => {
    const { root, env } = fakeAssistant();
    const c = consoleHandler({ root, assistants: () => ["claude"], env });
    expect(c.start("claude", "rm -rf /", { serverUrl: "http://127.0.0.1:1" })).toEqual({ error: `The console runs the hub's own commands only, not "rm -rf /"` });
    expect(c.start("codex", "$hub-next x", { serverUrl: "http://127.0.0.1:1" })).toEqual({ error: "Codex is not turned on for this project (assistants in .hub/config.yaml)" });
    const none = consoleHandler({ root, assistants: () => ["cursor"], env });
    expect(none.start("cursor", "/hub-next x", { serverUrl: "http://127.0.0.1:1" })).toEqual({ error: "Cursor CLI is not on this machine's PATH (cursor-agent or agent): install it, or copy the command" });
  });

  it("without python3, says where it opens instead, and why it cannot when there is no terminal either", () => {
    const { root, env } = fakeAssistant();
    const bin = env["PATH"]!.split(":")[0]!;
    const c = consoleHandler({ root, assistants: () => ["claude"], env: { PATH: bin }, platform: "linux" });
    expect(c.mode()).toEqual({ kind: "external", where: "your terminal" });
    expect(c.start("claude", "/hub:next x", { serverUrl: "http://127.0.0.1:1" })).toEqual({ error: "No terminal program found (x-terminal-emulator, gnome-terminal or konsole), and no python3 for the console here." });
  });
});

describe.skipIf(process.platform === "win32")("the assistant's hooks reach the server", () => {
  it("with the session's secret, and are refused without it", async () => {
    const { startServer } = await import("@sdlc-hub/server");
    const { root, env } = fakeAssistant();
    const c = consoleHandler({ root, assistants: () => ["claude"], env, quietMs: 60_000 });
    const server = await startServer({ open: () => ({ root, view: null as never, issues: [] }), user: "olena.k", port: 0, console: c });
    try {
      const url = `http://127.0.0.1:${server.port}`;
      const r = c.start("claude", "/hub:next returns-portal", { serverUrl: url });
      if ("error" in r) throw new Error(r.error);
      let out = "";
      c.subscribe(r.session.id, (chunk) => (out += chunk));
      await until(() => /hub: \S+ [0-9a-f]{48}/.test(out));
      const [, sent, token] = /hub: (\S+) ([0-9a-f]{48})/.exec(out)!;
      expect(sent).toBe(url);
      const post = (secret: string | undefined) =>
        fetch(`${url}/api/console/${r.session.id}/signal`, { method: "POST", headers: { "content-type": "application/json", ...(secret ? { "x-hub-console-token": secret } : {}) }, body: JSON.stringify({ state: "waiting" }) });
      expect((await post(undefined)).status).toBe(403);
      expect((await post("f".repeat(48))).status).toBe(403);
      expect(c.list()[0]!.status).toBe("running");
      expect((await post(token)).status).toBe(200);
      expect(c.list()[0]).toMatchObject({ status: "waiting", attention: true });
      c.close(r.session.id);
    } finally {
      await server.close();
    }
  });
});
