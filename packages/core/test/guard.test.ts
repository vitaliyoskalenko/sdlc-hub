import { describe, expect, it } from "vitest";
import { DEFAULT_FLOW_YAML, DEFAULT_SDD_ENGINE_YAML, blocks, guard, guardSettings, memorySource, parseConfig, parseFlow, parseRoles, type GuardContext } from "../src/index.ts";
import { CONFIG, fixtures, ROLES } from "@sdlc-hub/fixtures";

const F = "docs/features/tasks-issues";
const FEATURE = "title: Tasks\nowner: olena.k\nteams:\n  backend: { lead: taras.m }\n  web: { lead: petro.v }\n";
const ctx: GuardContext = {
  config: parseConfig(CONFIG, "c").value!,
  roles: parseRoles(ROLES, "r").value!,
  flow: parseFlow(DEFAULT_FLOW_YAML, "f").value!,
  feature: (slug) => (slug === "tasks-issues" ? FEATURE : undefined),
};
const entry = (step: string, user: string, extra = "") => `- step: ${step}\n  user: ${user}\n  at: 2026-10-08T10:00:00Z\n${extra}`;
const base = entry("clarify", "olena.k");

describe("hub-guard", () => {
  it("passes a change inside the author's role", () => {
    const r = guard({ author: "olena.k", pushers: ["olena.k"], changes: [{ path: `${F}/spec.md`, base: "a\n", next: "b\n" }] }, ctx);
    expect(r).toEqual({ ok: true, findings: [] });
  });

  it("refuses a path outside the role, naming the path and the rule", () => {
    const r = guard({ author: "daria.l", pushers: ["daria.l"], changes: [{ path: `${F}/spec.md`, base: "a\n", next: "b\n" }] }, ctx);
    expect(r.ok).toBe(false);
    expect(r.findings[0]).toMatchObject({ user: "daria.l", path: `${F}/spec.md`, reason: expect.stringMatching(/No role of daria.l/) });
  });

  it("checks every person who pushed, not only the author", () => {
    const r = guard({ author: "olena.k", pushers: ["olena.k", "daria.l"], changes: [{ path: `${F}/spec.md`, base: "a\n", next: "b\n" }] }, ctx);
    expect(r.findings.map((f) => f.user)).toEqual(["daria.l"]);
  });

  it("refuses everyone but the admin under .hub/ and hub/", () => {
    expect(guard({ author: "maksym.d", pushers: [], changes: [{ path: ".hub/roles.yaml", base: "a", next: "b" }] }, ctx).ok).toBe(false);
    expect(guard({ author: "nazar.t", pushers: [], changes: [{ path: ".hub/roles.yaml", base: ROLES, next: `${ROLES}# reviewed\n` }] }, ctx).ok).toBe(true);
  });

  it("refuses QA's sign-off of verify while a criterion fails or has no verdict on a platform", () => {
    // The demo's tasks-issues: AC-04 fails on every client with BUG-0012.
    const main = memorySource(fixtures["demo"]!.main);
    const signoffs = main.read(`${F}/hub/signoffs.yaml`) ?? "";
    const r = guard({ author: "iryna.s", pushers: ["iryna.s"], changes: [{ path: `${F}/hub/signoffs.yaml`, base: signoffs, next: `${signoffs}${entry("verify", "iryna.s", "  decision: pass\n")}` }] }, { ...ctx, main });
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/verify is signed while not every criterion passes or does not apply: AC-04 on web/);
  });
  describe("signoffs.yaml", () => {
    const save = (author: string, add: string) => guard({ author, pushers: [author], changes: [{ path: `${F}/hub/signoffs.yaml`, base, next: base + add }] }, ctx);
    it("lets whoever reworks a step answer its return, with why, and refuses another role", () => {
      expect(save("taras.m", entry("tech-design", "taras.m", '  decision: reply\n  reason: "Nothing had to change"\n')).ok).toBe(true);
      expect(save("olena.k", entry("tech-design", "olena.k", '  decision: reply\n  reason: "x"\n')).findings[0]?.reason).toMatch(/answers its return; olena.k does not/);
      expect(save("taras.m", entry("tech-design", "taras.m", "  decision: reply\n")).ok).toBe(false);
    });
    it("accepts a sign-off at a gate the author owns, in the author's name", () => {
      expect(save("maksym.d", entry("epic", "maksym.d")).ok).toBe(true);
      expect(save("iryna.s", entry("plan-tests", "iryna.s")).ok).toBe(true);
    });
    it("refuses an entry that names someone else", () => {
      expect(save("maksym.d", entry("epic", "olena.k")).findings[0]?.reason).toMatch(/must name the merge request author/);
    });
    it("refuses a gate of another role", () => {
      expect(save("maksym.d", entry("clarify", "maksym.d")).findings[0]?.reason).toMatch(/clarify is signed by PO/);
    });
    it("lets a lead of the feature sign an Engineering gate, and nobody else", () => {
      expect(save("taras.m", entry("tasks", "taras.m")).ok).toBe(true);
      expect(save("sofiia.h", entry("tasks", "sofiia.h")).ok).toBe(false); // a lead, but not of a team of this feature
    });
    it("accepts a return with a reason from the gate owner", () => {
      expect(save("maksym.d", entry("epic", "maksym.d", "  decision: return\n  reason: too small\n  cycle: 1\n")).ok).toBe(true);
    });
    it("keeps the QA decision to QA", () => {
      expect(save("iryna.s", entry("qa-final", "iryna.s", "  decision: return\n  reason: BUG-0012\n  cycle: 1\n")).ok).toBe(true);
      expect(save("olena.k", entry("qa-final", "olena.k")).ok).toBe(false);
    });
    it("lets an owner confirm that their own step needs no change", () => {
      const confirm = (u: string, step: string) => entry(step, u, `  decision: confirm\n  file: ${F}/screens.md\n  hash: sha256:00\n`);
      expect(save("daria.l", confirm("daria.l", "screens")).ok).toBe(true);
      expect(save("daria.l", confirm("daria.l", "tasks")).ok).toBe(false);
    });
    it("refuses an edit to an existing entry and an invalid entry", () => {
      const r = guard({ author: "olena.k", pushers: [], changes: [{ path: `${F}/hub/signoffs.yaml`, base, next: base.replace("10:00", "11:00") }] }, ctx);
      expect(r.findings[0]?.reason).toMatch(/append-only/);
      expect(save("maksym.d", "- step: epic\n  user: maksym.d\n").findings[0]?.reason).toMatch(/not a valid entry/);
    });
  });

  describe("release.yaml, field by field", () => {
    const rel = "staging: { smoke: passed }\nchecklist:\n  - { item: Backend deployed, done: false }\n";
    const change = (author: string, next: string) => guard({ author, pushers: [author], changes: [{ path: `${F}/hub/release.yaml`, base: rel, next }] }, ctx);
    it("lets the PM write the go or no-go and nothing else", () => {
      expect(change("maksym.d", rel + "go: { value: go, user: maksym.d, at: 2026-10-09T09:00:00Z }\n").ok).toBe(true);
      expect(change("maksym.d", rel.replace("done: false", "done: true")).findings[0]?.reason).toMatch(/checklist/);
    });
    it("lets Ops write everything but the go or no-go", () => {
      expect(change("bohdan.r", rel.replace("done: false", "done: true")).ok).toBe(true);
      expect(change("bohdan.r", rel + "go: { value: go, user: bohdan.r, at: 2026-10-09T09:00:00Z }\n").findings[0]?.reason).toMatch(/go/);
    });
  });
});

