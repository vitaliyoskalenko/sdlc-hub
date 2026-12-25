import { describe, expect, it } from "vitest";
import { base, fixtures } from "@sdlc-hub/fixtures";
import { detectFeature, guard, loadProject, memorySource, releasable, releasedBy, settingsChange, teamReleaseChange, teamReleases, type Change, type TeamReleaseEdit } from "../src/index.ts";

const F = "docs/features";
const at = "2026-12-25T10:00:00Z";
const go = "go: { value: go, user: maksym.d, at: 2026-12-24T09:00:00Z }\n";
const bug = (id: string, team: string, status: string, title: string) => `---\nid: ${id}\ntitle: ${title}\nteam: ${team}\nseverity: low\nstatus: ${status}\nfound_at: 2026-12-20T09:00:00Z\n---\n`;
const files: Record<string, string> = {
  ...base(),
  [`${F}/notes/hub/feature.yaml`]: "title: Order notes\nowner: olena.k\nteams:\n  web: { lead: petro.v }\n  ios: { lead: sofiia.h }\n",
  [`${F}/notes/hub/release.yaml`]: go,
  [`${F}/export/hub/feature.yaml`]: "title: Bulk export\nowner: olena.k\nteams:\n  web: { lead: petro.v }\n",
  // Out already, with a fix found after it.
  [`${F}/carts/hub/feature.yaml`]: "title: Saved carts\nowner: olena.k\nteams:\n  web: { lead: petro.v }\n",
  [`${F}/carts/hub/release.yaml`]: `${go}rollout: { stage: 100, at: 2026-12-01T09:00:00Z }\nwatch: { started: 2026-12-01T09:00:00Z, days: 7 }\n`,
  [`${F}/carts/hub/bugs/BUG-0009.md`]: bug("BUG-0009", "web", "closed", "The menu jumps"),
  [`${F}/carts/hub/bugs/BUG-0010.md`]: bug("BUG-0010", "web", "fixing", "The filter is lost"),
};
const project = loadProject(memorySource(files)).value!;
const change = (fs: Record<string, string>, id: string | null, edit: TeamReleaseEdit, user: string, when = at) => teamReleaseChange(memorySource(fs), project.config, project.roles, id, edit, user, when);
const put = (fs: Record<string, string>, c: Change) => ({ ...fs, [c.path]: c.next! });
const judge = (fs: Record<string, string>, author: string, c: Change) => guard({ author, pushers: [author], changes: [c] }, { ...project, feature: (s) => fs[`${F}/${s}/hub/feature.yaml`], main: memorySource(fs) }).findings.map((f) => f.reason);
const web = change(files, null, { kind: "create", team: "web", version: "v1.1.0", features: ["notes"], bugs: ["carts/BUG-0009"] }, "bohdan.r");
const made = put(files, web);
const read = (fs: Record<string, string>, id: string) => teamReleases(memorySource(fs)).find((r) => r.id === id)!;

