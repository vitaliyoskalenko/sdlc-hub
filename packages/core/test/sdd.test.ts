import { describe, expect, it } from "vitest";
import {
  buildTeamSnapshot,
  latestReviewFile,
  memoryHistory,
  memorySource,
  parseSadOpenItems,
  settleSadItem,
  parseSettledWork,
  parseStageOpenQuestions,
  settleChecklistItem,
  parseSpecQuestions,
  parseTasksJson,
  parseTeamSnapshot,
  parseTracker,
  readReviewVerdict,
  readRoute,
  readSize,
  readTargetSurfaces,
} from "../src/index.ts";

// SDD v2.3.0, skills/tasks/templates/tracker.md, filled in.
const TRACKER = `# Tracker — tasks-issues

> Status of every task in the epic. \`implement\` updates \`done\` as it commits each task.
> States: \`todo\` · \`in_progress\` · \`blocked\` · \`review\` · \`done\`.

| # | Task | Layer | Owner | Estimate | Blocked by | Status |
|---|---|---|---|---|---|---|
| T1 | Task list screen | ui | petro.v | S | — | done |
| T2 | Switch to the staging API | wiring | petro.v | M | T1, backend:T2 | blocked |
| T3 | Assignee filter | ui | <owner / TBD> | M | T2 | todo |

**Total:** 3 tasks, ~3 person-days.
`;

describe(".size and .route", () => {
  it("read one bare word", () => {
    expect(readSize("M\n")).toEqual({ value: "M" });
    expect(readRoute("quick")).toEqual({ value: "quick" });
  });
  it("refuse anything else", () => {
    expect(readSize("M # medium\n").value).toBeUndefined();
    expect(readRoute("fast\n").value).toBeUndefined();
  });
});

describe("sad.md target_surfaces", () => {
  it("reads the list from the front matter, as SDD's design stage writes it", () => {
    expect(readTargetSurfaces("---\nstatus: Draft\ntarget_surfaces: [backend-service, web-frontend]  # filled in §4\n---\n# SAD\n")).toEqual(["backend-service", "web-frontend"]);
  });
  it("is undefined when there is no list", () => {
    expect(readTargetSurfaces("# SAD\n")).toBeUndefined();
    expect(readTargetSurfaces("---\nstatus: Draft\n---\n")).toBeUndefined();
  });
});

describe("tasks/tracker.md", () => {
  it("reads the SDD 2.3 template table", () => {
    const r = parseTracker(TRACKER, "tracker.md");
    expect(r.issues).toEqual([]);
    expect(r.value).toEqual([
      { id: "T1", title: "Task list screen", status: "done", blocked_by: [], owner: "petro.v" },
      { id: "T2", title: "Switch to the staging API", status: "blocked", blocked_by: ["T1", "backend:T2"], owner: "petro.v" },
      { id: "T3", title: "Assignee filter", status: "todo", blocked_by: ["T2"] },
    ]);
  });
  it("reads the Owner column as a username; SDD's <TBD lead>, a dash or a name with spaces is no owner", () => {
    const row = (owner: string) => parseTracker(TRACKER.replace("| <owner / TBD> |", `| ${owner} |`), "tracker.md").value?.[2]?.owner;
    expect(row("@oleh.b")).toBe("oleh.b");
    expect(row("oleh.b")).toBe("oleh.b");
    for (const none of ["<TBD lead>", "—", "-", "TBD", "", "Oleh B."]) expect(row(none)).toBeUndefined();
  });
  it("reports a status outside SDD's list on its line and keeps the other rows", () => {
    const r = parseTracker(TRACKER.replace("| todo |", "| waiting |"), "tracker.md");
    expect(r.value?.map((x) => x.id)).toEqual(["T1", "T2"]);
    expect(r.issues).toMatchObject([{ level: "error", line: 10 }]);
  });
  it("reports a tracker with no status table", () => {
    expect(parseTracker("# Tracker\n\nNothing yet.\n", "tracker.md").issues[0]?.message).toMatch(/table/);
  });
});

