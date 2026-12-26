// The report file of a test run (JUnit XML), read after the tests of a pipeline or of a local run. HUB_TEST_REPORT
// names the file or folder; without it the hub looks where the common tools write.

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";
import { parseJunit, testsOf, type TestResult } from "@sdlc-hub/core";

const USUAL = ["junit.xml", "report.xml", "test-results", "reports", "build/test-results", "app/build/test-results"];
const MAX_FILES = 500;
const MAX_BYTES = 20 * 1024 * 1024;

/** The counts and the tests of the run, or undefined when it left no report. `since` leaves an older run's files out. */
export function readTestReport(cwd: string, named?: string, since = 0): ReturnType<typeof testsOf> | undefined {
  const wanted = (named?.trim() ? named.split(",").map((p) => p.trim()) : USUAL).filter((p) => p && !isAbsolute(p) && !normalize(p).startsWith(".."));
  const files: string[] = [];
  const walk = (path: string) => {
    if (files.length >= MAX_FILES) return;
    let st;
    try {
      // A link could lead out of the repository.
      st = lstatSync(path);
    } catch {
      return;
    }
    if (st.isDirectory()) for (const f of readdirSync(path).sort()) f !== "node_modules" && walk(join(path, f));
    else if (st.isFile() && path.endsWith(".xml") && st.size <= MAX_BYTES && st.mtimeMs >= since) files.push(path);
  };
  for (const p of wanted) walk(join(cwd, p));
  const all: TestResult[] = files.flatMap((f) => parseJunit(readFileSync(f, "utf8")));
  return all.length ? testsOf(all) : undefined;
}
