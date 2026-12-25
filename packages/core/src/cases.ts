// QA's test cases: one small file each, hub/cases/TC-0001.yaml in the feature. QA adds them by hand on the site or with
// the assistant (/hub:cases). They say what to check for a criterion; the verdicts stay in verification.yaml.

import { stringify } from "yaml";
import type { Change } from "./access.ts";
import { parseTestCase } from "./files.ts";
import type { TestCase } from "./schema/feature.ts";
import type { FileSource } from "./source.ts";

export type CaseInput = Omit<TestCase, "schema_version" | "by" | "at">;
export const CASE_ID = /^TC-\d{4,}$/;
export const casesDir = (slug: string) => `docs/features/${slug}/hub/cases`;
export const casePath = (slug: string, id: string) => `${casesDir(slug)}/${id}.yaml`;

export function readCases(specs: FileSource, slug: string): (TestCase & { id: string })[] {
  return specs.list(casesDir(slug)).sort().flatMap((p) => {
    const id = /\/(TC-\d{4,})\.yaml$/.exec(p)?.[1];
    const c = id ? parseTestCase(specs.read(p) ?? "", p).value : undefined;
    return id && c ? [{ id, ...c }] : [];
  });
}

const clean = (c: CaseInput): CaseInput => ({
  title: c.title.trim(),
  ...(c.ac ? { ac: c.ac } : {}),
  ...(c.on?.length ? { on: c.on } : {}),
  ...(c.steps?.trim() ? { steps: c.steps.trim() } : {}),
  expect: c.expect.trim(),
  run: c.run,
  ...(c.test?.trim() ? { test: c.test.trim() } : {}),
  ...(c.from ? { from: c.from } : {}),
});

function write(path: string, c: CaseInput, user: string, at: string, base?: string): Change {
  const next = stringify({ schema_version: 1, ...clean(c), by: user, at }, { lineWidth: 0 });
  const r = parseTestCase(next, path);
  if (!r.value) throw new Error(r.issues.map((i) => i.message).join("; "));
  return { path, ...(base !== undefined ? { base } : {}), next };
}

/** New cases, numbered after the highest one of the feature. Two saved at the same moment collide, and one is saved again. */
export function caseAddChanges(specs: FileSource, slug: string, cases: CaseInput[], user: string, at: string): Change[] {
  if (!cases.length) throw new Error("Give at least one case");
  const highest = specs.list(casesDir(slug)).reduce((n, p) => Math.max(n, Number(/\/TC-(\d+)\.yaml$/.exec(p)?.[1] ?? 0)), 0);
  const have = new Set(readCases(specs, slug).map((c) => c.title.toLowerCase()));
  return cases.map((c, i) => {
    if (have.has(c.title.trim().toLowerCase())) throw new Error(`There is a case "${c.title.trim()}" already`);
    have.add(c.title.trim().toLowerCase());
    return write(casePath(slug, `TC-${String(highest + 1 + i).padStart(4, "0")}`), c, user, at);
  });
}

/** Another text for a case, or null to remove it. */
export function caseEditChange(specs: FileSource, slug: string, id: string, edit: CaseInput | null, user: string, at: string): Change {
  const path = casePath(slug, id);
  const base = CASE_ID.test(id) ? specs.read(path) : undefined;
  if (base === undefined) throw new Error(`There is no case ${id}`);
  return edit ? write(path, edit, user, at, base) : { path, base };
}
