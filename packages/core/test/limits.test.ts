import { describe, expect, it } from "vitest";
import { claudePermissions, LIMIT_PRESETS, limitFor, limitProblem, presetOf, type LimitRule } from "../src/limits-rules.ts";
import { limitFiles, limitsChange, loadLimits } from "../src/limits.ts";
import { memorySource } from "../src/index.ts";

const careful = LIMIT_PRESETS.careful;
const on = (what: LimitRule["do"], text: string, rules = careful.rules) => limitFor(rules, what, text)?.when;

describe("what a restriction covers", () => {
  it("a command by its start, in any part of a line, and never wins over ask", () => {
    expect(on("run", "git push origin main")).toBe("ask");
    expect(on("run", "git push --force origin main")).toBe("never");
    expect(on("run", "npm test && git push")).toBe("ask");
    expect(on("run", "git pushx")).toBeUndefined();
    expect(on("run", "npm test")).toBeUndefined();
  });
  it("a file by name at any depth, or from the top of the repository", () => {
    expect(on("read", ".env")).toBe("never");
    expect(on("read", "apps/web/.env")).toBe("never");
    expect(on("read", ".env.example")).toBeUndefined();
    expect(on("read", "deploy/secrets/db.txt")).toBe("never");
    expect(on("change", "hub/cli.js")).toBe("never");
    expect(on("change", "docs/features/x/hub/feature.yaml")).toBeUndefined();
  });
  it("a site by its host", () => {
    const rules: LimitRule[] = [{ do: "open", which: "*.example.com", when: "never" }];
    expect(on("open", "https://docs.example.com/a?b", rules)).toBe("never");
    expect(on("open", "example.org", rules)).toBeUndefined();
    expect(on("open", "https://anything.dev")).toBe("ask");
  });
  it("refuses what the assistants' files could not hold", () => {
    expect(limitProblem({ do: "run", which: 'echo "x")' })).toMatch(/quotes/);
    expect(limitProblem({ do: "open", which: "https://example.com" })).toMatch(/example.com/);
    expect(limitProblem({ do: "change", which: "migrations/**" })).toBeUndefined();
  });
  it("knows its presets", () => {
    for (const k of ["none", "open", "careful", "strict"] as const) expect(presetOf(LIMIT_PRESETS[k])).toBe(k);
    expect(presetOf({ rules: careful.rules.slice(1), no_skip: true })).toBeUndefined();
  });
});

describe("the assistants' files", () => {
  it("writes Claude Code's rules in its own syntax", () => {
    const p = claudePermissions({ rules: [{ do: "read", which: ".env", when: "never" }, { do: "change", which: "migrations/**", when: "never" }, { do: "run", which: "npm publish *", when: "ask" }, { do: "open", which: "*", when: "ask" }], no_skip: true });
    expect(p).toEqual({ deny: ["Read(.env)", "Edit(/migrations/**)"], ask: ["Bash(npm publish *)", "WebFetch"], disableBypassPermissionsMode: "disable" });
  });
  it("keeps what the team wrote, takes out only its own rules later, and writes nothing twice", () => {
    const disk: Record<string, string> = { ".claude/settings.json": JSON.stringify({ model: "x", permissions: { allow: ["Bash(ls *)"], deny: ["Read(.env)", "Bash(rm *)"] } }) };
    const apply = (l: Parameters<typeof limitFiles>[1]) => {
      const r = limitFiles((p) => disk[p], l, { codex: true }).files;
      for (const [p, t] of Object.entries(r)) t === null ? delete disk[p] : (disk[p] = t);
      return Object.keys(r).sort();
    };
    expect(apply(careful)).toEqual([".claude/hub-limits.json", ".claude/settings.json", ".codex/rules/hub.rules"]);
    const s = JSON.parse(disk[".claude/settings.json"]!);
    expect(s.model).toBe("x");
    expect(s.permissions.allow).toEqual(["Bash(ls *)"]);
    expect(s.permissions.deny).toContain("Bash(git push --force *)");
    expect(disk[".codex/rules/hub.rules"]).toContain('pattern = ["git","push","--force"],\n    decision = "forbidden"');
    expect(apply(careful)).toEqual([]);
    apply({ rules: [] });
    expect(JSON.parse(disk[".claude/settings.json"]!)).toEqual({ model: "x", permissions: { allow: ["Bash(ls *)"], deny: ["Read(.env)", "Bash(rm *)"] } });
    expect(Object.keys(disk)).toEqual([".claude/settings.json"]);
  });
  it("leaves a settings file it cannot read, and says so", () => {
    const r = limitFiles((p) => (p === ".claude/settings.json" ? "{ // mine" : undefined), careful, { codex: false });
    expect(r.problem).toMatch(/not valid JSON/);
    expect(r.files).toEqual({});
  });
});

describe("the files the site writes", () => {
  it("one rule on a line, read back as it was; the project's switch is not a team's", () => {
    const c = limitsChange(memorySource({}), { ...careful });
    if (typeof c === "string") throw new Error(c);
    expect(c.path).toBe(".hub/limits.yaml");
    expect(c.next).toContain("  - { do: run, which: git push --force, when: never }\n");
    const t = limitsChange(memorySource({}), { team: "web", rules: [{ do: "run", which: "npm publish", when: "never", why: "Only the pipeline publishes" }], no_skip: true });
    if (typeof t === "string") throw new Error(t);
    expect(t.next).not.toContain("no_skip");
    const l = loadLimits(memorySource({ [c.path]: c.next!, [t.path]: t.next! }), ["web", "ios"]);
    expect(presetOf(l.project)).toBe("careful");
    expect(l.teams).toEqual({ web: [{ do: "run", which: "npm publish", when: "never", why: "Only the pipeline publishes" }] });
    expect(l.issues).toEqual([]);
    expect(limitsChange(memorySource({ [c.path]: c.next! }), { ...careful })).toBe("Nothing to change");
    expect(limitsChange(memorySource({}), { rules: [{ do: "open", which: "https://x", when: "never" }] })).toMatch(/example.com/);
  });
});
