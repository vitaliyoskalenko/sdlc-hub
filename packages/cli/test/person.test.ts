import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parsePersonState, type Person } from "@sdlc-hub/core";
import { fixtures, materialize } from "@sdlc-hub/fixtures";
import { hubUser } from "@sdlc-hub/git";
import { claudeLocalSettings, doctor, personSetup, print, runCommand, type Run } from "../src/person.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
// Keys go to a folder of the test, never to this machine's keychain.
const keys = mkdtempSync(join(tmpdir(), "hub-person-keys-"));
temp.push(keys);
beforeAll(() => void (process.env["HUB_KEYS_DIR"] = keys));
afterAll(() => void delete process.env["HUB_KEYS_DIR"]);
const git = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

/** A person's clone of the demo product-specs, with a bare remote; claude is recorded, git is real. */
function clone() {
  const dir = mkdtempSync(join(tmpdir(), "hub-person-"));
  temp.push(dir);
  const { root } = materialize(fixtures["demo"]!, dir);
  const remote = join(dir, "remote.git");
  git(dir, "clone", "-q", "--bare", root, remote);
  git(root, "remote", "add", "origin", "../remote.git");
  git(root, "fetch", "-q", "origin");
  const claude: string[] = [];
  const run: Run = (cmd, args, cwd) => (cmd === "claude" ? (claude.push(args.join(" ")), { status: 0, out: "" }) : runCommand(cmd, args, cwd));
  return { root, remote, run, claude };
}

describe("hub setup", () => {
  it("confirms the role on main, records who the checkout is, sets up Claude Code and tells the admin", async () => {
    const { root, remote, run, claude } = clone();
    const r = await personSetup({ pushOptions: () => [], root, user: "iryna.s", roles: ["qa"], assistant: "claude", run, now: () => new Date("2026-10-08T12:00:00Z") });
    expect(r.ok, print(r.lines)).toBe(true);
    expect(hubUser(root)).toBe("iryna.s");
    // The machine's usage key, proposed as .hub/keys/iryna.s/<machine>.pub on a branch of its own.
    const branch = git(remote, "branch", "--list", "hub/iryna.s/key-*").replace("*", "").trim();
    const file = git(remote, "diff", "--name-only", `main...${branch}`);
    expect(file).toMatch(/^\.hub\/keys\/iryna\.s\/[a-z0-9-]+\.pub$/);
    expect(git(remote, "show", `${branch}:${file}`)).toMatch(/^age1[a-z0-9]+$/);
    // The hub's plugin, the engine, then the MCP servers of QA's role: Claude Code has each, so none is added.
    expect(claude).toEqual([`plugin marketplace add ${root} --scope local`, "plugin install hub@product-specs --scope local", "plugin install sdd@sdd --scope local", "mcp get figma", "mcp get atlassian", "mcp get gitlab", "mcp get playwright"]);
    const local = JSON.parse(readFileSync(join(root, ".claude/settings.local.json"), "utf8"));
    expect(local.permissions.deny).toContain("Edit(.hub/**)");
    // Edit rules cover every tool that edits files; Claude Code warns that a Write rule never matches.
    expect((local.permissions.deny as string[]).filter((r) => r.startsWith("Write("))).toEqual([]);
    const state = parsePersonState(git(remote, "show", "hub-state:people/iryna.s.json"), "p");
    expect(state.value).toMatchObject({ user: "iryna.s", setup_at: "2026-10-08T12:00:00Z", assistant: "claude" });
    // Nothing to commit, even without a global ignore file: setup excludes its local files in the checkout itself.
    expect(git(root, "-c", "core.excludesFile=/dev/null", "status", "--porcelain")).toBe("");
  });
  it("replaces the Write rules an earlier setup wrote, keeping the person's own", () => {
    const old = JSON.stringify({ permissions: { deny: ["Edit(.hub/**)", "Write(.hub/**)", "Write(**/hub/signoffs.yaml)", "Read(.env)"] } });
    const deny = JSON.parse(claudeLocalSettings(old, { user: "iryna.s", name: "Iryna S.", roles: ["qa"] } as Person)).permissions.deny as string[];
    expect(deny).toEqual(["Read(.env)", "Edit(.hub/**)", "Edit(hub/**)", "Edit(.claude-plugin/**)", "Edit(**/hub/signoffs.yaml)"]);
  });
  it("is safe to run again", async () => {
    const { root, run } = clone();
    await personSetup({ pushOptions: () => [], root, user: "iryna.s", roles: ["qa"], assistant: "claude", run });
    const again = await personSetup({ pushOptions: () => [], root, user: "iryna.s", roles: ["qa"], assistant: "claude", run });
    expect(again.ok).toBe(true);
    const deny = JSON.parse(readFileSync(join(root, ".claude/settings.local.json"), "utf8")).permissions.deny as string[];
    expect(deny.length).toBe(new Set(deny).size);
  });
  it("stops when main does not give the person the roles the script names", async () => {
    const { root, run } = clone();
    const r = await personSetup({ pushOptions: () => [], root, user: "iryna.s", roles: ["admin"], assistant: "claude", run });
    expect(r.ok).toBe(false);
    expect(print(r.lines)).toContain('gives iryna.s the roles "qa", the script says "admin"');
    expect(hubUser(root)).toBeUndefined();
    expect((await personSetup({ pushOptions: () => [], root, user: "ghost", roles: ["qa"], assistant: "claude", run })).lines[0]!.text).toMatch(/not in .hub\/roles.yaml/);
  });
  it("gives the admin no local path rules, whatever other roles they hold, in any order", async () => {
    const { root, run } = clone();
    // In the demo the admin is the PM too.
    const r = await personSetup({ pushOptions: () => [], root, user: "nazar.t", roles: ["pm", "admin"], assistant: "claude", run });
    expect(r.ok).toBe(true);
    expect(JSON.parse(readFileSync(join(root, ".claude/settings.local.json"), "utf8")).permissions.deny).toEqual([]);
  });
});

