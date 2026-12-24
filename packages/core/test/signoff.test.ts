import { describe, expect, it } from "vitest";
import { base, dir, fixtures, SPEC } from "@sdlc-hub/fixtures";
import { answerQuestionChange, approvedFile, awaitsSignoff, bugChange, bugEditChange, contentHash, detectFeature, guard, loadProject, memorySource, parseBugFile, parseSignoffs, signoffChange } from "../src/index.ts";

const slug = "tasks-issues";
const F = dir(slug);
const files = { ...base(), [`${F}/spec.md`]: SPEC, [`${F}/.size`]: "M\n", [`${F}/.route`]: "full\n", [`${F}/screens.md`]: "# Screens\n", [`${F}/hub/feature.yaml`]: "title: T\nowner: olena.k\n" };
const specs = memorySource(files);
const project = loadProject(specs).value!;
const at = "2026-10-08T10:00:00Z";

describe("the file a sign-off approves", () => {
  it("is the step's own file in product-specs", () => {
    expect(approvedFile(project, specs, slug, "screens")).toBe(`${F}/screens.md`);
  });
  it("is the previous step's file when the gate is the step's only evidence (clarify approves spec.md)", () => {
    expect(approvedFile(project, specs, slug, "clarify")).toBe(`${F}/spec.md`);
  });
  it("is none for a step whose files live in the team repositories", () => {
    expect(approvedFile(project, specs, slug, "tasks")).toBeUndefined();
  });
});

describe("a sign-off from the site", () => {
  it("appends a pass with the approved file and its hash", () => {
    const c = signoffChange(project, specs, slug, "olena.k", { decision: "pass", step: "clarify" }, at);
    expect(c.path).toBe(`${F}/hub/signoffs.yaml`);
    expect(c.base).toBeUndefined();
    expect(parseSignoffs(c.next!, "s").value).toEqual([{ step: "clarify", user: "olena.k", at, file: `${F}/spec.md`, hash: contentHash(SPEC), decision: "pass" }]);
  });
  it("appends a return with its reason and the next cycle, keeping earlier entries byte for byte", () => {
    const first = signoffChange(project, specs, slug, "olena.k", { decision: "return", step: "clarify", reason: "AC-01 is vague" }, at);
    const later = memorySource({ ...files, [first.path]: first.next! });
    const second = signoffChange(project, later, slug, "olena.k", { decision: "return", step: "clarify", reason: "Still vague" }, "2026-10-09T10:00:00Z");
    expect(second.next!.startsWith(first.next!)).toBe(true);
    expect(parseSignoffs(second.next!, "s").value!.map((e) => [e.decision, e.cycle, e.reason])).toEqual([
      ["return", 1, "AC-01 is vague"],
      ["return", 2, "Still vague"],
    ]);
  });
  it("is a change the guard accepts from the gate owner and refuses from anyone else", () => {
    const ctx = { config: project.config, roles: project.roles, flow: project.flow, feature: (s: string) => specs.read(`docs/features/${s}/hub/feature.yaml`) };
    expect(guard({ author: "olena.k", pushers: [], changes: [signoffChange(project, specs, slug, "olena.k", { decision: "pass", step: "clarify" }, at)] }, ctx).ok).toBe(true);
    expect(guard({ author: "maksym.d", pushers: [], changes: [signoffChange(project, specs, slug, "maksym.d", { decision: "pass", step: "clarify" }, at)] }, ctx).ok).toBe(false);
  });
  it("records an owner's no change needed with the file they checked against, which the guard takes from the owner only", () => {
    const c = signoffChange(project, specs, slug, "daria.l", { decision: "confirm", step: "screens", file: `${F}/spec.md` }, at);
    expect(parseSignoffs(c.next!, "s").value).toEqual([{ step: "screens", user: "daria.l", at, file: `${F}/spec.md`, hash: contentHash(SPEC), decision: "confirm" }]);
    const ctx = { config: project.config, roles: project.roles, flow: project.flow, feature: (s: string) => specs.read(`docs/features/${s}/hub/feature.yaml`) };
    expect(guard({ author: "daria.l", pushers: [], changes: [c] }, ctx).ok).toBe(true);
    expect(guard({ author: "iryna.s", pushers: [], changes: [signoffChange(project, specs, slug, "iryna.s", { decision: "confirm", step: "screens", file: `${F}/spec.md` }, at)] }, ctx).ok).toBe(false);
    expect(() => signoffChange(project, specs, slug, "daria.l", { decision: "confirm", step: "screens", file: `${F}/nothing.md` }, at)).toThrow(/no /);
  });
  it("needs a reason for a return", () => {
    expect(() => signoffChange(project, specs, slug, "olena.k", { decision: "return", step: "clarify", reason: " " }, at)).toThrow(/reason/);
  });
});

