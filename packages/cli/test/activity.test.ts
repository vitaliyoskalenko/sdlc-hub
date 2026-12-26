import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { activityOf } from "@sdlc-hub/core";
import { fixtures, materialize } from "@sdlc-hub/fixtures";
import { openProject } from "@sdlc-hub/git";

const dir = mkdtempSync(join(tmpdir(), "hub-activity-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const { root } = materialize(fixtures["demo"]!, dir);
const slug = "tasks-issues";
let minute = 0;
/** One commit of a person, as the hub makes it: the title says what it is. */
function commit(user: string, title: string, path: string, edit: (text: string) => string) {
  const at = `2026-10-20T10:${String(minute++).padStart(2, "0")}:00Z`;
  let was = "";
  try {
    was = readFileSync(join(root, path), "utf8");
  } catch {
    /* a new file */
  }
  writeFileSync(join(root, path), edit(was));
  execFileSync("git", ["add", "-A"], { cwd: root });
  execFileSync("git", ["-c", `user.name=${user}`, "-c", `user.email=${user}@example.com`, "commit", "-qm", title], { cwd: root, env: { ...process.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at } });
}

describe("the activity of a feature", () => {
  it("says in words who did what, newest first, from git alone", () => {
    const F = `docs/features/${slug}`;
    const line = (t: string) => `${t}\n`;
    commit("iryna.s", `Bug in ${slug}: The badge is grey`, `${F}/hub/note.md`, line);
    commit("petro.v", `BUG-0012 in ${slug}: status retest`, `${F}/hub/note.md`, (t) => t + line("2"));
    commit("iryna.s", `Verdicts for ${slug}: AC-01 web pass, AC-02 web fail`, `${F}/hub/note.md`, (t) => t + line("3"));
    commit("maksym.d", `Release of ${slug}: go`, `${F}/hub/note.md`, (t) => t + line("4"));
    commit("olena.k", `Edit spec.md of ${slug} (wording)`, `${F}/spec.md`, (t) => t + line(""));
    commit("olena.k", `Sign off accept of ${slug}`, `${F}/hub/note.md`, (t) => t + line("5"));
    commit("nazar.t", "Change Settings", ".hub/config.yaml", (t) => t + line(""));
    const opened = openProject(root, { now: "2026-11-01T10:00:00Z" });
    const all = activityOf(opened.project!, opened.view, slug);
    const mine = all.filter((a) => a.at.startsWith("2026-10-20"));
    expect(mine.map((a) => [a.user, a.kind, a.text, a.more])).toEqual([
      ["olena.k", "work", "edited spec.md", "Only the wording"],
      ["maksym.d", "decision", "gave the go for the release", undefined],
      ["iryna.s", "test", "gave 2 verdicts, 1 failed", "AC-01 web pass, AC-02 web fail"],
      ["petro.v", "test", "fixed BUG-0012, QA checks it again", expect.any(String)],
      ["iryna.s", "test", "reported a bug", "The badge is grey"],
    ]);
    // The sign-offs come from their own file, with the reason of a return; the runs from hub-state.
    expect(all.find((a) => a.text.startsWith("returned "))).toMatchObject({ kind: "decision", tone: "bad", more: expect.any(String) });
    expect(all.some((a) => /^Web tests: |^ran Web tests/.test(a.text))).toBe(true);
    expect(all.map((a) => a.at)).toEqual([...all.map((a) => a.at)].sort((a, b) => Date.parse(b) - Date.parse(a)));
  });
  it("tells a team's tasks, review and merge from how its snapshot changed", () => {
    const opened = openProject(root, { now: "2026-11-01T10:00:00Z" });
    const base = JSON.parse(opened.view.hubState!.read(`features/${slug}/teams/web.json`)!) as Record<string, unknown>;
    const row = (id: string, status: string) => ({ id, title: `Task ${id}`, status, blocked_by: [] });
    const at = (n: number, more: object) => ({ path: `features/${slug}/teams/web.json`, at: `2026-10-21T10:0${n}:00Z`, user: "petro.v", text: JSON.stringify({ ...base, review: null, mr: null, ...more }) });
    const todo = [row("T1", "todo"), row("T2", "todo")];
    const done = [row("T1", "done"), row("T2", "done")];
    const mr = { iid: 7, url: "https://gl/7" };
    const versions = () => [
      at(1, { tracker: todo }),
      at(2, { tracker: [row("T1", "done"), row("T2", "in_progress")] }),
      at(3, { tracker: done, review: { file: "r1.md", verdict: "CHANGES REQUESTED" } }),
      at(4, { tracker: done, review: { file: "r2.md", verdict: "PASS" }, mr: { ...mr, state: "opened" } }),
      at(5, { tracker: done, review: { file: "r2.md", verdict: "PASS" }, mr: { ...mr, state: "merged" } }),
    ];
    const all = activityOf(opened.project!, { ...opened.view, hubState: { ...opened.view.hubState!, versions } }, slug).filter((a) => a.at.startsWith("2026-10-21"));
    expect(all.reverse().map((a) => a.text)).toEqual(["split the work into 2 tasks", "finished T1", "started T2", "finished T2", "asked for changes in the code review", "passed the code review", "opened the code for merge", "merged the code"]);
    expect(all.at(-1)).toMatchObject({ user: "petro.v", team: "web", url: "https://gl/7" });
  });
});
