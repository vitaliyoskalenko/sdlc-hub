import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { fixtures, materialize } from "@sdlc-hub/fixtures";
import { openProject } from "@sdlc-hub/git";
import { writeSeen } from "@sdlc-hub/plugin/seen";
import { applyFix, readiness, type AsyncRun } from "../src/readiness.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));

const MCP = `mcp:
  figma: { url: "https://mcp.figma.com/mcp", roles: [designer, dev, qa] }
  playwright: { command: npx, args: ["@playwright/mcp@latest"], roles: [qa] }
`;

/** The demo product-specs with MCP servers, a PATH with the named programs, and a home folder. */
function machine(bins: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "hub-ready-"));
  temp.push(dir);
  const f = fixtures["demo"]!;
  const { root } = materialize({ ...f, main: { ...f.main, ".hub/config.yaml": f.main[".hub/config.yaml"]!.replace(/^links:.*\n/m, "").replace(/^mcp:\n(?:  .*\n)*/m, "") + MCP } }, dir);
  const binDir = join(dir, "bin");
  mkdirSync(binDir);
  for (const b of bins) {
    writeFileSync(join(binDir, b), "#!/bin/sh\n");
    chmodSync(join(binDir, b), 0o755);
  }
  const home = join(dir, "home");
  mkdirSync(home);
  const open = openProject(root);
  const qa = open.project!.roles.people.find((p) => p.user === "iryna.s")!;
  return { root, open, qa, env: { PATH: binDir }, home };
}

/** Claude Code as it answers on a machine with the hub's plugin, without SDD, and with Figma waiting for a sign-in. */
function claudeLike(root: string, calls: string[] = []): AsyncRun {
  return async (cmd, args) => {
    calls.push(`${cmd.split("/").pop()} ${args.join(" ")}`);
    const a = args.join(" ");
    if (a === "--version") return { status: 0, out: "2.1.301 (Claude Code)" };
    if (a === "auth status") return { status: 0, out: '{ "loggedIn": true, "authMethod": "claude.ai" }' };
    if (a === "plugin list --json")
      return { status: 0, out: JSON.stringify([{ id: "hub@product-specs", scope: "local", enabled: true, projectPath: root }, { id: "sdd@sdd", scope: "local", enabled: true, projectPath: "/elsewhere" }]) };
    if (a === "mcp get figma") return { status: 0, out: "figma:\n  Scope: Local config\n  Status: ! Needs authentication\n" };
    if (a === "mcp get playwright") return { status: 1, out: 'No MCP server named "playwright".' };
    return { status: 0, out: "" };
  };
}