describe("a gate that waits for its sign-off", () => {
  const { [`${F}/screens.md`]: _screens, ...early } = files;
  const view = { specs: memorySource(early), hubState: null, teamClone: () => null, now: at };
  it("is clarify once the spec is written, because the sign-off is its only evidence", () => {
    const state = detectFeature(project, view, slug);
    expect(awaitsSignoff(project, state, "clarify")).toBe(true);
    expect(awaitsSignoff(project, state, "specify")).toBe(false); // no gate
    expect(awaitsSignoff(project, state, "epic")).toBe(false); // epic waits for clarify first
  });
  it("is accept once the final check passed: the PO's sign-off and the PM's go are both people's records", () => {
    const f = fixtures["release-walk"]!;
    const signed = `${f.main["docs/features/gift-cards/hub/signoffs.yaml"]}- { step: verify, user: iryna.s, at: "2026-10-07T10:00:00Z" }\n- { step: qa-final, user: iryna.s, at: "2026-10-07T11:00:00Z" }\n`;
    const main = { ...f.main, "docs/features/gift-cards/hub/signoffs.yaml": signed, "docs/features/gift-cards/hub/release.yaml": "staging: { smoke: passed }\n" };
    const p = loadProject(memorySource(main)).value!;
    const st = detectFeature(p, { specs: memorySource(main), hubState: memorySource(f.hubState!), teamClone: () => null, now: f.now }, "gift-cards");
    expect(st.current).toBe("accept");
    expect(awaitsSignoff(p, st, "accept")).toBe(true);
  });
});

describe("a bug filed from the plugin", () => {
  const withBugs = memorySource({ ...files, [`${F}/hub/bugs/BUG-0012.md`]: "---\nid: BUG-0012\n---\n", "docs/features/other/hub/bugs/BUG-0041.md": "---\nid: BUG-0041\n---\n" });
  it("takes the next free number across all features and passes the guard for QA", () => {
    const c = bugChange(withBugs, slug, { title: "Counter does not go down", ac: "AC-01", platforms: ["web"], team: "web", severity: "high", body: "Close a task: the counter stays." }, "iryna.s", "verify");
    expect(c.path).toBe(`${F}/hub/bugs/BUG-0042.md`);
    const parsed = parseBugFile(c.next!, c.path);
    expect(parsed.issues).toEqual([]);
    expect(parsed.value!.front).toMatchObject({ id: "BUG-0042", status: "open", found_by: "iryna.s", found_in: "verify", team: "web", severity: "high" });
    const ctx = { config: project.config, roles: project.roles, flow: project.flow, feature: () => undefined };
    expect(guard({ author: "iryna.s", pushers: [], changes: [c] }, ctx).ok).toBe(true);
    expect(guard({ author: "olena.k", pushers: [], changes: [c] }, ctx).ok).toBe(false);
  });
  it("refuses a bug that would not be valid", () => {
    expect(() => bugChange(withBugs, slug, { title: "", team: "web", severity: "high" }, "iryna.s")).toThrow(/title/i);
    expect(() => bugChange(withBugs, slug, { title: "x", team: "nope", severity: "high" }, "iryna.s", undefined, ["web"])).toThrow(/team/i);
  });
});

