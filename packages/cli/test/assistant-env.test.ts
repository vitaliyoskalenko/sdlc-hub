import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { assistantEnv } from "../src/assistant-env.ts";
import { consoleHandler } from "../src/console.ts";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

// What Claude Code puts in the environment of what it runs: started from it, another Claude Code takes itself for a
// sub-session and saves no transcript, so the hub's hooks find no usage to record.
const PARENT = {
  CLAUDECODE: "1",
  CLAUDE_CODE_CHILD_SESSION: "1",
  CLAUDE_CODE_SESSION_ID: "6d4147d8-fcb3-4334-b27d-cb0c41df427c",
  CLAUDE_CODE_SESSION_ATTENDED: "1",
  CLAUDE_CODE_ENTRYPOINT: "claude-vscode",
  CLAUDE_CODE_EXECPATH: "/x/claude",
  CLAUDE_CODE_MESSAGING_SOCKET: "/tmp/cc-socks/1.sock",
  CLAUDE_CODE_MESSAGING_TOKEN: "secret",
  CLAUDE_PID: "29413",
  AI_AGENT: "claude-code_2-1-299_agent",
};

describe("the environment of an assistant the hub starts", () => {
  it("drops the markers of a Claude Code session the hub runs in, and keeps the person's own settings", () => {
    const env = assistantEnv({ ...PARENT, PATH: "/bin", HOME: "/h", CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_MODEL: "x", HUB_KEYS_DIR: "/k" });
    expect(env).toEqual({ PATH: "/bin", HOME: "/h", CLAUDE_CODE_USE_BEDROCK: "1", ANTHROPIC_MODEL: "x", HUB_KEYS_DIR: "/k" });
  });

  it("is what the console's assistant sees", async () => {
    const bin = mkdtempSync(join(tmpdir(), "hub-env-bin-"));
    const root = mkdtempSync(join(tmpdir(), "hub-env-root-"));
    dirs.push(bin, root);
    writeFileSync(join(bin, "claude"), `#!/bin/sh\necho "markers:[$CLAUDECODE$CLAUDE_CODE_CHILD_SESSION$CLAUDE_CODE_SESSION_ID] bedrock:[$CLAUDE_CODE_USE_BEDROCK]"\nsleep 1\n`);
    chmodSync(join(bin, "claude"), 0o755);
    const python = dirname(execFileSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).trim());
    const c = consoleHandler({ root, assistants: () => ["claude"], env: { ...PARENT, PATH: `${bin}:${python}:/usr/bin:/bin`, HOME: root, CLAUDE_CODE_USE_BEDROCK: "1" }, quietMs: 300 });
    const r = c.start("claude", "/hub:next returns-portal", { size: { cols: 90, rows: 25 }, serverUrl: "http://127.0.0.1:1" });
    if ("error" in r) throw new Error(r.error);
    let out = "";
    c.subscribe(r.session.id, (chunk) => (out += chunk));
    const end = Date.now() + 8000;
    while (!out.includes("bedrock:") && Date.now() < end) await new Promise((x) => setTimeout(x, 50));
    expect(out).toContain("markers:[] bedrock:[1]");
    c.close(r.session.id);
  });
});
