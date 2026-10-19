import { describe, expect, it } from "vitest";
import { base, dir } from "@sdlc-hub/fixtures";
import { analyzeEdit, composeEdit, contentHash, editableText, editScope, idBlocks, loadProject, memoryHistory, memorySource, rechecksFor, replaceSectionBody, sectionBody, wordingOffered, type EditInput, type FeatureState } from "../src/index.ts";

const slug = "order-notes";
const F = dir(slug);
const SPEC = `---
feature: order-notes
---
# Order notes

### US-01: Add a note
As staff I add a note to an order.

### AC-01 (US-01) — happy path
**Given** an order **When** staff adds a note **Then** it is saved.

### AC-02 (US-01) — empty text
**Given** an empty text **Then** it is refused.

## Open questions

- [ ] How long can a note be? — owner: olena.k — due: before \`api\`

## Test plan

- AC-01: one unit test
- AC-02: one unit test
`;
const FLOWS = "# Flows\n\nThe note flow covers AC-01.\n";
const PLAN = "# Test plan\n\nCases for AC-02.\n";
const at = "2026-10-08T10:00:00Z";

const files = (over: Record<string, string> = {}) => ({
  ...base(),
  [`${F}/spec.md`]: SPEC,
  [`${F}/.size`]: "M\n",
  [`${F}/.route`]: "full\n",
  [`${F}/ux-flows.md`]: FLOWS,
  [`${F}/test-plan.md`]: PLAN,
  [`${F}/screens.md`]: "# Screens\n\n### SCR-01 Note panel\nShows AC-01.\n",
  [`${F}/sad.md`]: "---\nfeature_size: M\n---\n# Design\n",
  [`${F}/contracts/openapi.yaml`]: "openapi: 3.1.0\n",
  [`${F}/hub/feature.yaml`]: `title: Order notes\nowner: olena.k\n`,
  [`${F}/hub/signoffs.yaml`]: `- { step: clarify, user: olena.k, at: ${at}, file: ${F}/spec.md, hash: "${contentHash(SPEC)}", decision: pass }\n`,
  ...over,
});

/** The state the analysis reads: the steps done so far, the teams and the open rechecks. */
const state = (done: string[], over: Partial<FeatureState> = {}): FeatureState =>
  ({ slug, current: "screens", steps: done.map((id) => ({ id, role: "po", status: "done" })), teams: [], rechecks: [], ...over }) as unknown as FeatureState;

function input(user: string, path: string, edit: (t: string) => string, o: { files?: Record<string, string>; state?: FeatureState } = {}): EditInput {
  const specs = memorySource(o.files ?? files());
  const project = loadProject(specs).value!;
  const scope = editScope(project, specs, slug, path, user);
  const text = specs.read(`${F}/${path}`)!;
  return { project, specs, state: o.state ?? state(["specify", "clarify", "ux-flows", "plan-tests"]), slug, path, user, scope, base: text, next: composeEdit(text, scope, edit(editableText(text, scope))) };
}

const blocks = (i: EditInput) => analyzeEdit(i).findings.filter((f) => f.level === "block").map((f) => f.text);
const warnings = (i: EditInput) => analyzeEdit(i).findings.filter((f) => f.level === "warn").map((f) => f.text);

