// The activity of one feature: who did what, when, newest first. Nothing is written for it. The sign-offs, stage
// events and test runs carry their own times; the rest is read from the commits of main (the hub writes their titles)
// and from how each team's snapshot changed on hub-state.

import { parseBugFile, parseEventsJsonl, parseSignoffs, parseTeamSnapshot, parseTestRun } from "./files.ts";
import type { TeamSnapshot } from "./schema/feature.ts";
import type { ProjectView, Project } from "./detect.ts";
import type { Commit } from "./source.ts";
import { stepName } from "./notify.ts";
import { teamReleases } from "./team-releases.ts";

export type ActivityKind = "decision" | "work" | "test" | "release";

export interface Activity {
  at: string;
  kind: ActivityKind;
  /** The person, or none for a pipeline. */
  user?: string;
  team?: string;
  /** What they did, after their name: "signed off Check". */
  text: string;
  /** The reason, the bug's title, the list of verdicts. */
  more?: string;
  url?: string;
  tone?: "ok" | "bad";
}

const day = 86_400_000;
const near = (a: string, b: string, ms: number) => Math.abs(Date.parse(a) - Date.parse(b)) <= ms;
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** A commit of the hub in words, by its title; undefined for what another record says already. */
function said(c: Commit, slug: string, step: (id: string) => boolean, bugTitle: (id: string) => string | undefined, team: (id: string) => string): Omit<Activity, "at" | "user"> | undefined {
  const s = c.subject;
  const cut = (prefix: string) => (s.startsWith(prefix) ? s.slice(prefix.length).trim() : undefined);
  const of = ` of ${slug}`;
  if (new RegExp(`^(Sign off|Return) [a-z-]+ of ${slug}$`).test(s)) return undefined;
  const bug = cut(`Bug in ${slug}:`);
  if (bug !== undefined) return { kind: "test", text: "reported a bug", more: bug, tone: "bad" };
  const edit = /^(BUG-\d+) in (\S+): (.*)$/.exec(s);
  if (edit) {
    const status = /status (\w+)/.exec(edit[3]!)?.[1];
    const title = bugTitle(edit[1]!);
    const what = status === "fixing" ? "started to fix" : status === "retest" ? "fixed" : status === "closed" ? "closed" : status === "open" ? "opened again" : "changed";
    return { kind: "test", text: `${what} ${edit[1]}${status === "retest" ? ", QA checks it again" : ""}`, ...(title ? { more: title } : {}), ...(status === "closed" ? { tone: "ok" as const } : {}) };
  }
  const verdicts = cut(`Verdicts for ${slug}:`);
  if (verdicts !== undefined) {
    const all = verdicts.split(", ");
    const bad = all.filter((v) => /\bfail\b/.test(v)).length;
    return { kind: "test", text: `gave ${plural(all.length, "verdict")}${bad ? `, ${bad} failed` : ""}`, more: verdicts, ...(bad ? { tone: "bad" as const } : {}) };
  }
  const oneCase = cut(`Test case${of}:`);
  if (oneCase !== undefined) return { kind: "test", text: "added a test case", more: oneCase };
  const cases = /^(\d+) test cases of /.exec(s);
  if (cases) return { kind: "test", text: `added ${cases[1]} test cases` };
  const oldCase = /^(Change|Remove) the test case (TC-\d+)/.exec(s);
  if (oldCase) return { kind: "test", text: `${oldCase[1] === "Change" ? "changed" : "removed"} the test case ${oldCase[2]}` };
  const rel = cut(`Release${of}:`);
  if (rel !== undefined) {
    if (rel === "go") return { kind: "decision", text: "gave the go for the release", tone: "ok" };
    if (/^no-?go/.test(rel)) return { kind: "decision", text: "said no to the release", tone: "bad" };
    const smoke = /^staging smoke (passed|failed)$/.exec(rel)?.[1];
    if (smoke) return { kind: "release", text: `checked staging: ${smoke}`, tone: smoke === "passed" ? "ok" : "bad" };
    return { kind: "release", text: `updated the release: ${rel}` };
  }
  const contract = /^Contract of \S+ from (\S+)/.exec(s);
  if (contract) return { kind: "work", team: contract[1]!, text: "published the API contract" };
  const task = /^(Accept|Return|Check again) (\S+) (\S+) of /.exec(s);
  if (task) return { kind: "decision", team: task[2]!, text: task[1] === "Accept" ? `accepted ${task[3]}` : task[1] === "Return" ? `returned ${task[3]}` : `asked to check ${task[3]} again`, ...(task[1] === "Return" ? { tone: "bad" as const } : {}) };
  const give = /^Give (\S+) (\S+) of \S+ to (.+)$/.exec(s);
  if (give) return { kind: "work", team: give[1]!, text: `gave ${give[2]} to ${give[3]}` };
  const giveStep = /^Give (\S+) of \S+ \((\S+)\) to (.+)$/.exec(s);
  if (giveStep) return { kind: "work", team: giveStep[2]!, text: `gave ${stepName(giveStep[1]!)} to ${giveStep[3]}` };
  const build = /^Build (.+) of (\S+) for /.exec(s);
  if (build) return { kind: "test", team: build[2]!, text: `added the build ${build[1]} to test` };
  const doc = /^Edit (\S+) of \S+?( \(wording\))?$/.exec(s);
  if (doc) return { kind: "work", text: `edited ${doc[1]}`, ...(doc[2] ? { more: "Only the wording" } : {}) };
  const answer = /^Answer open question (\S+) of /.exec(s);
  if (answer) return { kind: "decision", text: `answered question ${answer[1]}` };
  const back = /^Answer the return of (\S+) of /.exec(s);
  if (back) return { kind: "decision", text: `answered the return of ${stepName(back[1]!)}` };
  const holds = /^Confirm (\S+) of \S+ still holds$/.exec(s);
  if (holds) return { kind: "decision", text: `confirmed that ${stepName(holds[1]!)} still holds` };
  if (s === `Details${of}`) return { kind: "work", text: "changed the feature's details" };
  if (s === `Validation report${of}`) return { kind: "work", text: "validated the documents" };
  if (s.startsWith(`Token estimate${of}`)) return { kind: "work", text: "estimated the tokens", more: s.slice(`Token estimate${of}:`.length).trim() };
  if (s.endsWith(of) && step(s.slice(0, -of.length))) return { kind: "work", text: `saved ${stepName(s.slice(0, -of.length))}` };
  const release = /^Release (\S+): (.*)$/.exec(s);
  if (release) {
    const pct = /^rollout (\d+)%$/.exec(release[2]!)?.[1];
    const t = release[1]!.split("-")[0]!;
    return { kind: "release", team: t, text: release[2] === "new release" ? `made the release ${release[1]}` : pct ? `released ${team(t)} to ${pct}%` : release[2] === "sent to the store" ? `sent ${team(t)} to the store` : `changed the release ${release[1]}`, ...(pct === "100" ? { tone: "ok" as const } : {}) };
  }
  // A change made by hand. One that touches many features at once is no news of this one.
  if (new Set(c.files.flatMap((f) => /^docs\/features\/([^/]+)\//.exec(f)?.[1] ?? [])).size > 3) return undefined;
  return { kind: "work", text: s.replace(of, "").replace(` in ${slug}`, "") };
}

/** What changed from one snapshot of a team to the next. */
function moved(was: TeamSnapshot | undefined, now: TeamSnapshot): Omit<Activity, "at" | "user" | "team">[] {
  const out: Omit<Activity, "at" | "user" | "team">[] = [];
  const before = new Map((was?.tracker ?? []).map((r) => [r.id, r.status]));
  const rows = now.tracker ?? [];
  if (rows.length && !before.size) out.push({ kind: "work", text: `split the work into ${plural(rows.length, "task")}` });
  for (const [status, verb] of [["done", "finished"], ["in_progress", "started"], ["blocked", "is blocked on"]] as const) {
    const ids = rows.filter((r) => r.status === status && before.get(r.id) !== status).map((r) => r.id);
    if (ids.length) out.push({ kind: "work", text: `${verb} ${ids.join(", ")}`, ...(ids.length === 1 && rows.find((r) => r.id === ids[0])?.title ? { more: rows.find((r) => r.id === ids[0])!.title! } : {}), ...(status === "blocked" ? { tone: "bad" as const } : {}) });
  }
  if (now.review && (now.review.file !== was?.review?.file || now.review.verdict !== was?.review?.verdict)) out.push(now.review.verdict === "PASS" ? { kind: "decision", text: "passed the code review", tone: "ok" } : { kind: "decision", text: "asked for changes in the code review", tone: "bad" });
  if (now.mr && (now.mr.iid !== was?.mr?.iid || now.mr.state !== was?.mr?.state)) out.push({ kind: "work", text: now.mr.state === "merged" ? "merged the code" : now.mr.state === "opened" ? "opened the code for merge" : "closed the merge of the code", ...(now.mr.url ? { url: now.mr.url } : {}), ...(now.mr.state === "merged" ? { tone: "ok" as const } : {}) });
  return out;
}

export function activityOf(project: Pick<Project, "config" | "flow">, view: ProjectView, slug: string): Activity[] {
  const dir = `docs/features/${slug}`;
  const out: Activity[] = [];
  const step = (id: string) => project.flow.steps.some((s) => s.id === id);
  const team = (id: string) => project.config.teams.find((t) => t.id === id)?.name ?? project.config.qa?.find((g) => g.id === id)?.name.replace(/^/, "QA ") ?? id;

  for (const e of parseSignoffs(view.specs.read(`${dir}/hub/signoffs.yaml`) ?? "[]", "signoffs.yaml").value ?? [])
    out.push({ at: e.at, kind: "decision", user: e.user, text: `${e.decision === "return" ? "returned" : "signed off"} ${stepName(e.step)}`, ...(e.reason ? { more: e.reason } : {}), tone: e.decision === "return" ? "bad" : "ok" });

  const log = `features/${slug}/events.jsonl`;
  const events = parseEventsJsonl(view.hubState?.read(log) ?? "", log).value ?? [];
  for (const e of events) {
    // A return is in the sign-offs, with its reason.
    if (e.event === "returned") continue;
    const user = view.hubState?.author?.(`${log}#L${e.line}`);
    out.push({ at: e.at, kind: "work", ...(user ? { user } : {}), text: `${e.event} ${step(e.step) ? stepName(e.step) : `the ${e.step}`}` });
  }

  const bugTitle = (id: string) => parseBugFile(view.specs.read(`${dir}/hub/bugs/${id}.md`) ?? "", id).value?.front.title;
  const releases = teamReleases(view.specs).filter((r) => r.features.includes(slug)).map((r) => `docs/releases/${r.id}.yaml`);
  for (const c of view.specs.commits?.([dir, ...releases]) ?? []) {
    const a = said(c, slug, step, bugTitle, team);
    // The stage event says it already, with the time the stage ended.
    if (!a || (a.text.startsWith("saved ") && events.some((e) => e.event === "finished" && a.text === `saved ${stepName(e.step)}` && near(e.at, c.at, day / 24)))) continue;
    out.push({ at: c.at, user: c.user, ...a });
  }

  const last = new Map<string, TeamSnapshot>();
  for (const v of view.hubState?.versions?.(`features/${slug}/teams`) ?? []) {
    const now = parseTeamSnapshot(v.text, v.path).value;
    if (!now) continue;
    for (const m of moved(last.get(now.team), now)) out.push({ at: v.at, ...(v.user === "hub-report" ? {} : { user: v.user }), team: now.team, ...m });
    last.set(now.team, now);
  }

  const runs = (view.hubState?.list(`features/${slug}/tests`) ?? []).flatMap((p) => parseTestRun(view.hubState!.read(p) ?? "", p).value ?? []).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const before = new Map<string, string>();
  for (const r of runs) {
    const counts = r.failed ? `${r.failed} of ${(r.passed ?? 0) + r.failed} failed` : r.result;
    const key = `${r.team}|${r.source}`;
    const again = before.get(key) === counts;
    before.set(key, counts);
    // A pipeline that says the same once more is no news.
    if (again && r.source === "ci") continue;
    out.push({ at: r.at, kind: "test", team: r.team, ...(r.user ? { user: r.user } : {}), text: r.source === "ci" ? `${team(r.team)} tests: ${counts}` : `ran ${team(r.team)} tests on their computer: ${counts}`, ...(r.url ? { url: r.url } : {}), tone: r.result === "failed" ? "bad" : "ok" });
  }
  // The clock of the demo stands in the past: its files were made after it.
  return out.filter((a) => Date.parse(a.at) <= Date.parse(view.now)).map((a, i) => ({ a, i })).sort((x, y) => Date.parse(y.a.at) - Date.parse(x.a.at) || y.i - x.i).map((x) => x.a);
}
