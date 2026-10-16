import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { fixtures, materialize } from "@sdlc-hub/fixtures";
import { openProject } from "@sdlc-hub/git";
import { clonesOf, teamRun } from "../src/team-run.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));

function demo() {
  const dir = mkdtempSync(join(tmpdir(), "hub-teamrun-"));
  temp.push(dir);
  const f = fixtures["demo"]!;
  const { root } = materialize(f, dir);
  // The web team's clone beside product-specs, as the setup script makes it.
  mkdirSync(join(dir, "web-admin"));
  execFileSync("git", ["init", "-q"], { cwd: join(dir, "web-admin") });
  return { root, open: () => openProject(root, { now: f.now }) };
}

describe("an engine stage in the person's clone of a team repository", () => {
  it("runs a stage the hub hands this person, in their team's clone, and records its start", () => {
    const { root, open } = demo();
    const events: unknown[] = [];
    const run = teamRun({ root, open, user: "petro.v", record: (slug, e) => events.push({ slug, ...e }), now: () => new Date("2026-10-16T10:00:00Z") });
    const r = run("claude", "/sdd:review order-notes-fix");
    expect(r).toMatchObject({ slug: "order-notes-fix", cwd: join(root, "..", "web-admin"), where: "Web's repository" });
    // review is running already: no second start.
    expect(events).toEqual([]);
  });

  it("refuses a stage that is not this person's, a product-specs stage, and anything that is not the engine's", () => {
    const { root, open } = demo();
    expect(teamRun({ root, open, user: "olena.k" })("claude", "/sdd:review order-notes-fix")).toMatchObject({ error: expect.stringMatching(/not yours to run now|does not hand/) });
    expect(teamRun({ root, open, user: "olena.k" })("claude", "/sdd:clarify returns-portal")).toEqual({ error: "clarify runs in product-specs: use the hub's command for it" });
    expect(teamRun({ root, open, user: "petro.v" })("claude", "/sdd:review nope")).toEqual({ error: "There is no feature nope" });
    expect(teamRun({ root, open, user: "petro.v" })("claude", "rm -rf /")).toBeUndefined();
    expect(teamRun({ root, open, user: "petro.v" })("codex", "/sdd:review order-notes-fix")).toBeUndefined();
  });

  it("lists which team repositories have a clone beside product-specs", () => {
    const { open } = demo();
    expect(clonesOf(open)()).toMatchObject({ web: true, backend: false, android: true });
  });
});