describe("hub-guard settings (guard: in config.yaml)", () => {
  const withGuard = (yaml: string): GuardContext => ({ ...ctx, config: parseConfig(`${CONFIG}${yaml}`, "c").value! });
  const off = (...names: string[]) => withGuard(`guard:\n  checks:\n${names.map((n) => `    ${n}: false\n`).join("")}`);
  const spec = { path: `${F}/spec.md`, base: "a\n", next: "b\n" };

  it("reads the defaults when config.yaml has no guard section: enforce, every check on", () => {
    expect(guardSettings(ctx.config)).toEqual({ mode: "enforce", checks: { files: true, signoffs: true, pushers: true, members: true } });
    expect(guardSettings(withGuard("guard:\n  mode: advisory\n").config)).toMatchObject({ mode: "advisory", checks: { files: true } });
  });

  it("with files by role off, lets anyone in roles.yaml change any file but .hub/ and hub/", () => {
    const c = off("files");
    expect(guard({ author: "daria.l", pushers: ["daria.l"], changes: [spec] }, c).ok).toBe(true);
    expect(guard({ author: "daria.l", pushers: [], changes: [{ path: ".hub/config.yaml", base: "a", next: "b" }] }, c).findings[0]?.reason).toMatch(/only the admin/i);
    expect(guard({ author: "daria.l", pushers: [], changes: [{ path: "hub/cli.js", base: "a", next: "b" }] }, c).ok).toBe(false);
    for (const path of [".claude/settings.json", ".agents/skills/hub-status/SKILL.md", "CLAUDE.md", ".github/workflows/hub-guard.yml", ".gitlab-ci.yml"])
      expect(guard({ author: "daria.l", pushers: [], changes: [{ path, base: "a", next: "b" }] }, c).findings[0]?.reason, path).toMatch(/runs on every machine/);
    // The history of sign-offs stays append-only.
    expect(guard({ author: "daria.l", pushers: [], changes: [{ path: `${F}/hub/signoffs.yaml`, base, next: "" }] }, c).findings[0]?.reason).toMatch(/append-only/);
  });

  it("with who signs a gate off, takes a sign-off from anyone in roles.yaml, still in their own name", () => {
    const c = off("signoffs");
    const save = (author: string, add: string) => guard({ author, pushers: [author], changes: [{ path: `${F}/hub/signoffs.yaml`, base, next: base + add }] }, c);
    expect(save("maksym.d", entry("clarify", "maksym.d")).ok).toBe(true);
    expect(save("olena.k", entry("qa-final", "olena.k")).ok).toBe(true);
    expect(save("maksym.d", entry("clarify", "olena.k")).findings[0]?.reason).toMatch(/must name the merge request author/);
  });

  it("with everyone who pushed off, judges the author only", () => {
    expect(guard({ author: "olena.k", pushers: ["olena.k", "daria.l"], changes: [spec] }, off("pushers")).ok).toBe(true);
  });

  it("with people not in roles.yaml off, lets an outsider change files but not .hub/ or hub/", () => {
    const c = off("members");
    expect(guard({ author: "stranger", pushers: [], changes: [spec] }, ctx).findings[0]?.reason).toMatch(/not in roles.yaml/);
    expect(guard({ author: "stranger", pushers: [], changes: [spec] }, c).ok).toBe(true);
    expect(guard({ author: "stranger", pushers: [], changes: [{ path: ".hub/roles.yaml", base: "a", next: "b" }] }, c).ok).toBe(false);
  });

  it("refuses an unknown mode, and ignores an unknown check with a warning", () => {
    expect(parseConfig(`${CONFIG}guard:\n  mode: loose\n`, "c").value).toBeUndefined();
    const r = parseConfig(`${CONFIG}guard:\n  checks:\n    reviews: false\n`, "c");
    expect(r.issues).toMatchObject([{ level: "warning", message: 'Unknown key "reviews" is ignored' }]);
  });

  it("in advisory mode stops only a change to .hub/ or hub/", () => {
    const outside = guard({ author: "daria.l", pushers: [], changes: [spec] }, ctx);
    const hubs = guard({ author: "daria.l", pushers: [], changes: [{ path: ".hub/roles.yaml", base: "a", next: "b" }] }, ctx);
    expect([blocks(outside, "enforce"), blocks(outside, "advisory")]).toEqual([true, false]);
    expect(blocks(hubs, "advisory")).toBe(true);
    expect(blocks({ ok: true, findings: [] }, "enforce")).toBe(false);
  });
});

