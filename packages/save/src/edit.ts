// A light edit of a feature's document from the site: checked first (analyzeEdit, the hub's own reading of the two
// texts), then saved as one merge request in the person's name. The save is built again on main of the remote: the
// edit is merged into a newer text when the document changed since it was opened, and judged again there.

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analyzeEdit, composeEdit, editScope, listDocuments, signoffChange, wordingOffered, type Change, type EditAnalysis, type EditScope, type FeatureState, type FileSource, type Finding, type Project } from "@sdlc-hub/core";
import { Unchanged } from "./index.ts";
import { checkedSave, feature, isOutcome, NotReady, type FeatureSaveInput, type SaveOutcome } from "./signoff.ts";

/** A three-way merge of one text: the person's edit and main's newer text, from what the person opened. */
export function mergeText(base: string, mine: string, theirs: string): string | undefined {
  const dir = mkdtempSync(join(tmpdir(), "hub-edit-"));
  try {
    writeFileSync(join(dir, "mine"), mine);
    writeFileSync(join(dir, "base"), base);
    writeFileSync(join(dir, "theirs"), theirs);
    const m = spawnSync("git", ["merge-file", "-p", join(dir, "mine"), join(dir, "base"), join(dir, "theirs")], { encoding: "utf8" });
    return m.status === 0 ? m.stdout : undefined;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type EditRequest = Omit<FeatureSaveInput, "saver"> & { path: unknown; base: unknown; text: unknown };

const SAFE_PATH = (p: string) => !!p && !p.startsWith("/") && !p.includes("\\") && !p.includes("\0") && !p.split("/").some((x) => x === "" || x === "." || x === "..");

/** The parts of an edit request, checked: the feature, the document, what the person may edit of it, and the new text. */
function request(i: EditRequest): { slug: string; state: FeatureState; path: string; scope: EditScope; base: string; next: string } | Extract<SaveOutcome, { ok: false }> {
  const f = feature(i);
  if (isOutcome(f)) return f as Extract<SaveOutcome, { ok: false }>;
  if (typeof i.path !== "string" || !SAFE_PATH(i.path) || typeof i.base !== "string" || typeof i.text !== "string") return { ok: false, code: "bad-input", error: "Give the document, the text you opened and your text" };
  const path = i.path;
  const doc = listDocuments(i.local, f.slug).find((d) => d.path === path);
  if (!doc) return { ok: false, code: "no-feature", error: `${f.slug} has no document ${path}` };
  const scope = editScope(i.project, i.local, f.slug, path, i.user, doc.owner);
  if (scope.kind === "none") return { ok: false, code: "refused", error: scope.why };
  let next: string;
  try {
    next = composeEdit(i.base, scope, i.text);
  } catch (e) {
    return { ok: false, code: "bad-input", error: (e as Error).message };
  }
  return { slug: f.slug, state: f.state, path, scope, base: i.base, next };
}

/** What an edit would do, judged on this checkout. Saves nothing. */
export function checkEdit(i: EditRequest): { ok: true; scope: EditScope; analysis: EditAnalysis; offered: boolean } | Extract<SaveOutcome, { ok: false }> {
  const r = request(i);
  if (isOutcome(r)) return r;
  const analysis = analyzeEdit({ project: i.project, specs: i.local, state: r.state, slug: r.slug, path: r.path, user: i.user, scope: r.scope, base: r.base, next: r.next });
  return { ok: true, scope: r.scope, analysis, offered: wordingOffered(analysis) };
}

const findingsOf = (a: EditAnalysis, user: string, path: string, guardToo: boolean): Finding[] =>
  a.findings.filter((x) => x.level === "block" && (guardToo || !x.guard)).map((x) => ({ user, path, reason: x.text, ...(x.line ? { line: x.line } : {}) }));

/**
 * Saves the edit. With `wording` (the person's word that only the wording changed), the same merge request signs
 * again the gates the person owns that approved the old text, and confirms the documents it would mark that are the
 * person's to confirm: for the spec, the PO's "only the wording changed".
 */
export async function saveDocumentEdit(i: FeatureSaveInput & { path: unknown; base: unknown; text: unknown; wording?: unknown }): Promise<SaveOutcome> {
  const r = request(i);
  if (isOutcome(r)) return r;
  if (i.wording !== undefined && typeof i.wording !== "boolean") return { ok: false, code: "bad-input", error: "wording is true or false" };
  const { slug, state, path, scope, base, next } = r;
  const full = `docs/features/${slug}/${path}`;
  if (next === base) return { ok: false, code: "unchanged", error: "Nothing changed" };
  const local = analyzeEdit({ project: i.project, specs: i.local, state, slug, path, user: i.user, scope, base, next });
  const blocked = findingsOf(local, i.user, full, true);
  if (blocked.length) return { ok: false, code: "bad-input", error: "Fix these first", findings: blocked };
  const wording = i.wording === true;
  if (local.wordingRequired && !wording)
    return { ok: false, code: "bad-input", error: `The site changes only the wording of a story or criterion. Say that the meaning stays the same, or run ${local.step ?? "the step"} in the assistant for a change of meaning` };
  if (i.saver.refresh().some((x) => x.state === "pending" && x.user === i.user && x.meta?.["kind"] === "edit" && x.meta?.["slug"] === slug && x.meta?.["path"] === path))
    return { ok: false, code: "pending", error: `Your earlier edit of ${path} is still waiting to merge` };

  const name = path.replace(/\.md$/, "").replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  return checkedSave(i.saver, i.user, {
    label: `edit-${name}-${slug}`,
    title: `Edit ${path} of ${slug}${wording ? " (wording)" : ""}`,
    meta: { kind: "edit", slug, path, ...(wording ? { wording: "yes" } : {}) },
    build: (main, p) => {
      const theirs = main.read(full);
      if (theirs === undefined) throw new NotReady(`${path} is not on main`);
      // Someone changed the document since it was opened: the edit goes onto the newer text, or says it cannot.
      const merged = theirs === base ? next : mergeText(base, next, theirs);
      if (merged === undefined) throw new NotReady(`${path} changed on main since you opened it, in the lines you edited. Copy your text, open the document again and redo your change`);
      if (merged === theirs) throw new Unchanged(`main has this text of ${path} already`);
      // Judged again on main; the guard's own check follows in checkedSave, with its findings.
      const a = analyzeEdit({ project: p, specs: main, state, slug, path, user: i.user, scope, base: theirs, next: merged });
      const again = findingsOf(a, i.user, full, false);
      if (again.length) throw new NotReady(again.map((x) => x.reason).join("; "));
      const changes: Change[] = [{ path: full, base: theirs, next: merged }];
      if (!wording || !wordingOffered(a)) return changes;
      return [...changes, ...wordingEntries(p, main, slug, full, merged, i.user, i.at, a)];
    },
    fallback: i.project,
  });
}

/** The sign-offs and confirmations the person's "only the wording changed" adds, as one change of signoffs.yaml. */
function wordingEntries(p: Project, main: FileSource, slug: string, full: string, merged: string, user: string, at: string, a: EditAnalysis): Change[] {
  const signoffs = `docs/features/${slug}/hub/signoffs.yaml`;
  let text = main.read(signoffs);
  const view: FileSource = { ...main, read: (x: string) => (x === full ? merged : x === signoffs ? text : main.read(x)) };
  const add = (c: Change) => {
    text = c.next;
  };
  for (const s of a.stale.filter((x) => x.resign)) add(signoffChange(p, view, slug, user, { decision: "pass", step: s.step }, at));
  const covered = a.marks.filter((m) => m.covered);
  if (covered.length) {
    const po = p.roles.people.find((x) => x.user === user)?.roles.includes("po");
    // The PO's "only the wording changed" covers every document built on the spec; an owner confirms their own steps.
    if (full.endsWith("/spec.md") && po && !a.earlier) add(signoffChange(p, view, slug, user, { decision: "confirm", step: "clarify", file: full }, at));
    else for (const step of [...new Set(covered.map((m) => m.step))]) add(signoffChange(p, view, slug, user, { decision: "confirm", step, file: full }, at));
  }
  const before = main.read(signoffs);
  return text === before ? [] : [{ path: signoffs, ...(before !== undefined ? { base: before } : {}), next: text! }];
}
