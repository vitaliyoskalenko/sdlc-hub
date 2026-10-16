import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { consoleCommand, consoleHandler } from "../src/console.ts";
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
echo "asked: $1"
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
  });
});

describe.skipIf(process.platform === "win32")("a console session", () => {
  it("starts the assistant in a terminal with the command, sized, takes input and a resize, waits, and ends", async () => {
    const { root, env } = fakeAssistant();
    const c = consoleHandler({ root, assistants: () => ["claude"], env, quietMs: 300 });
    expect(c.mode()).toEqual({ kind: "pty" });
    const states: ConsoleSession[][] = [];
    c.onChange((all) => states.push(all));
    const r = c.start("claude", "/hub:next returns-portal", { cols: 90, rows: 25 });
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

  it("refuses another command, an assistant the project has off, and one that is not installed", () => {
    const { root, env } = fakeAssistant();
    const c = consoleHandler({ root, assistants: () => ["claude"], env });
    expect(c.start("claude", "rm -rf /")).toEqual({ error: `The console runs the hub's own commands only, not "rm -rf /"` });
    expect(c.start("codex", "$hub-next x")).toEqual({ error: "Codex is not turned on for this project (assistants in .hub/config.yaml)" });
    const none = consoleHandler({ root, assistants: () => ["cursor"], env });
    expect(none.start("cursor", "/hub-next x")).toEqual({ error: "Cursor CLI is not on this machine's PATH (cursor-agent): install it, or copy the command" });
  });

  it("without python3, says where it opens instead, and why it cannot when there is no terminal either", () => {
    const { root, env } = fakeAssistant();
    const bin = env["PATH"]!.split(":")[0]!;
    const c = consoleHandler({ root, assistants: () => ["claude"], env: { PATH: bin }, platform: "linux" });
    expect(c.mode()).toEqual({ kind: "external", where: "your terminal" });
    expect(c.start("claude", "/hub:next x")).toEqual({ error: "No terminal program found (x-terminal-emulator, gnome-terminal or konsole), and no python3 for the console here." });
  });
});