describe("who may edit which document on the site", () => {
  const specs = memorySource(files());
  const project = loadProject(specs).value!;
  const scope = (user: string, path: string) => editScope(project, specs, slug, path, user, "po");

  it("gives each owner their whole document, by the role rules hub-guard uses", () => {
    expect(scope("olena.k", "spec.md")).toEqual({ kind: "file" });
    expect(scope("daria.l", "ux-flows.md")).toEqual({ kind: "file" });
    expect(scope("iryna.s", "test-plan.md")).toEqual({ kind: "file" });
    expect(scope("taras.m", "sad.md")).toEqual({ kind: "file" });
    expect(scope("nazar.t", "screens.md")).toEqual({ kind: "file" });
  });

  it("gives QA only the spec's test plan, and nothing when the spec has none yet", () => {
    expect(scope("iryna.s", "spec.md")).toEqual({ kind: "section", heading: "## Test plan" });
    const without = memorySource(files({ [`${F}/spec.md`]: SPEC.replace(/## Test plan[\s\S]*$/, "") }));
    expect(editScope(project, without, slug, "spec.md", "iryna.s")).toMatchObject({ kind: "none", why: expect.stringMatching(/no such section yet/) });
  });

  it("says why not: another role keeps it, one field only, or it changes elsewhere", () => {
    expect(scope("daria.l", "spec.md")).toMatchObject({ kind: "none", why: expect.stringMatching(/the PO keeps this document/) });
    expect(scope("petro.v", "sad.md")).toMatchObject({ kind: "none" });
    expect(scope("olena.k", "sad.md")).toMatchObject({ kind: "none", why: expect.stringMatching(/one field/) });
    expect(scope("olena.k", ".size")).toMatchObject({ kind: "none", why: expect.stringMatching(/classify-size/) });
    expect(scope("nazar.t", "contracts/openapi.yaml")).toMatchObject({ kind: "none", why: expect.stringMatching(/api stage/) });
    expect(scope("iryna.s", "hub/bugs/BUG-0001.md")).toMatchObject({ kind: "none", why: expect.stringMatching(/QA tab/) });
    expect(scope("maksym.d", "hub/feature.yaml")).toMatchObject({ kind: "none", why: expect.stringMatching(/Edit details/) });
  });
});

describe("one section of a document", () => {
  it("reads and writes back the body under a heading, leaving the rest byte for byte", () => {
    const body = sectionBody(SPEC, "## Test plan")!;
    expect(body).toBe("- AC-01: one unit test\n- AC-02: one unit test\n");
    expect(replaceSectionBody(SPEC, "## Test plan", body)).toBe(SPEC);
    expect(replaceSectionBody(SPEC, "## Open questions", sectionBody(SPEC, "## Open questions")!)).toBe(SPEC);
    const next = replaceSectionBody(SPEC, "## Open questions", "- [x] Up to 500 characters");
    expect(next).toContain("## Open questions\n\n- [x] Up to 500 characters\n\n## Test plan");
    expect(next.replace(/## Open questions[\s\S]*?## Test plan/, "")).toBe(SPEC.replace(/## Open questions[\s\S]*?## Test plan/, ""));
  });

  it("handles a heading at the end of a file with no line break", () => {
    expect(replaceSectionBody("# A\n\n## Test plan", "## Test plan", "- one")).toBe("# A\n\n## Test plan\n- one\n");
    expect(() => replaceSectionBody("# A\n", "## Test plan", "x")).toThrow(/no section/);
  });
});

describe("what an edit would do, before it is saved", () => {
  it("lets the PO reword a criterion, shows it before and after, and asks for their word that the meaning stays", () => {
    const i = input("olena.k", "spec.md", (t) => t.replace("it is refused.", "it is refused with a message."));
    const a = analyzeEdit(i);
    expect(a.findings.filter((f) => f.level === "block")).toEqual([]);
    expect(a.ids).toEqual([{ id: "AC-02", before: "AC-02 (US-01) — empty text Given an empty text Then it is refused.", after: "AC-02 (US-01) — empty text Given an empty text Then it is refused with a message." }]);
    expect(a.wordingRequired).toBe(true);
    expect(a.step).toBe("clarify");
    // clarify approved this spec: it goes stale, and the PO may sign it again in the same save.
    expect(a.stale).toEqual([{ step: "clarify", signers: ["olena.k"], resign: true }]);
    // The test plan names AC-02, the flows do not.
    expect(a.marks).toEqual([{ step: "plan-tests", file: "test-plan.md", ids: ["AC-02"], covered: true }]);
    expect(wordingOffered(a)).toBe(true);
  });

  it("refuses a new, a removed or a twice-defined criterion: that goes through the assistant", () => {
    expect(blocks(input("olena.k", "spec.md", (t) => t.replace("## Open questions", "### AC-03 (US-01) — limit\n**Then** at most 500.\n\n## Open questions")))).toEqual([expect.stringMatching(/^AC-03 is new\. .*run clarify in the assistant/)]);
    expect(blocks(input("olena.k", "spec.md", (t) => t.replace(/### AC-02[\s\S]*?(?=## Open)/, "")))).toEqual([expect.stringMatching(/^AC-02 is gone/)]);
    expect(blocks(input("olena.k", "spec.md", (t) => t.replace("### AC-02 (US-01) — empty text", "### AC-01 (US-01) — empty text")))).toContainEqual(expect.stringMatching(/AC-01 is defined twice/));
  });

  it("refuses what hub-guard would refuse, with the rule's reason", () => {
    const i = input("olena.k", "spec.md", (t) => t);
    expect(blocks({ ...i, user: "daria.l", next: i.base.replace("happy path", "main path") })).toEqual([expect.stringMatching(/^hub-guard: No role of daria.l/)]);
  });

  it("lets QA change the spec's test plan only, without touching a criterion; the PO's clarify goes stale", () => {
    const i = input("iryna.s", "spec.md", (t) => t.replace("- AC-02: one unit test", "- AC-02: one unit test and one end-to-end test"));
    const a = analyzeEdit(i);
    expect(i.next).toBe(SPEC.replace("- AC-02: one unit test", "- AC-02: one unit test and one end-to-end test"));
    expect(a.findings).toEqual([]);
    expect(a.ids).toEqual([]);
    expect(a.wordingRequired).toBe(false);
    expect(a.step).toBe("plan-tests");
    expect(a.stale).toEqual([{ step: "clarify", signers: ["olena.k"], resign: false }]);
    expect(a.marks).toEqual([]);
  });

  it("keeps the sections the engine reads as evidence, and warns about others that go", () => {
    expect(blocks(input("olena.k", "spec.md", (t) => t.replace("## Test plan", "## Tests")))).toEqual([expect.stringMatching(/"## Test plan" is gone: the hub reads it as the evidence that plan-tests is done/)]);
    expect(warnings(input("daria.l", "ux-flows.md", (t) => t.replace("# Flows", "# User flows")))).toContainEqual(expect.stringMatching(/"# Flows" is gone or renamed/));
  });

  it("keeps the front matter valid", () => {
    expect(blocks(input("olena.k", "spec.md", (t) => t.replace("feature: order-notes", "feature: [order")))).toEqual([expect.stringMatching(/not valid YAML/)]);
    expect(blocks(input("olena.k", "spec.md", (t) => t.replace(/^---[\s\S]*?---\n/, "")))).toEqual([expect.stringMatching(/front matter .* is gone/)]);
  });

  it("warns about a criterion or screen named that nothing defines, and an open question removed by hand", () => {
    expect(warnings(input("daria.l", "ux-flows.md", (t) => t.replace("AC-01.", "AC-01 and AC-09.")))).toEqual([expect.stringMatching(/AC-09 is named here, but the spec does not define it/)]);
    expect(warnings(input("olena.k", "spec.md", (t) => t.replace(/- \[ \] How long[^\n]*\n/, "")))).toEqual([expect.stringMatching(/Open question 1 .* is gone\. .*Answer…/)]);
    expect(warnings(input("olena.k", "spec.md", (t) => t.replace("- [ ] How long", "- [x] How long")))).toEqual([expect.stringMatching(/ticked without an answer/)]);
  });

  it("marks the screens after the flows change, covered when the designer owns them", () => {
    const a = analyzeEdit(input("daria.l", "ux-flows.md", (t) => t.replace("covers", "handles"), { state: state(["specify", "clarify", "ux-flows", "screens"]) }));
    expect(a.marks).toEqual([{ step: "screens", file: "screens.md", ids: [], covered: true }]);
    expect(a.wordingRequired).toBe(false);
    expect(wordingOffered(a)).toBe(true);
  });

  it("does not cover the documents when an earlier change of the spec still waits for them", () => {
    const st = state(["specify", "clarify", "ux-flows", "plan-tests"], { rechecks: [{ step: "ux-flows", file: `${F}/ux-flows.md`, because: [{ file: `${F}/spec.md`, ids: ["AC-01"], at }] }] });
    const a = analyzeEdit(input("olena.k", "spec.md", (t) => t.replace("it is refused.", "it is refused with a message."), { state: st }));
    expect(a.earlier).toBe(true);
    expect(a.marks).toEqual([{ step: "plan-tests", file: "test-plan.md", ids: ["AC-02"], covered: false }]);
  });

  it("marks nothing once the release is under way, and says when the document changed since it was opened", () => {
    const i = input("olena.k", "spec.md", (t) => t.replace("it is refused.", "it is refused with a message."), { state: state(["specify", "clarify", "ux-flows", "plan-tests"], { current: "released" }) });
    expect(analyzeEdit(i).marks).toEqual([]);
    const moved = memorySource(files({ [`${F}/spec.md`]: SPEC.replace("# Order notes", "# Order notes (v2)") }));
    expect(analyzeEdit({ ...i, specs: moved }).findings).toContainEqual(expect.objectContaining({ level: "warn", text: expect.stringMatching(/changed since you opened it/) }));
  });

  it("finds nothing to do when nothing changed", () => {
    expect(analyzeEdit(input("olena.k", "spec.md", (t) => t))).toMatchObject({ changed: false, findings: [], stale: [], marks: [] });
  });
});

describe("a criterion named again under the test plan", () => {
  it("does not extend its definition, so a change of the plan changes no criterion", () => {
    expect(idBlocks(SPEC).get("AC-01")).toBe("### AC-01 (US-01) — happy path **Given** an order **When** staff adds a note **Then** it is saved.");
  });
});

describe("a confirmation against the file as it is now", () => {
  it("covers a change that lands after it was dated, as when both merge together", () => {
    const T0 = "2026-10-01T09:00:00Z", T1 = "2026-10-02T09:00:00Z", T2 = "2026-10-03T09:00:00Z";
    const changed = SPEC.replace("it is refused.", "it is refused with a message.");
    const history = memoryHistory([
      { at: T0, files: { [`${F}/spec.md`]: SPEC } },
      { at: T1, files: { [`${F}/test-plan.md`]: PLAN } },
      { at: T2, files: { [`${F}/spec.md`]: changed } },
    ]);
    const specs = { ...memorySource({ [`${F}/spec.md`]: changed, [`${F}/test-plan.md`]: PLAN }), history };
    const run = (signoffs: Parameters<typeof rechecksFor>[0]["signoffs"]) => rechecksFor({ specs, slug, done: new Set(["plan-tests"]), signoffs, teams: [], teamOf: () => undefined });
    expect(run([]).map((r) => r.step)).toEqual(["plan-tests"]);
    // Dated before the change landed (saved in the same merge request), against the new text: it covers it.
    expect(run([{ step: "clarify", user: "olena.k", at: "2026-10-02T12:00:00Z", file: `${F}/spec.md`, hash: contentHash(changed), decision: "confirm" }])).toEqual([]);
    expect(run([{ step: "plan-tests", user: "iryna.s", at: "2026-10-02T12:00:00Z", file: `${F}/spec.md`, hash: contentHash(changed), decision: "confirm" }])).toEqual([]);
    // Against an older text, dated before the change: it does not.
    expect(run([{ step: "clarify", user: "olena.k", at: "2026-10-02T12:00:00Z", file: `${F}/spec.md`, hash: contentHash(SPEC), decision: "confirm" }]).map((r) => r.step)).toEqual(["plan-tests"]);
  });
});