describe("tasks.json", () => {
  it("reads the SDD 2.3 contract", () => {
    const r = parseTasksJson(
      JSON.stringify({
        slug: "tasks-issues",
        tasks: [
          { id: "T1", title: "staff_tasks migration", layer: "migration", deps: [], acs: ["AC-01"], dod: "applies and reverts", files_hint: ["docs/features/tasks-issues/migrations/01_*"], file: "docs/features/tasks-issues/tasks/t1.md" },
          { id: "T2", title: "POST tasks", layer: "ports", deps: ["T1"], acs: ["AC-02"], dod: "handler returns AC-02", files_hint: ["src/tasks"], file: "docs/features/tasks-issues/tasks/t2.md" },
        ],
      }),
      "tasks.json",
    );
    expect(r.issues).toEqual([]);
    expect(r.value?.tasks.map((t) => t.id)).toEqual(["T1", "T2"]);
  });
  it("reports a dependency on an id that is not in the file", () => {
    const r = parseTasksJson(JSON.stringify({ slug: "s", tasks: [{ id: "T1", title: "t", layer: "ui", deps: ["backend:T2"], acs: [] }] }), "tasks.json");
    expect(r.issues[0]?.message).toMatch(/same file/);
  });
});

describe("review records", () => {
  it("picks the latest record by the date in its name", () => {
    expect(latestReviewFile(["_review/review-2026-09-30.md", "_review/review-2026-10-02.md", "_review/notes.md"])).toBe("_review/review-2026-10-02.md");
    expect(latestReviewFile(["spec.md"])).toBeUndefined();
    // A second review the same day, as SDD 2.3 names it (seen in the full cycle): -2 or -r2 after the date.
    expect(latestReviewFile(["_review/review-2026-10-14.md", "_review/review-2026-10-14-2.md"])).toBe("_review/review-2026-10-14-2.md");
    expect(latestReviewFile(["_review/review-2026-10-14-r2.md", "_review/review-2026-10-14.md"])).toBe("_review/review-2026-10-14-r2.md");
    expect(latestReviewFile(["_review/review-2026-10-14-r10.md", "_review/review-2026-10-14-r9.md", "_review/review-2026-10-13-r3.md"])).toBe("_review/review-2026-10-14-r10.md");
  });
  it("@assumed-sdd-format reads the gate result", () => {
    expect(readReviewVerdict("# Review\n\nFindings: none.\n\n**Gate result:** PASS\n")).toBe("PASS");
    expect(readReviewVerdict("## Gate result\n\nCHANGES REQUESTED — AC-03 is not met.\n")).toBe("CHANGES REQUESTED");
  });
  it("@assumed-sdd-format gives no verdict when both literals appear without a gate line", () => {
    expect(readReviewVerdict("The verdict is PASS or CHANGES REQUESTED.\n")).toBeUndefined();
  });
});

describe("buildTeamSnapshot", () => {
  const F = "docs/features/tasks-issues";
  const source = memorySource({
    [`${F}/spec.md`]: "# Spec\n",
    [`${F}/tasks.json`]: JSON.stringify({ slug: "tasks-issues", tasks: [{ id: "T1", title: "List", layer: "ui", deps: [], acs: ["AC-01"] }, { id: "T2", title: "API", layer: "wiring", deps: ["T1"], acs: [] }, { id: "T3", title: "Filter", layer: "ui", deps: ["T2"], acs: [] }] }),
    [`${F}/tasks/tracker.md`]: TRACKER,
    [`${F}/_review/review-2026-10-02.md`]: "**Gate result:** CHANGES REQUESTED\n",
    [`${F}/sad.md`]: "---\ntarget_surfaces: [web-frontend]\n---\n# SAD\n",
    "src/app.ts": "",
  });

  it("collects the SDD files of the feature, the tasks, the tracker and the review", () => {
    const r = buildTeamSnapshot({ team: "web", slug: "tasks-issues", source, commit: "abc", now: "2026-10-07T10:00:00Z" });
    expect(r.issues).toEqual([]);
    expect(r.value).toMatchObject({
      schema_version: 1,
      team: "web",
      slug: "tasks-issues",
      source_commit: "abc",
      files: ["_review/review-2026-10-02.md", "sad.md", "spec.md", "tasks.json", "tasks/tracker.md"],
      target_surfaces: ["web-frontend"],
      review: { file: "_review/review-2026-10-02.md", verdict: "CHANGES REQUESTED" },
      mr: null,
      pipeline: null,
    });
    expect(r.value?.tracker?.[1]?.blocked_by).toEqual(["T1", "backend:T2"]);
  });

  it("dates the tasks by the last change of tasks.json, when the repository's history is known", () => {
    const history = memoryHistory([
      { at: "2026-10-02T09:00:00Z", files: { [`${F}/tasks.json`]: "{}" } },
      { at: "2026-10-05T14:00:00Z", files: { [`${F}/tasks.json`]: source.read(`${F}/tasks.json`)!, [`${F}/tasks/tracker.md`]: TRACKER } },
      { at: "2026-10-06T08:00:00Z", files: { [`${F}/tasks/tracker.md`]: TRACKER } },
    ]);
    const r = buildTeamSnapshot({ team: "web", slug: "tasks-issues", source: { ...source, history }, commit: "abc", now: "2026-10-07T10:00:00Z" });
    // The tracker changes as tasks get done; the tasks themselves last changed on the 5th.
    expect(r.value?.tasks_changed_at).toBe("2026-10-05T14:00:00Z");
    expect(parseTeamSnapshot(JSON.stringify(r.value), "s").value?.tasks_changed_at).toBe("2026-10-05T14:00:00Z");
    expect(buildTeamSnapshot({ team: "web", slug: "tasks-issues", source, commit: "abc", now: "2026-10-07T10:00:00Z" }).value).not.toHaveProperty("tasks_changed_at");
  });

  it("is empty but valid for a team that has not started", () => {
    const r = buildTeamSnapshot({ team: "ios", slug: "tasks-issues", source: memorySource({}), commit: null, now: "2026-10-07T10:00:00Z" });
    expect(r.value).toMatchObject({ files: [], tasks: null, tracker: null, review: null });
  });

  it("carries a broken tasks.json as a warning instead of failing", () => {
    const broken = memorySource({ [`${F}/tasks.json`]: "{" });
    const r = buildTeamSnapshot({ team: "web", slug: "tasks-issues", source: broken, commit: null, now: "2026-10-07T10:00:00Z" });
    expect(r.value?.tasks).toBeNull();
    expect(r.value?.warnings[0]).toMatch(/tasks.json/);
  });
});

