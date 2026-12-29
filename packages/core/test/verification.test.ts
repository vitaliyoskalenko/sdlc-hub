import { describe, expect, it } from "vitest";
import { fixtures, type Files } from "@sdlc-hub/fixtures";
import { checkChanges, detectFeature, guard, loadProject, memorySource, parseBugFile, platformsOf, readCriteria, verdictChange, verificationMatrix, type FileSource } from "../src/index.ts";

const f = fixtures["demo"]!;
const clones = new Map<string, FileSource>(Object.entries(f.teams ?? {}).map(([id, files]: [string, Files]) => [id, memorySource(files)]));
const view = (main: Files) => ({ specs: memorySource(main), hubState: f.hubState ? memorySource(f.hubState) : null, teamClone: (id: string) => clones.get(id) ?? null, now: f.now });
const project = loadProject(memorySource(f.main)).value!;
const slug = "tasks-issues";
const platforms = platformsOf(project.config, detectFeature(project, view(f.main), slug));
const at = "2026-10-08T10:00:00Z";

describe("the criteria of a spec", () => {
  it("are read in both list styles, as written by hand", () => {
    expect(readCriteria("## 5. Acceptance criteria\n\n- AC-01: The thing works.\n- **AC-02** Another.\n- [x] per AC-02, not a criterion\n")).toEqual([
      { id: "AC-01", text: "The thing works." },
      { id: "AC-02", text: "Another." },
    ]);
  });
});