describe("whether the person's assistant is ready", () => {
  it("without the assistant's CLI, says how to install it and nothing else", async () => {
    const m = machine([]);
    const r = await readiness({ root: m.root, open: m.open, person: m.qa, env: m.env, home: m.home, platform: "darwin" });
    expect(r.checks).toEqual([expect.objectContaining({ id: "assistant", ok: false, blocks: "all", copy: "curl -fsSL https://claude.ai/install.sh | bash" })]);
    const win = await readiness({ root: m.root, open: m.open, person: m.qa, env: m.env, home: m.home, platform: "win32", assistant: "cursor" });
    expect(win.checks[0]!.text).toMatch(/Cursor CLI is not installed on this machine \(cursor-agent or agent/);
  });

  it("reads Claude Code: its version, sign-in, the hub's plugin here, SDD only in another project, and each server of the role", async () => {
    const m = machine(["claude"]);
    const r = await readiness({ root: m.root, open: m.open, person: m.qa, env: m.env, home: m.home, run: claudeLike(m.root) });
    const by = Object.fromEntries(r.checks.map((c) => [c.id, c]));
    expect(by["assistant"]).toMatchObject({ ok: true, text: "Claude Code 2.1.301 (Claude Code)" });
    expect(by["signin"]).toMatchObject({ ok: true });
    expect(by["plugin"]).toMatchObject({ ok: true });
    expect(by["engine"]).toMatchObject({ ok: false, blocks: "stages", fix: "Install sdd" });
    expect(by["mcp:figma"]).toMatchObject({ ok: false, text: "Figma is added, and waits for you to sign in", copy: expect.stringMatching(/type \/mcp, choose figma/), connect: "/hub:connect figma" });
    expect(by["mcp:playwright"]).toMatchObject({ ok: false, fix: "Add Playwright" });
  });

  it("counts the plugin folders the console loads with --plugin-dir, as the console's Claude Code has them", async () => {
    const m = machine(["claude"]);
    const dirs = ["hub", "sdd"].map((name) => {
      const d = join(m.home, `plugin-${name}`);
      mkdirSync(join(d, ".claude-plugin"), { recursive: true });
      writeFileSync(join(d, ".claude-plugin/plugin.json"), JSON.stringify({ name, version: "1.0.0" }));
      return d;
    });
    // Claude Code's own list has neither: nothing was installed on this machine.
    const none: AsyncRun = async (cmd, args, cwd, ms) => (args.join(" ") === "plugin list --json" ? { status: 0, out: "[]" } : claudeLike(m.root)(cmd, args, cwd, ms));
    const without = Object.fromEntries((await readiness({ root: m.root, open: m.open, person: m.qa, env: m.env, home: m.home, run: none })).checks.map((c) => [c.id, c]));
    expect(without["plugin"]).toMatchObject({ ok: false });
    const r = await readiness({ root: m.root, open: m.open, person: m.qa, env: m.env, home: m.home, run: none, pluginDirs: [...dirs, join(m.home, "not-a-plugin")] });
    const by = Object.fromEntries(r.checks.map((c) => [c.id, c]));
    expect(by["plugin"]).toMatchObject({ ok: true });
    expect(by["engine"]).toMatchObject({ ok: true });
  });

  it("a designer is not asked for QA's browser", async () => {
    const m = machine(["claude"]);
    const designer = m.open.project!.roles.people.find((p) => p.roles.includes("designer"))!;
    const r = await readiness({ root: m.root, open: m.open, person: designer, env: m.env, home: m.home, run: claudeLike(m.root) });
    expect(r.checks.filter((c) => c.kind === "mcp").map((c) => c.id)).toEqual(["mcp:figma"]);
  });

  it("fixes run the hub's own commands for that check, never one from the page", async () => {
    const m = machine(["claude"]);
    const calls: string[] = [];
    const run = claudeLike(m.root, calls);
    expect(await applyFix({ root: m.root, open: m.open, person: m.qa, env: m.env, home: m.home, run }, "engine")).toMatchObject({ ok: true });
    expect(calls).toContain("claude plugin install sdd@sdd --scope local");
    expect(await applyFix({ root: m.root, open: m.open, person: m.qa, env: m.env, home: m.home, run }, "mcp:playwright")).toMatchObject({ ok: true, text: expect.stringMatching(/Added Playwright/) });
    expect(calls).toContain("claude mcp add --scope local playwright -- npx @playwright/mcp@latest");
    expect(await applyFix({ root: m.root, open: m.open, person: m.qa, env: m.env, home: m.home, run }, "mcp:figma")).toMatchObject({ ok: false, text: expect.stringMatching(/Run this yourself/) });
    expect(await applyFix({ root: m.root, open: m.open, person: m.qa, env: m.env, home: m.home, run }, "rm -rf /")).toMatchObject({ ok: false, text: "There is no check rm -rf /" });
  });

  it("Cursor: servers live in ~/.cursor/mcp.json, and a server that answered in a session counts as working", async () => {
    const m = machine(["cursor-agent"]);
    const run: AsyncRun = async (_c, args) => (args[0] === "status" ? { status: 0, out: "Logged in as iryna@example.com" } : { status: 0, out: "2026.10.14" });
    const o = { root: m.root, open: m.open, person: m.qa, env: m.env, home: m.home, run, assistant: "cursor" as const };
    const before = await readiness(o);
    expect(before.checks.find((c) => c.id === "mcp:figma")).toMatchObject({ ok: false, fix: "Add Figma" });
    expect(before.checks.find((c) => c.id === "engine")).toMatchObject({ ok: false, copy: expect.stringMatching(/install.sh cursor/) });
    expect(await applyFix(o, "mcp:figma")).toMatchObject({ ok: true });
    expect(JSON.parse(readFileSync(join(m.home, ".cursor/mcp.json"), "utf8"))).toEqual({ mcpServers: { figma: { url: "https://mcp.figma.com/mcp" } } });
    writeSeen(m.root, "cursor", "figma", { ok: true, at: "2026-10-16T10:00:00Z" });
    mkdirSync(join(m.root, ".agents/skills/sdd-specify"), { recursive: true });
    writeFileSync(join(m.root, ".agents/skills/sdd-specify/SKILL.md"), "x");
    const after = await readiness(o);
    expect(after.checks.find((c) => c.id === "mcp:figma")).toMatchObject({ ok: true, text: "Figma works in Cursor CLI" });
    expect(after.checks.find((c) => c.id === "engine")).toMatchObject({ ok: true });
  });
});
