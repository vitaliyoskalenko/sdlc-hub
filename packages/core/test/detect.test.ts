import { platformsOf, verificationMatrix } from "../src/verification.ts";
import { describe, expect, it } from "vitest";
import { contentHash } from "../src/content/hash.ts";
import { detectFeature, listFeatures, loadProject, memorySource, type FileSource, type ProjectView } from "../src/index.ts";
import { fixtures } from "@sdlc-hub/fixtures";
import type { Files, Fixture } from "@sdlc-hub/fixtures";

function authorsFor(prefix: string, authors: Record<string, string> = {}): Record<string, string> {
  return Object.fromEntries(Object.entries(authors).flatMap(([k, v]) => (k.startsWith(prefix) ? [[k.slice(prefix.length), v]] : [])));
}

function viewOf(f: Fixture): ProjectView {
  const clones = new Map<string, FileSource>(Object.entries(f.teams ?? {}).map(([id, files]: [string, Files]) => [id, memorySource(files)]));
  return {
    specs: memorySource(f.main, authorsFor("main/", f.authors)),
    hubState: f.hubState ? memorySource(f.hubState, authorsFor("hub-state/", f.authors)) : null,
    teamClone: (id) => clones.get(id) ?? null,
    now: f.now,
  };
}

describe.each(Object.entries(fixtures))("fixture %s", (name, f) => {
  const view = viewOf(f);
  const project = loadProject(view.specs);

  it("loads the project without issues", () => {
    expect(project.issues).toEqual([]);
  });

  if (f.features) {
    it("finds the features", () => expect(listFeatures(view.specs)).toEqual(f.features));
  }

  for (const [slug, exp] of Object.entries(f.expected)) {
    describe(slug, () => {
      const state = () => detectFeature(project.value!, view, slug);

      it(`is at ${exp.current}`, () => expect(state().current).toBe(exp.current));

      it("has the expected status on every step", () => {
        const actual = Object.fromEntries(state().steps.map((s) => [s.id, s.status]));
        const wanted = Object.fromEntries(state().steps.map((s) => [s.id, exp.steps[s.id] ?? "todo"]));
        expect(actual).toEqual(wanted);
      });

      if (exp.by)
        it("names the person on each step", () => {
          const s = state();
          for (const [id, user] of Object.entries(exp.by!)) expect(s.steps.find((x) => x.id === id)?.by, id).toBe(user);
        });
      if (exp.waitingOn)
        it("names who each step waits for", () => {
          const s = state();
          for (const [id, users] of Object.entries(exp.waitingOn!)) expect(s.steps.find((x) => x.id === id)?.waitingOn, id).toEqual(users);
        });
      if (exp.reasons)
        it("gives the reasons", () => {
          const s = state();
          for (const [id, re] of Object.entries(exp.reasons!)) expect(s.steps.find((x) => x.id === id)?.reason, id).toMatch(re);
        });
      if (exp.sources)
        it("says where the evidence came from", () => {
          const s = state();
          for (const [id, src] of Object.entries(exp.sources!)) expect(s.steps.find((x) => x.id === id)?.source, id).toBe(src);
        });
      if (exp.teamSources)
        it("reads each team from the expected place", () => {
          expect(Object.fromEntries(state().teams.map((t) => [t.id, t.source]))).toEqual(exp.teamSources);
        });
      if (exp.stale)
        it("marks changed-since-sign-off", () => {
          expect(state().steps.filter((s) => s.stale).map((s) => s.id)).toEqual(exp.stale);
        });
      if (exp.cycle) it(`is in cycle ${exp.cycle}`, () => expect(state().cycle).toBe(exp.cycle));
      if (exp.blockingBugs) it("lists the blocking bugs", () => expect(state().blockingBugs).toEqual(exp.blockingBugs));
      if (exp.waits) it("lists the cross-team waits", () => expect(state().waits).toEqual(exp.waits));

      it("reports the expected warnings", () => {
        const warnings = state().warnings;
        for (const re of exp.warnings ?? []) expect(warnings.some((w) => re.test(w)), `${re} in ${JSON.stringify(warnings)}`).toBe(true);
        if (exp.onlyWarnings) expect(warnings.filter((w) => !(exp.warnings ?? []).some((re) => re.test(w)))).toEqual([]);
      });

      it("reports the expected issues", () => {
        const messages = state().issues.map((i) => i.message);
        if (!exp.issues) expect(messages).toEqual([]);
        else for (const re of exp.issues) expect(messages.some((m) => re.test(m)), `${re} in ${JSON.stringify(messages)}`).toBe(true);
      });
    });
  }

  it(`(${name}) is described`, () => expect(f.description.length).toBeGreaterThan(10));
});

describe("a stage whose only evidence is its sign-off", () => {
  it("waits for that sign-off once the stage finished, instead of showing ready to start", () => {
    const f = fixtures["demo"]!;
    const path = "features/returns-portal/events.jsonl";
    const events = ['{"step":"clarify","event":"started","role":"po","assistant":"claude","at":"2026-10-08T09:00:00Z"}', '{"step":"clarify","event":"finished","role":"po","assistant":"claude","at":"2026-10-08T09:20:00Z"}'];
    const view = viewOf({ ...f, hubState: { ...f.hubState, [path]: `${f.hubState?.[path] ?? ""}${events.join("\n")}\n` } });
    const clarify = detectFeature(loadProject(view.specs).value!, view, "returns-portal").steps.find((s) => s.id === "clarify")!;
    expect(clarify).toMatchObject({ status: "signoff", waitingOn: ["olena.k"] });
  });
});