describe("hub doctor", () => {
  it("on GitHub, warns when git has no token for saving from the site", () => {
    const { root, run } = clone();
    const config = join(root, ".hub/config.yaml");
    writeFileSync(config, readFileSync(config, "utf8").replace("provider: gitlab, host: gitlab.example.com", "provider: github, host: github.com"));
    expect(print(doctor(root, run, () => undefined).lines)).toContain("! git has no token for github.com, so the site cannot open pull requests for your saves");
    expect(print(doctor(root, run, () => "t").lines)).toContain("✓ git has a token for github.com");
  });

  it("passes after setup and says what is wrong before it", async () => {
    const { root, run } = clone();
    const before = doctor(root, run);
    expect(print(before.lines)).toContain("! Claude Code does not load the hub plugin here");
    await personSetup({ pushOptions: () => [], root, user: "iryna.s", roles: ["qa"], assistant: "claude", run });
    const after = doctor(root, run);
    expect(after.ok, print(after.lines)).toBe(true);
    expect(print(after.lines)).toContain("✓ You are Iryna S. (iryna.s), qa");
  });
});

describe("hub setup adds the MCP servers of the person's roles", () => {
  it("adds those missing from Claude Code for this checkout, and leaves those it has", async () => {
    const { root, run: real } = clone();
    const config = join(root, ".hub/config.yaml");
    writeFileSync(config, readFileSync(config, "utf8").replace(/^links:.*\n/m, "").replace(/^mcp:\n(?:  .*\n)*/m, "") + 'mcp:\n  figma: { url: "https://mcp.figma.com/mcp", roles: [qa] }\n  playwright: { command: npx, args: ["@playwright/mcp@latest"], roles: [qa] }\n  atlassian: { url: "https://mcp.atlassian.com/v1/mcp", roles: [po] }\n');
    git(root, "commit", "-qam", "mcp");
    git(root, "push", "-q", "origin", "HEAD:main");
    const claude: string[] = [];
    const run: Run = (cmd, args, cwd) => (cmd === "claude" ? (claude.push(args.join(" ")), { status: args.join(" ") === "mcp get figma" ? 0 : args[1] === "get" ? 1 : 0, out: "" }) : real(cmd, args, cwd));
    const r = await personSetup({ pushOptions: () => [], root, user: "iryna.s", roles: ["qa"], assistant: "claude", run });
    expect(claude).toContain("mcp add --scope local playwright -- npx @playwright/mcp@latest");
    expect(claude.some((c) => c.startsWith("mcp add") && c.includes("figma"))).toBe(false);
    expect(claude.some((c) => c.includes("atlassian"))).toBe(false);
    expect(print(r.lines)).toContain("✓ Added Playwright to Claude Code for your role. Sign in to it: In Claude Code, type /mcp");
  });

  it("writes Cursor's servers to ~/.cursor/mcp.json, keeping the person's own", async () => {
    const { root, run } = clone();
    const config = join(root, ".hub/config.yaml");
    writeFileSync(config, readFileSync(config, "utf8").replace(/^links:.*\n/m, "").replace(/^mcp:\n(?:  .*\n)*/m, "") + 'mcp:\n  figma: { url: "https://mcp.figma.com/mcp", roles: [qa] }\n');
    git(root, "commit", "-qam", "mcp");
    const home = mkdtempSync(join(tmpdir(), "hub-home-"));
    temp.push(home);
    execFileSync("mkdir", ["-p", join(home, ".cursor")]);
    writeFileSync(join(home, ".cursor/mcp.json"), '{ "mcpServers": { "mine": { "url": "https://mine" } } }');
    await personSetup({ pushOptions: () => [], root, user: "iryna.s", roles: ["qa"], assistant: "cursor", run, home });
    expect(JSON.parse(readFileSync(join(home, ".cursor/mcp.json"), "utf8")).mcpServers).toEqual({ mine: { url: "https://mine" }, figma: { url: "https://mcp.figma.com/mcp" } });
  });
});
