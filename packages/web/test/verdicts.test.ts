import { describe, expect, it } from "vitest";
import { splitCriterion, verdictsOf } from "../src/qa.tsx";

type Matrix = Parameters<typeof verdictsOf>[0];
const matrix = { platforms: ["web", "android"], criteria: [{ id: "AC-01", text: "", cells: {} }, { id: "AC-02", text: "", cells: {} }], complete: false, open: [] } as Matrix;

describe("The verdicts QA marked, saved together", () => {
  it("sends only the marked cells, in the order of the table", () => {
    expect(verdictsOf(matrix, { "AC-02|web": { verdict: "na" }, "AC-01|android": { verdict: "pass" } })).toEqual({
      verdicts: [
        { ac: "AC-01", platform: "android", verdict: "pass" },
        { ac: "AC-02", platform: "web", verdict: "na" },
      ],
      reason: "",
    });
  });
  it("waits for the bug of every failed criterion", () => {
    const r = verdictsOf(matrix, { "AC-01|web": { verdict: "fail" }, "AC-02|web": { verdict: "fail", bug: "BUG-0001" } });
    expect(r.reason).toContain("AC-01");
    expect(r.reason).not.toContain("AC-02");
    expect(verdictsOf(matrix, { "AC-02|web": { verdict: "fail", bug: "BUG-0001" } })).toEqual({ verdicts: [{ ac: "AC-02", platform: "web", verdict: "fail", bugs: ["BUG-0001"] }], reason: "" });
  });
  it("sends what QA saw as a new bug, and waits until it is written", () => {
    const fail = { verdict: "fail" as const, bug: "new", severity: "high", team: "web" };
    expect(verdictsOf(matrix, { "AC-01|web": { ...fail, seen: "  " } }).reason).toContain("AC-01");
    expect(verdictsOf(matrix, { "AC-01|web": { ...fail, seen: " No price " } })).toEqual({ verdicts: [{ ac: "AC-01", platform: "web", verdict: "fail", newBug: { title: "No price", severity: "high", team: "web" } }], reason: "" });
  });
});

describe("A criterion as what is done and what must happen", () => {
  it("splits Given, When and Then", () => {
    expect(splitCriterion("Given an order under $50, When the page opens, Then they read: Delivery: $5")).toEqual({ when: "An order under $50. When the page opens", then: "Reads: Delivery: $5" });
  });
  it("keeps any other text whole", () => {
    expect(splitCriterion("A task has one assignee.")).toEqual({ when: "", then: "A task has one assignee." });
  });
});