describe("tech-design without the sequences log", () => {
  // SDD keeps sequences' edits-log on disk only when the stage asked the person something.
  it("counts as done once hub_record says the stages finished", () => {
    const f = fixtures["demo"]!;
    const snap = "features/order-webhooks/teams/backend.json";
    const backend = JSON.parse(f.hubState![snap]!) as { files: string[] };
    const noLog = { ...f.hubState, [snap]: JSON.stringify({ ...backend, files: backend.files.filter((x) => x !== "_sequences-log.md") }) };
    const step = (hubState: Record<string, string>) => {
      const view = viewOf({ ...f, hubState });
      return detectFeature(loadProject(view.specs).value!, view, "order-webhooks").steps.find((s) => s.id === "tech-design")!.status;
    };
    expect(step(noLog)).not.toBe("signoff");
    const finished = '{"step":"tech-design","event":"finished","role":"dev","assistant":"claude","at":"2026-10-08T09:00:00Z"}\n';
    expect(step({ ...noLog, "features/order-webhooks/events.jsonl": finished })).toBe("signoff");
  });
});

describe("a gate that only reads CI", () => {
  it("is not reached, and does not block, by a red pipeline while the code is still being written", () => {
    const f = fixtures["demo"]!;
    const run = JSON.stringify({ source: "ci", team: "backend", result: "failed", at: "2026-10-08T09:00:00Z" });
    const view = viewOf({ ...f, hubState: { ...f.hubState, "features/bulk-order-export/tests/ci-backend-9.json": run } });
    const s = detectFeature(loadProject(view.specs).value!, view, "bulk-order-export");
    expect(s.steps.find((x) => x.id === "autotests")!.status).toBe("todo");
    expect(s.current).toBe("implement");
  });
  it("names the lead of the red team once the code is built, and leaves the feature at the step before it", () => {
    const f = fixtures["demo"]!;
    const slug = "bulk-order-export";
    const teams = Object.fromEntries(
      ["backend", "web", "ios", "android"].map((team) => {
        const x = JSON.parse(f.hubState![`features/${slug}/teams/backend.json`]!);
        return [`features/${slug}/teams/${team}.json`, JSON.stringify({ ...x, team, mr: null, review: null, tracker: [{ id: "T1", status: "done", blocked_by: [], owner: "x" }] })];
      }),
    );
    const run = JSON.stringify({ source: "ci", team: "backend", result: "failed", at: "2026-10-08T09:00:00Z", url: "https://ci/9" });
    const main = Object.fromEntries(Object.entries(f.main).filter(([p]) => p !== `docs/features/${slug}/hub/task-checks.yaml`));
    const view = viewOf({ ...f, main, hubState: { ...f.hubState, ...teams, [`features/${slug}/tests/ci-backend-9.json`]: run } });
    const s = detectFeature(loadProject(view.specs).value!, view, slug);
    expect(s.steps.find((x) => x.id === "implement")!.status).toBe("done");
    expect(s.redCi).toEqual([{ team: "backend", url: "https://ci/9", lead: "taras.m" }]);
    expect(s.current).toBe("review");
  });
  it("is not reached by a green pipeline while the steps before it are open", () => {
    const f = fixtures["demo"]!;
    const run = JSON.stringify({ source: "ci", team: "backend", result: "passed", at: "2026-10-08T09:00:00Z" });
    const view = viewOf({ ...f, hubState: { ...f.hubState, "features/returns-portal/tests/ci-backend-9.json": run } });
    const s = detectFeature(loadProject(view.specs).value!, view, "returns-portal");
    expect(s.steps.find((x) => x.id === "autotests")!.status).toBe("todo");
    expect(s.current).toBe("clarify");
  });
});