describe("a release of one team", () => {
  it("is made by whoever releases the team: Ops for web and backend, the lead for the mobile apps", () => {
    expect(web.path).toBe("docs/releases/web-v1-1-0.yaml");
    expect(read(made, "web-v1-1-0").notes).toBe("New: Order notes\nFixed:\n• The menu jumps");
    expect(judge(files, "bohdan.r", web)).toEqual([]);
    expect(() => change(files, null, { kind: "create", team: "ios", version: "2.14.0", features: ["notes"], bugs: [] }, "bohdan.r")).toThrow(/released by sofiia.h/);
    const ios = change(files, null, { kind: "create", team: "ios", version: "2.14.0 (9)", features: ["notes"], bugs: [] }, "sofiia.h");
    expect(ios.path).toBe("docs/releases/ios-2-14-0-9.yaml");
    expect(judge(files, "sofiia.h", ios)).toEqual([]);
    expect(judge(files, "petro.v", web)[0]).toMatch(/web is released by bohdan.r; petro.v is not/);
    expect(judge(files, "iryna.s", web).length).toBeGreaterThan(0);
    const c = settingsChange(files[".hub/config.yaml"]!, { editTeam: { id: "web", released_by: "lead" } });
    if (typeof c === "string") throw new Error(c);
    const cfg = loadProject(memorySource({ ...files, ".hub/config.yaml": c.next! })).value!.config;
    expect(cfg.teams.map((t) => [t.id, releasedBy(t)])).toEqual(expect.arrayContaining([["web", "lead"], ["backend", "ops"], ["android", "lead"]]));
  });

  it("offers a feature at staging and a fix of a released feature, once", () => {
    const list = [{ slug: "notes", atStaging: true, released: false }, { slug: "export", atStaging: false, released: false }, { slug: "carts", atStaging: true, released: true }];
    expect(releasable(memorySource(files), "web", list).map((x) => x.id)).toEqual(["notes", "carts/BUG-0009"]);
    expect(releasable(memorySource(made), "web", list)).toEqual([]);
    expect(() => change(made, null, { kind: "create", team: "web", version: "v1.2.0", features: ["notes"], bugs: [] }, "bohdan.r")).toThrow(/in web-v1-1-0 already/);
    expect(() => change(files, null, { kind: "create", team: "web", version: "v1.2.0", features: ["carts"], bugs: [] }, "bohdan.r")).toThrow(/went out by itself/);
  });

  it("keeps the words people wrote when something is added or taken out", () => {
    const edited = put(made, change(made, "web-v1-1-0", { kind: "text", notes: "You can write a note on an order.\nFixed:\n• The menu jumps" }, "bohdan.r"));
    const more = put(edited, change(edited, "web-v1-1-0", { kind: "add", features: ["export"], bugs: [] }, "bohdan.r"));
    expect(read(more, "web-v1-1-0").notes).toBe("You can write a note on an order.\nFixed:\n• The menu jumps\nNew: Bulk export");
    const less = put(more, change(more, "web-v1-1-0", { kind: "take-out", item: "carts/BUG-0009" }, "bohdan.r"));
    expect(read(less, "web-v1-1-0").notes).toBe("You can write a note on an order.\nNew: Bulk export");
  });

  it("goes out only when every feature has the go and every bug is closed, and then its list stays", () => {
    const early = put(made, change(made, "web-v1-1-0", { kind: "add", features: ["export"], bugs: ["carts/BUG-0010"] }, "bohdan.r"));
    expect(() => change(early, "web-v1-1-0", { kind: "rollout", stage: 10 }, "bohdan.r")).toThrow(/Bulk export \(the PM's go\); The filter is lost \(QA closes the bug\)/);
    const forged = { path: "docs/releases/web-v1-1-0.yaml", base: early["docs/releases/web-v1-1-0.yaml"]!, next: `${early["docs/releases/web-v1-1-0.yaml"]}rollout: { stage: 10, at: ${at}, by: bohdan.r }\n` };
    expect(judge(early, "bohdan.r", forged)[0]).toMatch(/Not ready: Bulk export/);
    const out = put(made, change(made, "web-v1-1-0", { kind: "rollout", stage: 10 }, "bohdan.r"));
    expect(() => change(out, "web-v1-1-0", { kind: "add", features: ["export"], bugs: [] }, "bohdan.r")).toThrow(/already going out/);
    expect(() => change(out, "web-v1-1-0", { kind: "remove" }, "bohdan.r")).toThrow(/stays as a record/);
    expect(judge(out, "bohdan.r", { path: "docs/releases/web-v1-1-0.yaml", base: out["docs/releases/web-v1-1-0.yaml"]! })[0]).toMatch(/record/);
    expect(judge(made, "bohdan.r", change(made, "web-v1-1-0", { kind: "remove" }, "bohdan.r"))).toEqual([]);
  });
});

describe("a feature in team releases", () => {
  const demo = fixtures["demo"]!;
  const p = loadProject(memorySource(demo.main)).value!;
  const slug = "staff-permissions";
  const rel = (team: string, stage: number | null, when: string) => ({ [`docs/releases/${team}-v3.yaml`]: `schema_version: 1\nteam: ${team}\nversion: v3\ncreated: { by: bohdan.r, at: ${when} }\nfeatures: [${slug}]\nbugs: []\nnotes: ""\n${stage === null ? "" : `rollout: { stage: ${stage}, at: ${when}, by: bohdan.r }\n`}` });
  const detect = (extra: Record<string, string>, now = "2026-10-08T10:00:00Z") =>
    detectFeature(p, { specs: memorySource({ ...demo.main, [`${F}/${slug}/hub/release.yaml`]: "staging: { smoke: passed }\ngo: { value: go, user: maksym.d, at: 2026-09-05T09:00:00Z }\n", ...extra }), hubState: memorySource(demo.hubState ?? {}), now } as never, slug);
  const step = (s: ReturnType<typeof detect>) => s.steps.find((x) => x.id === "release")!;

  it("is out when every team is: until then the step says which team is where and waits on its releaser", () => {
    const one = detect({ ...rel("backend", 100, "2026-10-07T09:00:00Z"), ...rel("web", 10, "2026-10-08T09:00:00Z") });
    expect(one.current).toBe("release");
    expect(step(one)).toMatchObject({ status: "running", reason: "backend is live; web at 10%", waitingOn: ["bohdan.r"] });
    expect(one.watch).toBeUndefined();
    expect(step(detect(rel("backend", 100, "2026-10-07T09:00:00Z"))).reason).toBe("backend is live; web in no release yet");
  });
  it("is watched from the last team's 100%, and released after it", () => {
    const all = { ...rel("backend", 100, "2026-10-07T09:00:00Z"), ...rel("web", 100, "2026-10-08T09:00:00Z") };
    expect(detect(all).watch).toMatchObject({ from: "2026-10-08", days: 7 });
    expect(detect(all, "2026-10-16T10:00:00Z").current).toBe("released");
  });
});