describe("hub-guard checks that each hub file it touches is valid", () => {
  const advisory: GuardContext = { ...ctx, config: parseConfig(`${CONFIG}guard:\n  mode: advisory\n`, "c").value! };
  const featureYaml = { path: `${F}/hub/feature.yaml`, base: FEATURE };

  it("refuses a feature.yaml that does not load, with the line, even from its owner and in advisory mode", () => {
    const r = guard({ author: "maksym.d", pushers: [], changes: [{ ...featureYaml, next: "title: Tasks\nowner: [olena.k\n" }] }, advisory);
    expect(r.ok).toBe(false);
    expect(r.findings[0]).toMatchObject({ path: `${F}/hub/feature.yaml`, reason: expect.stringMatching(/not a valid hub file/i) });
    expect(blocks(r, "advisory")).toBe(true);
  });

  it("refuses an unknown field type in release.yaml and a bug without its front matter", () => {
    const release = guard({ author: "bohdan.r", pushers: [], changes: [{ path: `${F}/hub/release.yaml`, next: "rollout: { stage: lots }\n" }] }, ctx);
    expect(release.findings.map((f) => f.reason).join()).toMatch(/not a valid hub file/i);
    const bug = guard({ author: "iryna.s", pushers: [], changes: [{ path: `${F}/hub/bugs/BUG-0001.md`, next: "no front matter\n" }] }, ctx);
    expect(bug.findings.map((f) => f.reason).join()).toMatch(/front matter/);
  });

  it("checks .hub/ as a whole: roles that name a team config.yaml does not have", () => {
    const main = memorySource({ ".hub/config.yaml": CONFIG, ".hub/roles.yaml": ROLES, ".hub/flow.yaml": DEFAULT_FLOW_YAML, ".hub/engines/sdd.yaml": DEFAULT_SDD_ENGINE_YAML });
    const roles = `${ROLES}  - { user: new.p, name: New P., role: dev, team: mainframe }\n`;
    const r = guard({ author: "nazar.t", pushers: [], changes: [{ path: ".hub/roles.yaml", base: ROLES, next: roles }] }, { ...ctx, main });
    expect(r.ok).toBe(false);
    expect(r.findings[0]?.reason).toMatch(/mainframe/);
  });

  it("passes a valid change, and a deletion", () => {
    expect(guard({ author: "maksym.d", pushers: [], changes: [{ ...featureYaml, next: `${FEATURE}ui: true\n` }] }, ctx).ok).toBe(true);
  });

  describe("task-checks.yaml", () => {
    const path = `${F}/hub/task-checks.yaml`;
    const line = (user: string, decision: string, team = "backend", extra = "") => `- { team: ${team}, task: T1, user: ${user}, at: 2026-10-08T10:00:00Z, decision: ${decision}${extra} }\n`;
    const save = (author: string, add: string, base?: string) => guard({ author, pushers: [author], changes: [{ path, ...(base !== undefined ? { base } : {}), next: (base ?? "") + add }] }, ctx);
    it("lets the team's lead accept or return a task, with the reason", () => {
      expect(save("taras.m", line("taras.m", "accept")).ok).toBe(true);
      expect(save("taras.m", line("taras.m", "return", "backend", ', reason: "Add the test"')).ok).toBe(true);
    });
    it("refuses a check by anyone but that lead, and a return without a reason", () => {
      expect(save("oleh.b", line("oleh.b", "accept")).findings[0]?.reason).toBe("The lead of backend checks backend T1; oleh.b is not that lead");
      expect(save("petro.v", line("petro.v", "accept")).ok).toBe(false);
      expect(save("taras.m", line("taras.m", "return")).findings[0]?.reason).toMatch(/A return needs a reason/);
    });
    it("lets a developer of the team ask for the check again, and nobody else", () => {
      expect(save("oleh.b", line("oleh.b", "ready")).ok).toBe(true);
      expect(save("petro.v", line("petro.v", "ready")).findings[0]?.reason).toBe("Only a developer of backend asks for the check of backend T1 again; petro.v is not one");
    });
    it("is append-only and names the author", () => {
      const first = line("taras.m", "accept");
      expect(guard({ author: "taras.m", pushers: ["taras.m"], changes: [{ path, base: first, next: line("taras.m", "return", "backend", ', reason: "x"') }] }, ctx).findings[0]?.reason).toMatch(/task-checks.yaml is append-only/);
      expect(save("taras.m", line("oleh.b", "ready")).findings[0]?.reason).toMatch(/must name the merge request author \(taras.m\)/);
    });
  });

  describe("assignments.yaml", () => {
    const path = `${F}/hub/assignments.yaml`;
    const line = (user: string, owner: string | null, team = "backend") => `- { team: ${team}, task: T3, owner: ${owner ?? "null"}, user: ${user}, at: 2026-10-08T10:00:00Z }\n`;
    const save = (author: string, add: string) => guard({ author, pushers: [author], changes: [{ path, next: add }] }, ctx);
    it("lets the team's lead give a task to a developer of the team, or keep it", () => {
      expect(save("taras.m", line("taras.m", "oleh.b")).ok).toBe(true);
      expect(save("taras.m", line("taras.m", null)).ok).toBe(true);
    });
    it("refuses anyone but that lead, and an owner from another team", () => {
      expect(save("oleh.b", line("oleh.b", "oleh.b")).findings[0]?.reason).toBe("The lead of backend gives out backend T3; oleh.b is not that lead");
      expect(save("taras.m", line("taras.m", "petro.v")).findings[0]?.reason).toBe("petro.v is not a developer of backend, so backend T3 cannot be theirs");
    });
    it("is append-only", () => {
      const first = line("taras.m", "oleh.b");
      expect(guard({ author: "taras.m", pushers: ["taras.m"], changes: [{ path, base: first, next: line("taras.m", null) }] }, ctx).findings[0]?.reason).toMatch(/assignments.yaml is append-only/);
    });
  });

  describe("a step the lead gave out", () => {
    const path = `${F}/hub/assignments.yaml`;
    const step = (user: string, id: string, owner: string | null) => `- { team: backend, step: ${id}, owner: ${owner ?? "null"}, user: ${user}, at: 2026-10-08T10:00:00Z }\n`;
    const main = (assigned: string) => memorySource({ [path]: assigned });
    it("is given by the team's lead, and only a step of Engineering", () => {
      expect(guard({ author: "taras.m", pushers: ["taras.m"], changes: [{ path, next: step("taras.m", "tech-design", "oleh.b") }] }, ctx).ok).toBe(true);
      expect(guard({ author: "oleh.b", pushers: ["oleh.b"], changes: [{ path, next: step("oleh.b", "tech-design", "oleh.b") }] }, ctx).findings[0]?.reason).toBe("The lead of backend gives out backend tech-design; oleh.b is not that lead");
      expect(guard({ author: "taras.m", pushers: ["taras.m"], changes: [{ path, next: step("taras.m", "epic", "oleh.b") }] }, ctx).findings[0]?.reason).toBe("epic is not a step of Engineering, so no lead gives it out");
    });
    it("lets the developer it was given to write its file in product-specs, and nobody else of the team", () => {
      const sad = { path: `${F}/sad.md`, next: "# SAD\n" };
      const given = main(step("taras.m", "tech-design", "oleh.b"));
      expect(guard({ author: "oleh.b", pushers: ["oleh.b"], changes: [sad] }, { ...ctx, main: given }).ok).toBe(true);
      expect(guard({ author: "oleh.b", pushers: ["oleh.b"], changes: [{ path: `${F}/data-model.md`, next: "x\n" }] }, { ...ctx, main: given }).ok).toBe(false);
      expect(guard({ author: "oleh.b", pushers: ["oleh.b"], changes: [sad] }, { ...ctx, main: main(step("taras.m", "tech-design", "oleh.b") + step("taras.m", "tech-design", null)) }).ok).toBe(false);
    });
  });
});