describe("accept after the PM's no-go", () => {
  it("is blocked with the reason, and waits for the PM's go", () => {
    const f = fixtures["accept-awaiting-go"]!;
    const path = Object.keys(f.main).find((p) => p.endsWith("/hub/release.yaml"))!;
    const slug = path.split("/")[2]!;
    const at = (go: string, drop = false) => {
      const main = { ...f.main, [path]: `${f.main[path]}go: ${go}\n` };
      if (drop) main[path.replace("release", "signoffs")] = main[path.replace("release", "signoffs")]!.split(/^(?=- )/m).filter((e) => !/step: "?accept/.test(e)).join("");
      const view = viewOf({ ...f, main });
      return detectFeature(loadProject(view.specs).value!, view, slug).steps.find((s) => s.id === "accept")!;
    };
    const no = '{ value: no-go, user: maksym.d, at: 2026-10-05T09:00:00Z, reason: "Support is not briefed" }';
    expect(at(no)).toMatchObject({ status: "blocked", waitingOn: ["maksym.d"], reason: "No-go: Support is not briefed" });
    expect(at("{ value: go, user: maksym.d, at: 2026-10-05T09:00:00Z }").status).toBe("done");
    // Before the PO accepts, it is the PO's move whatever the PM said.
    expect(at(no, true)).toMatchObject({ status: "ready", waitingOn: ["olena.k"] });
  });
});

describe("verify while QA's bugs are being fixed", () => {
  const f = fixtures["demo"]!;
  const slug = "tasks-issues";
  const dir = `docs/features/${slug}`;
  const at = (bug: string, open: string[] = [], returned: false | "qa-final" | "accept" = false) => {
    const base = detectFeature(loadProject(viewOf(f).specs).value!, viewOf(f), slug);
    const kinds = platformsOf(loadProject(viewOf(f).specs).value!.config, base);
    const criteria = verificationMatrix(viewOf(f).specs, slug, kinds).criteria.map((c) => c.id);
    const verdicts = criteria.flatMap((ac, i) => kinds.filter(() => !open.includes(ac)).map((p) => `  - { ac: ${ac}, platform: ${p}, verdict: ${i ? "pass" : "fail, bugs: [BUG-0001]"}, user: iryna.s, at: "2026-10-08T09:00:00Z" }`));
    const main = Object.fromEntries(Object.entries(f.main).filter(([p]) => !p.startsWith(`${dir}/hub/bugs/`)));
    main[`${dir}/hub/bugs/BUG-0001.md`] = `---\nid: BUG-0001\ntitle: Broken\nteam: web\nseverity: medium\nstatus: ${bug}\nfound_by: iryna.s\nfound_in: verify\n---\nSteps: open it.\n`;
    main[`${dir}/hub/verification.yaml`] = `verdicts:\n${verdicts.join("\n")}\n`;
    const signed = `${dir}/hub/signoffs.yaml`;
    // The sample feature was returned once: without it unless the test asks.
    main[signed] = (main[signed] ?? "").split(/^(?=- )/m).filter((e) => !/qa-final|step: verify/.test(e)).join("");
    if (returned) main[signed] = `${main[signed] ?? ""}- { step: ${returned}, decision: return, user: ${returned === "accept" ? "olena.k" : "iryna.s"}, at: "2026-10-09T09:00:00Z", reason: "Breaks on a phone", ${returned === "accept" ? "" : "bugs: [BUG-0001], "}cycle: 1 }\n`;
    const view = viewOf({ ...f, main });
    const s = detectFeature(loadProject(view.specs).value!, view, slug);
    return { s, verify: s.steps.find((x) => x.id === "verify")!, first: criteria[0]! };
  };
  it("waits for the lead who fixes, once every cell has a verdict, and for QA again when the bug is fixed", () => {
    const { s, verify, first } = at("open");
    expect(s.current).toBe("verify");
    expect(s.bugWork).toEqual([{ id: "BUG-0001", title: "Broken", team: "web", lead: "petro.v", fixed: false }]);
    expect(s.bugs[0]!.body).toBe("Steps: open it.");
    expect(verify).toMatchObject({ status: "running", waitingOn: ["petro.v"], reason: "BUG-0001 to fix, then QA retests" });
    expect(at("retest").verify.waitingOn).toEqual(["iryna.s"]);
    // Returned from the final check: the same, though the cells QA passed before still say pass.
    expect(at("open", [first], "qa-final").verify).toMatchObject({ status: "returned", waitingOn: ["petro.v"], reason: "Breaks on a phone" });
    expect(at("retest", [], "qa-final").verify).toMatchObject({ status: "returned", waitingOn: ["iryna.s"] });
    // Returned by the PO, who names no bug: QA files it, and from then on the team that fixes has the work.
    expect(at("open", [first], "accept").verify).toMatchObject({ status: "returned", waitingOn: ["petro.v"], reason: "Breaks on a phone" });
    // A cell without a verdict: QA still has something to check.
    expect(at("open", [first]).verify.waitingOn).toEqual(["iryna.s"]);
  });
});

describe("the user interface of a feature with several teams", () => {
  it("comes from every team's design: the contract team's backend alone is no reason to warn", () => {
    const f = fixtures["demo"]!;
    const path = "features/bulk-order-export/teams/backend.json";
    const backend = JSON.parse(f.hubState![path]!) as Record<string, unknown>;
    // sad.md lives in the contract team's repository only, as SDD's design writes it there.
    const main = Object.fromEntries(Object.entries(f.main).filter(([p]) => p !== "docs/features/bulk-order-export/sad.md"));
    const view = viewOf({ ...f, main, hubState: { ...f.hubState, [path]: JSON.stringify({ ...backend, target_surfaces: ["backend-service"] }) } });
    const s = detectFeature(loadProject(view.specs).value!, view, "bulk-order-export");
    expect(s.warnings.filter((w) => /declares no user interface/.test(w))).toEqual([]);
    // The contract team's sad.md in product-specs (copied at api) is that team's too.
    const withSad = viewOf({ ...f, main: { ...main, "docs/features/bulk-order-export/sad.md": "---\ntarget_surfaces: [backend-service]\n---\n# SAD\n" }, hubState: { ...f.hubState, [path]: JSON.stringify({ ...backend, target_surfaces: ["backend-service"] }) } });
    expect(detectFeature(loadProject(withSad.specs).value!, withSad, "bulk-order-export").warnings.filter((w) => /declares no user interface/.test(w))).toEqual([]);
  });
});

describe("an optional step handed out and then passed by", () => {
  it("is skipped once a later step has its evidence, though hub_next recorded its start", () => {
    const f = fixtures["demo"]!;
    const path = "features/order-notes-fix/events.jsonl";
    const started = '{"step":"data-model","event":"started","role":"dev","assistant":"claude","at":"2026-10-01T09:00:00Z"}\n';
    const view = viewOf({ ...f, hubState: { ...f.hubState, [path]: `${f.hubState?.[path] ?? ""}${started}` } });
    expect(detectFeature(loadProject(view.specs).value!, view, "order-notes-fix").steps.find((s) => s.id === "data-model")!.status).toBe("skipped");
  });
});

describe("a task tracker before work starts", () => {
  it("is no sign that implement runs: a task blocked by another team is not progress", () => {
    const f = fixtures["demo"]!;
    const notStarted = (s: string) => (s === "blocked" ? "blocked" : "todo");
    const hubState = Object.fromEntries(
      Object.entries(f.hubState ?? {}).map(([p, text]) => {
        if (!/^features\/bulk-order-export\/teams\//.test(p)) return [p, text];
        const snap = JSON.parse(text) as { tracker?: { status: string }[] };
        return [p, JSON.stringify({ ...snap, tracker: snap.tracker?.map((r) => ({ ...r, status: notStarted(r.status) })) })];
      }),
    );
    const teams = Object.fromEntries(
      Object.entries(f.teams ?? {}).map(([id, files]) => [id, Object.fromEntries(Object.entries(files).map(([p, t]) => [p, p.endsWith("tracker.md") ? t.replace(/\| (in_progress|review|done) \|/g, "| todo |") : t]))]),
    );
    const view = viewOf({ ...f, hubState, teams });
    expect(detectFeature(loadProject(view.specs).value!, view, "bulk-order-export").steps.find((s) => s.id === "implement")!.status).not.toBe("running");
  });
});

describe("after the feature's branches merged", () => {
  it("does not warn that the branch's CI result is older than main's merge commit", () => {
    const f = fixtures["demo"]!;
    const path = "features/bulk-order-export/teams/backend.json";
    const snap = JSON.parse(f.hubState![path]!) as Record<string, unknown>;
    const run = JSON.stringify({ source: "ci", team: "backend", result: "passed", at: "2026-10-01T09:00:00Z", ref: "feat/bulk-order-export@aaaaaaa" });
    const merged = { ...f.hubState, [path]: JSON.stringify({ ...snap, source_commit: "bbbbbbbbbb", generated_at: "2026-10-02T09:00:00Z", mr: { iid: 6, state: "merged" } }), "features/bulk-order-export/tests/ci-backend-999.json": run };
    const view = viewOf({ ...f, hubState: merged });
    expect(detectFeature(loadProject(view.specs).value!, view, "bulk-order-export").warnings.filter((w) => /older than its newest change.*backend|backend.*older than/.test(w))).toEqual([]);
  });
  it("shows no time for a step that was skipped after hub_next handed it out", () => {
    const f = fixtures["demo"]!;
    const p = "features/order-notes-fix/events.jsonl";
    const started = '{"step":"data-model","event":"started","role":"dev","assistant":"claude","at":"2026-10-01T09:00:00Z"}\n';
    const view = viewOf({ ...f, hubState: { ...f.hubState, [p]: `${f.hubState?.[p] ?? ""}${started}` } });
    expect(detectFeature(loadProject(view.specs).value!, view, "order-notes-fix").times.map((t) => t.step)).not.toContain("data-model");
  });
});

describe("the watch period after the rollout", () => {
  it("names the day it ends, so the site says watching instead of running", () => {
    const f = fixtures["released-and-watching"]!;
    const view = viewOf(f);
    const project = loadProject(view.specs).value!;
    // Watched from 2026-10-05 for 7 days; the fixture's now is 2026-10-07 12:00, so 4.5 days are left: 5 days.
    expect(detectFeature(project, view, "in-watch").watch).toEqual({ from: "2026-10-05", until: "2026-10-12", days: 7, left: 5 });
    expect(detectFeature(project, view, "shipped-out").watch).toBeUndefined();
  });
});

describe("tasks a lead gave to another developer", () => {
  const f = fixtures["demo"]!;
  const slug = "bulk-order-export";
  const checks = (lines: string[]) => ({ [`docs/features/${slug}/hub/task-checks.yaml`]: lines.map((l) => `${l}\n`).join("") });
  /** Every team's tasks done: implement waits only for the lead's checks. */
  const allDone = (): Fixture => {
    const hubState = Object.fromEntries(
      Object.entries(f.hubState ?? {}).map(([p, t]) => {
        if (!p.startsWith(`features/${slug}/teams/`)) return [p, t];
        const j = JSON.parse(t) as { tracker: { status: string }[] | null };
        j.tracker?.forEach((r) => (r.status = "done"));
        return [p, JSON.stringify(j)];
      }),
    );
    const teams = { ...f.teams, android: Object.fromEntries(Object.entries(f.teams!["android"]!).map(([p, t]) => [p, p.endsWith("tracker.md") ? t.replace(/\| (todo|blocked|in_progress) \|$/gm, "| done |") : t])) };
    return { ...f, hubState, teams };
  };
  const state = (fx: Fixture) => {
    const view = viewOf(fx);
    return detectFeature(loadProject(view.specs).value!, view, slug);
  };

  it("shows each one with its owner and its check; implement waits on the owner and on the lead", () => {
    const s = state(f);
    expect(s.delegated.map(({ title: _, ...x }) => x)).toEqual([
      { team: "backend", task: "T1", owner: "oleh.b", lead: "taras.m", status: "done", check: "awaits" },
      { team: "backend", task: "T2", owner: "oleh.b", lead: "taras.m", status: "in_progress", check: "working" },
    ]);
    const impl = s.steps.find((x) => x.id === "implement")!;
    expect(impl.waitingOn).toEqual(expect.arrayContaining(["oleh.b", "taras.m"]));
    expect(impl.reason).toBe("Waiting for the lead's check: backend T1");
  });

  it("keeps implement open until the lead accepts every task a developer did, and counts a return", () => {
    const done = allDone();
    expect(state(done).steps.find((x) => x.id === "implement")!.status).toBe("running");
    const returned = state({ ...done, main: { ...done.main, ...checks(["- { team: backend, task: T1, user: taras.m, at: 2026-10-07T10:00:00Z, decision: accept }", '- { team: backend, task: T2, user: taras.m, at: 2026-10-07T10:00:00Z, decision: return, reason: "No progress events" }']) } });
    expect(returned.delegated.map((d) => [d.task, d.check, d.reason])).toEqual([["T1", "accepted", undefined], ["T2", "returned", "No progress events"]]);
    expect(returned.steps.find((x) => x.id === "implement")!.waitingOn).toEqual(["oleh.b"]);
    const accepted = state({
      ...done,
      main: {
        ...done.main,
        ...checks([
          "- { team: backend, task: T1, user: taras.m, at: 2026-10-07T10:00:00Z, decision: accept }",
          '- { team: backend, task: T2, user: taras.m, at: 2026-10-07T10:00:00Z, decision: return, reason: "No progress events" }',
          "- { team: backend, task: T2, user: oleh.b, at: 2026-10-07T11:00:00Z, decision: ready }",
          "- { team: backend, task: T2, user: taras.m, at: 2026-10-07T12:00:00Z, decision: accept }",
        ]),
      },
    });
    expect(accepted.delegated.every((d) => d.check === "accepted")).toBe(true);
    expect(accepted.steps.find((x) => x.id === "implement")!.status).toBe("done");
  });

  it("takes the lead's choice on the site over the tracker's Owner column, and shows what the tracker says", () => {
    const fx = { ...f, main: { ...f.main, [`docs/features/${slug}/hub/assignments.yaml`]: "- { team: backend, task: T3, owner: oleh.b, user: taras.m, at: 2026-10-07T10:00:00Z }\n- { team: backend, task: T2, owner: null, user: taras.m, at: 2026-10-07T10:00:00Z }\n" } };
    const s = state(fx);
    expect(s.owners.filter((o) => o.team === "backend")).toEqual([
      { team: "backend", task: "T1", from: "tracker", owner: "oleh.b" },
      { team: "backend", task: "T2", from: "site", tracker: "oleh.b" },
      { team: "backend", task: "T3", from: "site", owner: "oleh.b", tracker: "taras.m" },
      { team: "backend", task: "T4", from: "tracker", owner: "taras.m" },
    ]);
    expect(s.delegated.map((d) => d.task)).toEqual(["T1", "T3"]);
  });

  it("warns of an owner who is not a developer of that team", () => {
    const path = `features/${slug}/teams/backend.json`;
    const j = JSON.parse(f.hubState![path]!) as { tracker: { owner?: string }[] };
    j.tracker[0]!.owner = "petro.v";
    const fx = { ...f, hubState: { ...f.hubState, [path]: JSON.stringify(j) } };
    expect(state(fx).warnings).toContain("backend T1 names petro.v as its owner, who is not a developer of backend in roles.yaml");
  });
});

describe("a step of Engineering a lead gave to a developer", () => {
  const f = fixtures["demo"]!;
  const slug = "order-webhooks";
  // Before the backend team's design: tech-design is ready, and the backend lead's.
  const before = (extra: Files = {}): Fixture => ({ ...f, main: { ...f.main, ...extra }, hubState: Object.fromEntries(Object.entries(f.hubState ?? {}).filter(([p]) => !p.startsWith(`features/${slug}/`))) });
  const step = (fx: Fixture) => {
    const view = viewOf(fx);
    return detectFeature(loadProject(view.specs).value!, view, slug);
  };
  it("waits on that developer instead of the lead; the lead can take it back", () => {
    expect(step(before()).steps.find((x) => x.id === "tech-design")).toMatchObject({ status: "ready", waitingOn: ["taras.m"] });
    const given = step(before({ [`docs/features/${slug}/hub/assignments.yaml`]: "- { team: backend, step: tech-design, owner: oleh.b, user: taras.m, at: 2026-10-07T10:00:00Z }\n" }));
    expect(given.steps.find((x) => x.id === "tech-design")).toMatchObject({ status: "ready", waitingOn: ["oleh.b"] });
    expect(given.stepOwners).toEqual([{ step: "tech-design", team: "backend", owner: "oleh.b" }]);
    const back = step(before({ [`docs/features/${slug}/hub/assignments.yaml`]: "- { team: backend, step: tech-design, owner: oleh.b, user: taras.m, at: 2026-10-07T10:00:00Z }\n- { team: backend, step: tech-design, owner: null, user: taras.m, at: 2026-10-07T11:00:00Z }\n" }));
    expect(back.steps.find((x) => x.id === "tech-design")!.waitingOn).toEqual(["taras.m"]);
    expect(back.stepOwners).toEqual([]);
  });

  it("after a return, waits on whoever reworks it while the gate's signers stay apart; the rework, once published, asks for the sign-off again", () => {
    const fx = before({ [`docs/features/${slug}/hub/assignments.yaml`]: "- { team: backend, step: tech-design, owner: oleh.b, user: taras.m, at: 2026-10-07T09:00:00Z }\n" });
    const ret = { ...fx.main, [`docs/features/${slug}/hub/signoffs.yaml`]: `${fx.main[`docs/features/${slug}/hub/signoffs.yaml`] ?? ""}- step: tech-design\n  user: taras.m\n  at: 2026-10-07T13:00:00Z\n  decision: return\n  reason: "AC-03 needs a time limit"\n  cycle: 1\n` };
    const snap = f.hubState![`features/${slug}/teams/backend.json`]!;
    const events = (at: string) => ['{"step":"tech-design","event":"started","role":"dev","assistant":"claude","at":"2026-10-07T10:00:00Z"}', `{"step":"tech-design","event":"finished","role":"dev","assistant":"claude","at":"${at}"}`].join("\n") + "\n";
    const at = (finished: string, generated: string) =>
      step({ ...fx, main: ret, hubState: { ...fx.hubState, [`features/${slug}/teams/backend.json`]: snap.replace(/"generated_at":\s*"[^"]+"/, `"generated_at":"${generated}"`), [`features/${slug}/events.jsonl`]: events(finished) } }).steps.find((x) => x.id === "tech-design")!;
    // Returned: Oleh reworks it; the gate is still Taras's (the only team's lead).
    expect(at("2026-10-07T12:00:00Z", "2026-10-07T12:30:00Z")).toMatchObject({ status: "returned", waitingOn: ["oleh.b"], signers: ["taras.m"] });
    // Finished again after the return, but not published yet: still returned.
    expect(at("2026-10-07T15:00:00Z", "2026-10-07T12:30:00Z").status).toBe("returned");
    // Published: the gate waits again.
    expect(at("2026-10-07T15:00:00Z", "2026-10-07T15:30:00Z")).toMatchObject({ status: "signoff", waitingOn: ["taras.m"], reason: "Reworked after the return: AC-03 needs a time limit" });
  });

  it("after a return, a file that is still the one sent back is not a rework, whatever the assistant recorded", () => {
    const id = "tasks-issues";
    const file = `docs/features/${id}/screens.md`;
    const log = `docs/features/${id}/hub/signoffs.yaml`;
    const at = (main: Files) => {
      const view = viewOf({ ...f, main, hubState: { ...f.hubState, [`features/${id}/events.jsonl`]: '{"step":"screens","event":"finished","role":"designer","assistant":"claude","at":"2026-12-02T10:00:00Z"}\n' } });
      return detectFeature(loadProject(view.specs).value!, view, id).steps.find((x) => x.id === "screens")!;
    };
    const main = { ...f.main, [log]: `${f.main[log]}- step: screens\n  user: olena.k\n  at: 2026-12-01T10:00:00Z\n  file: ${file}\n  hash: ${contentHash(f.main[file]!)}\n  decision: return\n  reason: "Draw the screens in Figma"\n  cycle: 1\n` };
    expect(at(main)).toMatchObject({ status: "returned", waitingOn: ["daria.l"] });
    expect(at({ ...main, [file]: `${f.main[file]}\nDrawn in Figma.\n` })).toMatchObject({ status: "signoff", waitingOn: ["olena.k"], reason: "Reworked after the return: Draw the screens in Figma" });
    // Reworked in the designer's own checkout, and not saved: still returned, for the designer too.
    const own = viewOf({ ...f, main: { ...main, [file]: `${f.main[file]}\nDrawn in Figma.\n` }, hubState: { ...f.hubState, [`features/${id}/events.jsonl`]: '{"step":"screens","event":"finished","role":"designer","assistant":"claude","at":"2026-12-02T10:00:00Z"}\n' } });
    expect(detectFeature(loadProject(own.specs).value!, { ...own, savedText: (p) => (main as Files)[p] }, id).steps.find((x) => x.id === "screens")!.status).toBe("returned");
  });

  it("after a return, an answer that nothing had to change asks the gate's signers again", () => {
    const fx = before();
    const signoffs = (extra: string) => ({ ...fx.main, [`docs/features/${slug}/hub/signoffs.yaml`]: `${fx.main[`docs/features/${slug}/hub/signoffs.yaml`] ?? ""}- step: tech-design\n  user: taras.m\n  at: 2026-10-07T13:00:00Z\n  decision: return\n  reason: "Add the retry limit"\n  cycle: 1\n${extra}` });
    const withSnap = (main: Files) => step({ ...fx, main, hubState: { ...fx.hubState, [`features/${slug}/teams/backend.json`]: f.hubState![`features/${slug}/teams/backend.json`]! } }).steps.find((x) => x.id === "tech-design")!;
    expect(withSnap(signoffs("")).status).toBe("returned");
    const answered = withSnap(signoffs('- step: tech-design\n  user: taras.m\n  at: 2026-10-07T14:00:00Z\n  decision: reply\n  reason: "The limit is in §4.2"\n'));
    expect(answered).toMatchObject({ status: "signoff", waitingOn: ["taras.m"], reason: 'Answered the return ("Add the retry limit"): The limit is in §4.2' });
  });

  it("reads the person's own clone when it has unpushed work on the feature's branch, keeping what the host knows", () => {
    const view = viewOf(f);
    const clone = memorySource({ [`docs/features/${slug}/sad.md`]: "# SAD\n", [`docs/features/${slug}/adr/0001-outbox-for-webhooks.md`]: "# ADR\n", [`docs/features/${slug}/_sequences-log.md`]: "x\n", [`docs/features/${slug}/data-model.md`]: "# Data model\n" });
    const own = detectFeature(loadProject(view.specs).value!, { ...view, teamClone: (id) => (id === "backend" ? clone : null), teamCloneAhead: (id) => id === "backend" }, slug);
    expect(own.teams.find((t) => t.id === "backend")).toMatchObject({ source: "local-clone", snapshot: { files: expect.arrayContaining(["data-model.md"]) } });
    // Without unpushed work, the published snapshot counts, as before.
    const published = detectFeature(loadProject(view.specs).value!, { ...view, teamClone: (id) => (id === "backend" ? clone : null), teamCloneAhead: () => false }, slug);
    expect(published.teams.find((t) => t.id === "backend")!.source).toBe("hub-state");
  });

  it("shows a stage that finished with nothing published at all as not published, not as ready", () => {
    const fx = before();
    const events = ['{"step":"data-model","event":"started","role":"dev","assistant":"claude","at":"2026-10-07T10:00:00Z"}', '{"step":"data-model","event":"finished","role":"dev","assistant":"claude","at":"2026-10-07T12:00:00Z"}'].join("\n") + "\n";
    const s = step({ ...fx, hubState: { ...fx.hubState, [`features/${slug}/events.jsonl`]: events } });
    expect(s.steps.find((x) => x.id === "data-model")).toMatchObject({ status: "running", unpublished: true });
  });

  it("on the machine that pushed it, says only the team's pipeline is left", () => {
    const fx = before();
    const events = ['{"step":"data-model","event":"started","role":"dev","assistant":"claude","at":"2026-10-07T10:00:00Z"}', '{"step":"data-model","event":"finished","role":"dev","assistant":"claude","at":"2026-10-07T12:00:00Z"}'].join("\n") + "\n";
    const view = viewOf({ ...fx, hubState: { ...fx.hubState, [`features/${slug}/events.jsonl`]: events } });
    const s = detectFeature(loadProject(view.specs).value!, { ...view, teamClonePushed: (id) => id === "backend" }, slug);
    expect(s.steps.find((x) => x.id === "data-model")).toMatchObject({ status: "running", unpublished: true, reason: "Pushed: waiting for the backend pipeline to publish it, usually a minute or two" });
  });

  it("says a stage that finished in someone's clone is not published yet, instead of running", () => {
    const fx = before();
    const events = ['{"step":"tech-design","event":"started","role":"dev","assistant":"claude","at":"2026-10-07T10:00:00Z"}', '{"step":"tech-design","event":"finished","role":"dev","assistant":"claude","at":"2026-10-07T12:00:00Z"}'].join("\n") + "\n";
    const s = step({ ...fx, hubState: { ...fx.hubState, [`features/${slug}/events.jsonl`]: events } });
    expect(s.steps.find((x) => x.id === "tech-design")).toMatchObject({ status: "running", unpublished: true, reason: `Finished on 2026-10-07, not published yet: it shows here once feat/${slug} is pushed and the team's pipeline publishes it` });
  });
});

describe("open questions of a feature", () => {
  it("ties a question's due to its step and says when that step has started", () => {
    const f = fixtures["demo"]!;
    const view = viewOf(f);
    const s = detectFeature(loadProject(view.specs).value!, view, "returns-portal");
    expect(s.questions.map((q) => [q.from, q.n, q.user, q.before, q.overdue])).toEqual([
      ["spec", 1, "olena.k", "tech-design", false],
      ["spec", 2, "olena.k", "release", false],
    ]);
    // tasks-issues is past design: the same question there would be overdue.
    const later = { ...f.main, "docs/features/tasks-issues/spec.md": f.main["docs/features/tasks-issues/spec.md"]!.replace("## 8. Open questions\n\n", "## 8. Open questions\n\n- [ ] Late? — owner: olena.k (PO), due: before sdd:design\n") };
    const v2 = viewOf({ ...f, main: later });
    expect(detectFeature(loadProject(v2.specs).value!, v2, "tasks-issues").questions[0]).toMatchObject({ before: "tech-design", overdue: true });
  });
});

describe("the contract step before its merge request to product-specs", () => {
  // order-webhooks: tech-design signed, and the backend published contracts/ on feat/order-webhooks; product-specs has
  // no contracts/ yet, because nobody opened the contract merge request.
  const f = fixtures["demo"]!;
  const snap = "features/order-webhooks/teams/backend.json";
  const signoffs = "docs/features/order-webhooks/hub/signoffs.yaml";
  const withContract = (json: string) => {
    const s = JSON.parse(json) as { files: string[] };
    s.files = [...s.files, "data-model.md", "contracts/openapi.yaml"];
    return JSON.stringify(s);
  };
  const main = { ...f.main, [signoffs]: `${f.main[signoffs]}- { step: tech-design, user: taras.m, at: 2026-10-05T09:00:00Z, decision: pass }\n- { step: data-model, user: taras.m, at: 2026-10-05T10:00:00Z, decision: pass }\n` };
  const view = { ...viewOf(f), specs: memorySource(main), hubState: memorySource({ ...f.hubState!, [snap]: withContract(f.hubState![snap]!) }) };
  const project = loadProject(view.specs).value!;

  it("runs, waiting on the contract team's lead to open the contract merge request; nobody is asked to sign yet", () => {
    const api = detectFeature(project, view, "order-webhooks").steps.find((s) => s.id === "api")!;
    expect(api).toMatchObject({ status: "running", waitingOn: ["taras.m"], awaitsContract: true, reason: expect.stringMatching(/contract merge request to product-specs/) });
  });

  it("reads a question due before the contract's sign-off as due before the next step, and says so", () => {
    const withItem = (json: string) => JSON.stringify({ ...JSON.parse(withContract(json)), open_items: [{ text: "OQ-API-1: Draw the flows.", severity: "Open question", mitigation: "Due: before the contract is signed off", owner: "oleh.b (design)", gate: "api", file: "contracts/api-sync-report.md" }] });
    const v = { ...view, hubState: memorySource({ ...f.hubState!, [snap]: withItem(f.hubState![snap]!) }) };
    const q = detectFeature(project, v, "order-webhooks").questions.find((x) => x.text.startsWith("OQ-API-1"))!;
    // order-webhooks has no user interface: screens is skipped, so the next step that runs is tasks.
    expect(q).toMatchObject({ from: "backend", owner: "oleh.b (design)", user: "oleh.b", due: "before the api sign-off", before: "tasks", overdue: false, file: "contracts/api-sync-report.md" });
  });

  it("still waits for the contract merge request while the finished contract is not published yet", () => {
    // The api stage finished (its event is on hub-state), but the team's snapshot has no contracts/ yet: just pushed.
    const events = "features/order-webhooks/events.jsonl";
    const finished = `${f.hubState![events] ?? ""}{"step":"api","event":"finished","at":"2026-10-06T09:00:00Z","role":"dev","assistant":"claude"}\n`;
    const pushed = { ...view, hubState: memorySource({ ...f.hubState!, [events]: finished }) };
    const api = detectFeature(project, pushed, "order-webhooks").steps.find((s) => s.id === "api")!;
    expect(api).toMatchObject({ status: "running", unpublished: true, awaitsContract: true });
  });

  it("waits for the sign-off once the contract is on main", () => {
    const merged = { ...view, specs: memorySource({ ...main, "docs/features/order-webhooks/contracts/openapi.yaml": "openapi: 3.1.0\n" }) };
    const api = detectFeature(project, merged, "order-webhooks").steps.find((s) => s.id === "api")!;
    expect(api).toMatchObject({ status: "signoff", waitingOn: ["taras.m"] });
    expect(api.awaitsContract).toBeUndefined();
  });
});

describe("a small feature on the quick route", () => {
  it("has only a spec: it is still at the start, and a requirement the route waives is no progress of a later step", () => {
    const f = fixtures["demo"]!;
    const dir = "docs/features/tiny";
    const main: Files = { ...f.main, [`${dir}/spec.md`]: "# Tiny\n", [`${dir}/.size`]: "S", [`${dir}/.route`]: "quick", [`${dir}/hub/feature.yaml`]: "title: Tiny\nowner: olena.k\n" };
    main[".hub/engines/sdd.yaml"] = main[".hub/engines/sdd.yaml"]!.replace(/tech-design:.*/, 'tech-design: { stages: [design, sequences], in: contract, done_when: ["file:sad.md", "file:_sequences-log.md | route:quick"] }');
    const st = detectFeature(loadProject(memorySource(main)).value!, viewOf({ ...f, main }), "tiny");
    expect(st.warnings).toEqual([]);
    expect(st.steps.filter((x) => x.status !== "todo").map((x) => [x.id, x.status])).toEqual([["specify", "done"], ["clarify", "ready"]]);
  });
});

describe("the PM returns the size, and the PO reworks the spec", () => {
  const f = fixtures["epic-return"]!, slug = "size-disputed", spec = `docs/features/${slug}/spec.md`;
  const log = f.main[`docs/features/${slug}/hub/signoffs.yaml`]!;
  const clarify = (text: string, finished: string) => {
    const main: Files = { ...f.main, [spec]: text, [`docs/features/${slug}/hub/signoffs.yaml`]: `- { step: clarify, user: olena.k, at: 2026-01-01T09:00:00Z, file: ${spec}, hash: "${contentHash(f.main[spec]!)}", decision: pass }\n${log}` };
    const view = viewOf({ ...f, main, hubState: { ...f.hubState, [`features/${slug}/events.jsonl`]: `{"step":"clarify","event":"finished","role":"po","assistant":"claude","at":"${finished}"}\n` } });
    return detectFeature(loadProject(view.specs).value!, view, slug).steps.find((x) => x.id === "clarify")!;
  };
  it("waits for the PO's sign-off once the spec changed, not for the rework again", () => {
    expect(clarify(`${f.main[spec]}\nTwo teams.\n`, "2030-01-01T00:00:00Z")).toMatchObject({ status: "signoff", waitingOn: ["olena.k"], reason: expect.stringMatching(/^Reworked after the return: .*too small/) });
    expect(clarify(f.main[spec]!, "2030-01-01T00:00:00Z").status).toBe("returned");
    expect(clarify(`${f.main[spec]}\nTwo teams.\n`, "2026-01-01T08:00:00Z").status).toBe("returned");
  });
});