describe("open questions", () => {
  const SPEC = [
    "# Spec",
    "",
    "## 8. Open questions",
    "",
    "- [ ] Is the threshold set per product, or per variant? Default now: per product. — owner: olena.k (PO), due: before sdd:design",
    "- [x] Who measures the baselines? — owner: olena.k (PO), due: before release — answer: the support team",
    "",
    "## 9. Glossary",
    "- [ ] not a question of the section",
  ].join("\n");
  it("reads the spec's checklist with its owner, its due and an answer", () => {
    expect(parseSpecQuestions(SPEC)).toEqual([
      { n: 1, line: 5, text: "Is the threshold set per product, or per variant? Default now: per product.", open: true, owner: "olena.k", due: "before sdd:design" },
      { n: 2, line: 6, text: "Who measures the baselines?", open: false, owner: "olena.k", due: "before release", answer: "the support team" },
    ]);
    expect(parseSpecQuestions("# Spec\n\nNo questions.\n")).toEqual([]);
  });
  it("reads the open items of sad.md's risks table: open questions and what is due before a step", () => {
    const SAD = [
      "## 11. Risks and technical debt",
      "",
      "| Risk / debt | Severity | Mitigation | Owner |",
      "|---|---|---|---|",
      "| Events are not versioned | High | Agree the format before `api` | taras.m (Backend lead) |",
      "| Per variant thresholds | Open question | Resolve before `data-model` | olena.k (PO) |",
      "| Size class | Open question | Re-confirm M at the gate | taras.m (Backend lead) |",
      "| The file grows | Low | Add retention later | oleh.b |",
      "",
    ].join("\n");
    expect(parseSadOpenItems(SAD).map((x) => [x.text, x.owner, x.before])).toEqual([
      ["Events are not versioned", "taras.m (Backend lead)", "api"],
      ["Per variant thresholds", "olena.k (PO)", "data-model"],
      ["Size class", "taras.m (Backend lead)", undefined],
    ]);
  });
  describe("settling an open item of sad.md's risks table", () => {
    const SAD = [
      "# Design",
      "",
      "## 11. Risks and technical debt",
      "",
      "| Risk / debt | Severity | Mitigation | Owner |",
      "|---|---|---|---|",
      "| Events are not versioned | High | Agree the format before `api` | taras.m (Backend lead) |",
      "| Per variant thresholds | Open question | Resolve before `data-model` | olena.k (PO) |",
      "| The file grows | Low | Add retention later | oleh.b |",
      "",
      "## 12. Glossary",
      "",
    ].join("\n");
    const how = { by: "taras.m", date: "2026-10-20" };

    it("marks the row settled with its outcome, so it is no longer open, and leaves every other line as it was", () => {
      const next = settleSadItem(SAD, "Events are not versioned", { ...how, outcome: "Agreed with the stock records owner: versioned events, retried until acknowledged" });
      expect(next.split("\n")[6]).toBe("| Events are not versioned | Settled | Settled on 2026-10-20 by taras.m: Agreed with the stock records owner: versioned events, retried until acknowledged | taras.m (Backend lead) |");
      expect(next.split("\n").filter((_, i) => i !== 6)).toEqual(SAD.split("\n").filter((_, i) => i !== 6));
      expect(parseSadOpenItems(next).map((x) => x.text)).toEqual(["Per variant thresholds"]);
    });

    it("marks an answer that needs a task, with its time, and reads it back", () => {
      const next = settleSadItem(SAD, "Events are not versioned", { ...how, work: "10:05", outcome: "Add a version | a retry" });
      expect(next.split("\n")[6]).toBe("| Events are not versioned | Settled | Settled on 2026-10-20 at 10:05 UTC by taras.m, needs a task: Add a version \\| a retry | taras.m (Backend lead) |");
      expect(parseSettledWork(next)).toEqual([{ text: "Events are not versioned", outcome: "Add a version | a retry", by: "taras.m", at: "2026-10-20T10:05:59Z" }]);
      expect(parseSettledWork(settleSadItem(SAD, "Events are not versioned", { ...how, outcome: "Nothing to build" }))).toEqual([]);
      const snapshot = buildTeamSnapshot({ team: "backend", slug: "notes", source: memorySource({ "docs/features/notes/sad.md": next }), commit: null, now: "2026-10-20T10:10:00Z" }).value!;
      expect(snapshot.settled_work).toHaveLength(1);
      expect(parseTeamSnapshot(JSON.stringify(snapshot), "x").issues).toEqual([]);
    });

    it("removes the row when it no longer applies", () => {
      const next = settleSadItem(SAD, "Per variant thresholds", { ...how, outcome: "Answered in the spec: per product", remove: true });
      expect(next).toBe(SAD.replace("| Per variant thresholds | Open question | Resolve before `data-model` | olena.k (PO) |\n", ""));
      expect(parseSadOpenItems(next).map((x) => x.text)).toEqual(["Events are not versioned"]);
    });

    it("keeps the table whole and the item settled whatever the outcome says", () => {
      const next = settleSadItem(SAD, "Events are not versioned", { ...how, outcome: "a | b\nsettled before `api` anyway" });
      expect(next.split("\n")[6]).toBe("| Events are not versioned | Settled | Settled on 2026-10-20 by taras.m: a \\| b settled before api anyway | taras.m (Backend lead) |");
      expect(parseSadOpenItems(next).map((x) => x.text)).toEqual(["Per variant thresholds"]);
    });

    it("refuses an item that is not open there, and an empty outcome", () => {
      expect(() => settleSadItem(SAD, "The file grows", { ...how, outcome: "x" })).toThrow(/no open item "The file grows"/);
      expect(() => settleSadItem(SAD, "Nothing like it", { ...how, outcome: "x" })).toThrow(/no open item/);
      expect(() => settleSadItem(SAD, "Events are not versioned", { ...how, outcome: "  " })).toThrow(/Write the outcome/);
    });
  });
  describe("the open questions an engine stage saved in its report", () => {
    // As SDD 2.3's api stage wrote them in contracts/api-sync-report.md (low-stock-alerts, 20 October 2026).
    const REPORT = [
      "## Drift check",
      "",
      "- [ ] not a question of the section",
      "",
      "## Open questions saved by this stage",
      "",
      "- [ ] **OQ-API-1**: Draw the branches the contract already answers: product not found in flows 3 and 5. Add `invalid_request` to SAD §8's error kinds. Owner: `sequences` / `design` (oleh.b). Due: before the contract is signed off.",
      "- [ ] **OQ-API-2**: The stock records and catalogue owners confirm the first-version rule. Owner: taras.m (Backend lead). Due: before `tasks`.",
      "- [x] **OQ-API-4**: Settled already. Owner: taras.m. Due: before `tasks`. — settled on 2026-10-20 by taras.m: yes",
      "",
      "## Lint",
      "",
    ].join("\n");

    it("reads each open one with its owner, and what it is due before: a step, or the sign-off of the stage's own step", () => {
      expect(parseStageOpenQuestions(REPORT, "api")).toEqual([
        { text: "OQ-API-1: Draw the branches the contract already answers: product not found in flows 3 and 5. Add `invalid_request` to SAD §8's error kinds.", severity: "Open question", mitigation: "Due: before the contract is signed off", owner: "oleh.b (sequences / design)", gate: "api" },
        { text: "OQ-API-2: The stock records and catalogue owners confirm the first-version rule.", severity: "Open question", mitigation: "Due: before `tasks`", owner: "taras.m (Backend lead)", before: "tasks" },
      ]);
      expect(parseStageOpenQuestions("# Report\n\nNo questions.\n", "api")).toEqual([]);
    });

    it("settles one by ticking it with the outcome, or removes it, leaving the rest as it was", () => {
      const how = { by: "oleh.b", date: "2026-10-21", outcome: "Flows 3 and 5 drawn; invalid_request added to §8" };
      const item = "OQ-API-1: Draw the branches the contract already answers: product not found in flows 3 and 5. Add `invalid_request` to SAD §8's error kinds.";
      const next = settleChecklistItem(REPORT, item, how);
      expect(next.split("\n")[6]).toBe(`${REPORT.split("\n")[6]!.replace("- [ ]", "- [x]")} — settled on 2026-10-21 by oleh.b: Flows 3 and 5 drawn; invalid_request added to §8`);
      expect(parseSettledWork(settleChecklistItem(REPORT, item, { ...how, work: "09:00" }))).toEqual([{ text: expect.stringMatching(/^OQ-API-1: Draw the branches/), outcome: how.outcome, by: "oleh.b", at: "2026-10-21T09:00:59Z" }]);
      expect(parseStageOpenQuestions(next, "api").map((q) => q.text.slice(0, 8))).toEqual(["OQ-API-2"]);
      expect(settleChecklistItem(REPORT, item, { ...how, remove: true }).split("\n")).toHaveLength(REPORT.split("\n").length - 1);
      expect(() => settleChecklistItem(REPORT, "OQ-API-9: nothing", how)).toThrow(/no open item/);
    });
  });
  it("publishes the design's open items and the api stage's in one list, each saying where it is written", () => {
    const dir = "docs/features/notes";
    const source = memorySource({
      [`${dir}/sad.md`]: "## 11. Risks and technical debt\n\n| Risk / debt | Severity | Mitigation | Owner |\n|---|---|---|---|\n| Size class | Open question | Re-confirm M | taras.m |\n",
      [`${dir}/contracts/api-sync-report.md`]: "## Open questions saved by this stage\n\n- [ ] **OQ-API-1**: Draw the flows. Owner: `design` (oleh.b). Due: before the contract is signed off.\n",
    });
    const items = buildTeamSnapshot({ team: "backend", slug: "notes", source, commit: "abc", now: "2026-10-21T10:00:00Z" }).value!.open_items;
    expect(items).toEqual([
      { text: "Size class", severity: "Open question", mitigation: "Re-confirm M", owner: "taras.m" },
      { text: "OQ-API-1: Draw the flows.", severity: "Open question", mitigation: "Due: before the contract is signed off", owner: "oleh.b (design)", gate: "api", file: "contracts/api-sync-report.md" },
    ]);
  });
});


