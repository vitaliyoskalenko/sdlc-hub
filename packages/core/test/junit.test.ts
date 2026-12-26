import { describe, expect, it } from "vitest";
import { parseJunit, parseTestRun, testsOf } from "../src/index.ts";

describe("a test report", () => {
  it("is read from JUnit XML: names, results, reasons and times", () => {
    // What `node --test --test-reporter=junit` writes.
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<testsuites>
	<testcase name="the backend is up" time="0.036" classname="test"/>
	<testcase name="TC-0002 (AC-03): &quot;not theirs&quot; &lt;404&gt;" time="0.002" classname="test" failure="200 !== 404">
		<failure type="testCodeFailure" message="Expected values to be strictly equal:&#10;&#10;200 !== 404">
[Error] { code: 'ERR_ASSERTION' }
		</failure>
	</testcase>
	<testcase name='later' classname="a > b"><skipped type="skipped"/></testcase>
	<testcase name="cdata"><error><![CDATA[a < b && c]]></error></testcase>
</testsuites>`;
    expect(parseJunit(xml)).toEqual([
      { name: "the backend is up", result: "passed", ms: 36 },
      { name: 'TC-0002 (AC-03): "not theirs" <404>', result: "failed", message: "Expected values to be strictly equal:\n\n200 !== 404", ms: 2 },
      { name: "later", result: "skipped" },
      { name: "cdata", result: "failed", message: "a < b && c" },
    ]);
    expect(parseJunit("<html>no report</html>")).toEqual([]);
  });
  it("keeps the failed first, counts all of them, and fits the record of a run", () => {
    const all = [...Array.from({ length: 5 }, (_, i) => ({ name: `t${i}`, result: "passed" as const })), { name: "bad", result: "failed" as const, message: "no" }];
    const r = testsOf(all, 3);
    expect(r).toEqual({ passed: 5, failed: 1, skipped: 0, tests: [{ name: "bad", result: "failed", message: "no" }, { name: "t0", result: "passed" }, { name: "t1", result: "passed" }] });
    expect(parseTestRun(JSON.stringify({ source: "ci", team: "qa-api", result: "failed", at: "2026-12-26T10:00:00Z", ...r }), "t").issues).toEqual([]);
  });
});