describe("QA's verdicts", () => {
  it("are kept per criterion and client platform; the feature's backend is not a platform", () => {
    expect(platforms).toEqual(["web", "android", "ios"]);
    const m = verificationMatrix(memorySource(f.main), slug, platforms);
    expect(m.criteria.map((c) => c.id)).toEqual(["AC-01", "AC-02", "AC-03", "AC-04", "AC-05"]);
    expect(m.complete).toBe(false);
    // The demo's cycle 1: AC-04 fails on every client; AC-02 on iOS failed, then passed, and the newest counts.
    expect(m.open).toEqual(["AC-04 on web: fail", "AC-04 on android: fail", "AC-04 on ios: fail"]);
  });
  it("are appended, the newest per cell wins, and the matrix is complete when everything passes or does not apply", () => {
    const all = ["AC-01", "AC-02", "AC-03", "AC-04", "AC-05"].flatMap((ac) => platforms.map((platform) => ({ ac, platform, verdict: "pass" as const })));
    const first = verdictChange(memorySource(f.main), slug, platforms, [...all.slice(1), { ac: "AC-01", platform: "web", verdict: "fail", bugs: ["BUG-0013"] }], "iryna.s", at);
    let main = { ...f.main, [first.path]: first.next! };
    expect(verificationMatrix(memorySource(main), slug, platforms).open).toEqual(["AC-01 on web: fail"]);
    const retest = verdictChange(memorySource(main), slug, platforms, [{ ac: "AC-01", platform: "web", verdict: "pass" }], "iryna.s", "2026-10-09T10:00:00Z");
    expect(retest.next!.startsWith(first.next!)).toBe(true);
    main = { ...main, [retest.path]: retest.next! };
    expect(verificationMatrix(memorySource(main), slug, platforms).complete).toBe(true);
  });
  it("refuses an unknown criterion or platform, and a fail without its bug", () => {
    const change = (v: object) => () => verdictChange(memorySource(f.main), slug, platforms, [v as never], "iryna.s", at);
    expect(change({ ac: "AC-99", platform: "web", verdict: "pass" })).toThrow(/not a criterion/);
    expect(change({ ac: "AC-01", platform: "backend", verdict: "pass" })).toThrow(/not a platform/);
    expect(change({ ac: "AC-01", platform: "web", verdict: "fail" })).toThrow(/name the bug/);
    expect(change({ ac: "AC-01", platform: "web", verdict: "fail", bugs: ["BUG-0099"] })).toThrow(/BUG-0099 is not a bug of/);
  });
  describe("a pass older than a bug on the same criterion", () => {
    const S = `docs/features/${slug}/hub/signoffs.yaml`;
    const passAll = verdictChange(memorySource(f.main), slug, platforms, ["AC-01", "AC-02", "AC-03", "AC-04", "AC-05"].flatMap((ac) => platforms.map((platform) => ({ ac, platform, verdict: "pass" as const }))), "iryna.s", at);
    const passed: Files = { ...f.main, [passAll.path]: passAll.next! };
    const bug = (more = "", status = "closed") => ({ [`docs/features/${slug}/hub/bugs/BUG-0050.md`]: `---\nid: BUG-0050\ntitle: Counter is wrong\nac: AC-01\nplatforms: [web]\nteam: web\nseverity: high\nstatus: ${status}\n${more}---\n` });
    const matrix = (main: Files) => verificationMatrix(memorySource(main), slug, platforms);
    it("is checked again, on the bug's platforms only, until a newer verdict", () => {
      const main = { ...passed, ...bug("found_at: 2026-10-08T12:00:00Z\n") };
      expect(matrix(main).open).toEqual(["AC-01 on web: check again after BUG-0050"]);
      expect(matrix(main).recheck).toEqual({ "AC-01|web": ["BUG-0050"] });
      const again = verdictChange(memorySource(main), slug, platforms, [{ ac: "AC-01", platform: "web", verdict: "pass" }], "iryna.s", "2026-10-09T10:00:00Z");
      expect(matrix({ ...main, [again.path]: again.next! }).complete).toBe(true);
    });
    it("counts from a return that names the bug, for bugs filed without a time", () => {
      const ret = `${passed[S] ?? ""}- { step: accept, decision: return, user: olena.k, at: "2026-10-08T15:00:00Z", reason: "Wrong", bugs: [BUG-0050], cycle: 1 }\n`;
      expect(matrix({ ...passed, ...bug() }).complete).toBe(true);
      expect(matrix({ ...passed, ...bug(), [S]: ret }).open).toEqual(["AC-01 on web: check again after BUG-0050"]);
    });
    it("is answered by a verify signed after the bug, and asked again by a newer one", () => {
      const ret = `${passed[S] ?? ""}- { step: qa-final, decision: return, user: iryna.s, at: "2026-10-08T15:00:00Z", reason: "Wrong", bugs: [BUG-0050], cycle: 1 }\n`;
      const signed = `${ret}- { step: verify, user: iryna.s, at: "2026-10-08T18:00:00Z" }\n`;
      expect(matrix({ ...passed, ...bug(), [S]: signed }).complete).toBe(true);
      expect(matrix({ ...passed, ...bug("found_at: 2026-10-09T09:00:00Z\n"), [S]: signed }).open).toEqual(["AC-01 on web: check again after BUG-0050"]);
    });
    it("stays when the bug is older or was rejected", () => {
      expect(matrix({ ...passed, ...bug("found_at: 2026-10-08T09:00:00Z\n") }).complete).toBe(true);
      expect(matrix({ ...passed, ...bug("found_at: 2026-10-08T12:00:00Z\nreason: As designed\n", "rejected") }).complete).toBe(true);
    });
    it("keeps verify closed for the guard while a returned feature has an open bug, also with every cell passing", () => {
      const ret = `${passed[S] ?? ""}- { step: qa-final, decision: return, user: iryna.s, at: "2026-10-08T09:30:00Z", reason: "Breaks", cycle: 1 }\n`;
      const sign = (main: Files) => guard({ author: "iryna.s", pushers: [], changes: [{ path: S, base: main[S], next: `${main[S]}- { step: verify, user: iryna.s, at: "2026-10-08T16:00:00Z", decision: pass }\n` }] }, { config: project.config, roles: project.roles, flow: project.flow, feature: (s) => main[`docs/features/${s}/hub/feature.yaml`], main: memorySource(main) });
      const noBugs = Object.fromEntries(Object.entries(passed).filter(([p]) => !p.startsWith(`docs/features/${slug}/hub/bugs/`)));
      const open = sign({ ...noBugs, ...bug("found_at: 2026-10-08T09:00:00Z\n", "retest"), [S]: ret });
      expect(open.findings.map((x) => x.reason)).toEqual(["verify is signed while BUG-0050 is not closed yet: retest and close first, or reject with a reason"]);
      expect(sign({ ...noBugs, ...bug("found_at: 2026-10-08T09:00:00Z\n"), [S]: ret }).findings).toEqual([]);
    });
    it("starts a new cycle with each return to verify, from QA's final check or the PO's acceptance", () => {
      const cycle = (add: string) => detectFeature(project, view({ ...f.main, [S]: `${f.main[S] ?? ""}${add}` }), slug).cycle;
      const now = cycle("");
      expect(cycle(`- { step: accept, decision: return, user: olena.k, at: "2026-10-08T15:00:00Z", reason: "Wrong", cycle: 1 }\n`)).toBe(now + 1);
      expect(cycle(`- { step: tech-design, decision: return, user: taras.m, at: "2026-10-08T15:00:00Z", reason: "Wrong", cycle: 1 }\n`)).toBe(now);
    });
  });
  it("are QA's to write", () => {
    const c = verdictChange(memorySource(f.main), slug, platforms, [{ ac: "AC-01", platform: "web", verdict: "pass" }], "iryna.s", at);
    const ctx = { config: project.config, roles: project.roles, flow: project.flow, feature: () => undefined };
    expect(guard({ author: "iryna.s", pushers: [], changes: [c] }, ctx).ok).toBe(true);
    expect(guard({ author: "petro.v", pushers: [], changes: [c] }, ctx).ok).toBe(false);
  });
});

