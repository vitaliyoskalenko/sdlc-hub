import { describe, expect, it } from "vitest";
import type { TestRun } from "../src/api.ts";
import { fixStep } from "../src/fix.tsx";

const run = (o: Partial<TestRun>): TestRun => ({ source: "ci", team: "web", result: "passed", at: "2026-12-29T15:20:30Z", ref: "feat/x@c4e1342", ...o });

describe("where a sent fix is", () => {
  it("waits for the tests until CI has a run of the pushed commit", () => {
    expect(fixStep("pending", [], "web", "x", "c4e1342")).toBe("tests");
    // An earlier commit, another team, and a run on somebody's computer say nothing about it.
    expect(fixStep("pending", [run({ ref: "feat/x@6934541" }), run({ team: "qa-web" }), run({ source: "local" })], "web", "x", "c4e1342")).toBe("tests");
  });
  it("then merges, or says the tests failed; the newest run counts", () => {
    expect(fixStep("pending", [run({})], "web", "x", "c4e1342")).toBe("merge");
    expect(fixStep("pending", [run({}), run({ result: "failed", at: "2026-12-29T15:25:00Z" })], "web", "x", "c4e1342")).toBe("failed");
  });
  it("is on its way to retest once main has it", () => {
    expect(fixStep("merged", [run({ result: "failed" })], "web", "x", "c4e1342")).toBe("retest");
  });
});