describe("a table of open questions beside the risks", () => {
  const text = `## 11. Risks and technical debt

| Risk / debt | Severity | Mitigation | Owner |
|---|---|---|---|
| The file grows | Low | Size alert | oleh.b |

**Open questions**

| # | Open question (what the code assumes) | Where in the code | Owner | Settle before |
|---|---|---|---|---|
| OQ-1 | The email service's path | email.js | Email service owner (asked by taras.m) | ship |
| OQ-2 | The product page's path | delivery.js | Web lead (petro.v) | ship |

## 12. Glossary

| Term | Meaning |
|---|---|
| Open question | A word |
`;
  it("is read like the risks: each row a question with its owner and step", () => {
    expect(parseSadOpenItems(text)).toEqual([
      { text: "The email service's path", severity: "Open question", mitigation: "ship", owner: "Email service owner (asked by taras.m)", before: "ship" },
      { text: "The product page's path", severity: "Open question", mitigation: "ship", owner: "Web lead (petro.v)", before: "ship" },
    ]);
  });
  it("keeps the outcome of a settled one in its row", () => {
    const next = settleSadItem(text, "The product page's path", { by: "petro.v", date: "2026-12-24", outcome: "The web team owns /products/<id>" });
    expect(parseSadOpenItems(next).map((x) => x.text)).toEqual(["The email service's path"]);
    expect(next).toContain("| OQ-2 | The product page's path | delivery.js | Web lead (petro.v) | Settled on 2026-12-24 by petro.v: The web team owns /products/<id> |");
  });
});