describe("one save of what QA checked, with its bugs", () => {
  const B = (id: string) => `docs/features/${slug}/hub/bugs/${id}.md`;
  const check = (main: Files, input: Parameters<typeof checkChanges>[4]) => Object.fromEntries(checkChanges(memorySource(main), project.config, slug, platforms, input, "iryna.s", at, "verify").map((c) => [c.path, c]));
  const status = (text: string) => parseBugFile(text, "b").value!.front.status;
  const pass = (platform: string) => ({ ac: "AC-04", platform, verdict: "pass" as const });
  it("a pass closes a fixed bug only when every platform of the bug passes", () => {
    const some = check(f.main, [pass("web")]);
    expect(Object.keys(some)).toEqual([`docs/features/${slug}/hub/verification.yaml`]);
    const all = check(f.main, [pass("web"), pass("android"), { ...pass("ios"), verdict: "na" as never }]);
    expect(status(all[B("BUG-0012")]!.next!)).toBe("closed");
    expect(all[B("BUG-0012")]!.base).toBe(f.main[B("BUG-0012")]);
    // BUG-0014 is on the same criterion, and its team still fixes it.
    expect(all[B("BUG-0014")]).toBeUndefined();
  });
  it("a fail opens a fixed bug again", () => {
    const c = check(f.main, [{ ac: "AC-04", platform: "web", verdict: "fail", bugs: ["BUG-0012"] }]);
    expect(status(c[B("BUG-0012")]!.next!)).toBe("open");
  });
  it("a fail files its new bug, each with its own number", () => {
    const newBug = { title: "The list is empty", severity: "high", team: "web" };
    const c = check(f.main, [{ ac: "AC-01", platform: "web", verdict: "fail", newBug }, { ac: "AC-03", platform: "android", verdict: "fail", newBug: { ...newBug, team: "android" } }]);
    const filed = Object.keys(c).filter((p) => p.includes("/bugs/"));
    expect(filed).toHaveLength(2);
    expect(parseBugFile(c[filed[0]!]!.next!, "b").value!.front).toMatchObject({ title: "The list is empty", ac: "AC-01", platforms: ["web"], found_in: "verify", status: "open" });
    const id = /BUG-\d+/.exec(filed[0]!)![0];
    expect(c[`docs/features/${slug}/hub/verification.yaml`]!.next).toContain(`ac: AC-01, platform: web, verdict: fail, bugs: [${id}]`);
    expect(guard({ author: "iryna.s", pushers: ["iryna.s"], changes: Object.values(c) }, { ...project, feature: (s) => f.main[`docs/features/${s}/hub/feature.yaml`], main: memorySource(f.main) }).findings).toEqual([]);
  });
});