describe("a bug changed on the site", () => {
  const bug = "---\nid: BUG-0012\ntitle: Task visible after access was revoked\nac: AC-04\nteam: backend\nseverity: high\nstatus: open\nfound_by: iryna.s\n---\nOpen an order.\n\nExpected: hidden.\n";
  const withBug = memorySource({ ...files, [`${F}/hub/bugs/BUG-0012.md`]: bug });
  const ctx = () => ({ config: project.config, roles: project.roles, flow: project.flow, feature: () => undefined });
  it("changes the fields asked for and nothing else", () => {
    const c = bugEditChange(withBug, slug, "BUG-0012", { status: "fixing" });
    expect(c.next).toBe(bug.replace("status: open", "status: fixing"));
  });
  it("lets the owning team change the status, and only QA the rest", () => {
    const status = bugEditChange(withBug, slug, "BUG-0012", { status: "retest" });
    expect(guard({ author: "taras.m", pushers: [], changes: [status] }, ctx()).ok).toBe(true);
    expect(guard({ author: "petro.v", pushers: [], changes: [status] }, ctx()).ok).toBe(false); // another team
    const severity = bugEditChange(withBug, slug, "BUG-0012", { severity: "medium" });
    expect(guard({ author: "taras.m", pushers: [], changes: [severity] }, ctx()).ok).toBe(false);
    expect(guard({ author: "iryna.s", pushers: [], changes: [severity] }, ctx()).ok).toBe(true);
  });
  it("keeps why a bug was rejected, until it is taken up again", () => {
    expect(() => bugEditChange(withBug, slug, "BUG-0012", { status: "rejected" })).toThrow(/Say why/);
    const c = bugEditChange(withBug, slug, "BUG-0012", { status: "rejected", reason: 'screens.md: "the row is dropped"\nand no AC needs it, $1' });
    expect(parseBugFile(c.next!, "b").value!.front).toMatchObject({ status: "rejected", reason: 'screens.md: "the row is dropped" and no AC needs it, $1' });
    expect(guard({ author: "taras.m", pushers: [], changes: [c] }, ctx()).ok).toBe(true);
    const again = bugEditChange(memorySource({ ...files, [c.path]: c.next! }), slug, "BUG-0012", { status: "open" });
    expect(again.next).toBe(bug);
  });
  it("refuses an unknown bug or value", () => {
    expect(() => bugEditChange(withBug, slug, "BUG-0099", { status: "closed" })).toThrow(/no bug BUG-0099/);
    expect(() => bugEditChange(withBug, slug, "BUG-0012", { status: "gone" as never })).toThrow();
  });
});

describe("the QA decision at the final check", () => {
  it("returns to verify with the reason and the bugs", () => {
    const c = signoffChange(project, specs, slug, "iryna.s", { decision: "return", step: "qa-final", reason: "BUG-0012 reproduces", bugs: ["BUG-0012"] }, at);
    expect(parseSignoffs(c.next!, "s").value!.at(-1)).toMatchObject({ step: "qa-final", decision: "return", reason: "BUG-0012 reproduces", bugs: ["BUG-0012"], cycle: 1 });
  });
});

describe("who answers a recheck", () => {
  it("is the step's role, or for an Engineering step the lead of its team; the team is told", async () => {
    const { recheckRole } = await import("../src/index.ts");
    const r = (step: string, team?: string) => ({ step, file: "x", ...(team ? { team } : {}), because: [] });
    expect(recheckRole(project, r("screens"), "daria.l")).toBe("owner");
    expect(recheckRole(project, r("screens"), "iryna.s")).toBeNull();
    // The contract is the contract team's: its lead answers.
    expect(recheckRole(project, r("api"), "taras.m")).toBe("owner");
    expect(recheckRole(project, r("api"), "petro.v")).toBeNull();
    expect(recheckRole(project, r("tasks", "web"), "petro.v")).toBe("owner");
  });
});

describe("answering an open question of the spec", () => {
  const QSPEC = "# Spec\n\n## 8. Open questions\n\n- [ ] Per product or per variant? — owner: olena.k (PO), due: before sdd:design\n- [ ] Who measures? — owner: olena.k (PO)\n";
  const specs = memorySource({ "docs/features/x/spec.md": QSPEC });
  it("closes that question on its own line, with the answer, and leaves the rest of the spec", () => {
    const c = answerQuestionChange(specs, "x", 1, "Per product,\n on its total stock");
    expect(c.next).toBe(QSPEC.replace("- [ ] Per product or per variant? — owner: olena.k (PO), due: before sdd:design", "- [x] Per product or per variant? — owner: olena.k (PO), due: before sdd:design — answer: Per product, on its total stock"));
  });
  it("refuses a question that is not there, answered already, or an empty answer", () => {
    expect(() => answerQuestionChange(specs, "x", 3, "y")).toThrow(/no open question 3/);
    expect(() => answerQuestionChange(memorySource({ "docs/features/x/spec.md": QSPEC.replace("- [ ] Who", "- [x] Who") }), "x", 2, "y")).toThrow(/answered already/);
    expect(() => answerQuestionChange(specs, "x", 1, "  ")).toThrow(/Write the answer/);
  });
});
