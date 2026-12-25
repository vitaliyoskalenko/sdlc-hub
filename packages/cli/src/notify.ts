// hub notify: in the pipeline (or workflow) on main, and in a scheduled one, it tells the team's messenger what changed
// since its last run. What it saw is kept in hub-state (notify/state.json), so a run that was skipped or failed loses
// nothing: the next one says it. The webhook's address comes from the CI variable only and is never printed.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { detectFeature, listFeatures, MESSENGER, NOTIFY_STATE, noteOf, notifyLines, notifyPayload, parseNotifyState, releaseView, type FeatureNote, type NotifyLine, type NotifyState, type Project, type ProjectView } from "@sdlc-hub/core";
import type { Line } from "@sdlc-hub/save";

const KEEP = 10;

export interface NotifyOptions {
  project: Project;
  view: ProjectView;
  env: NodeJS.ProcessEnv;
  fetcher?: typeof fetch;
  /** Keeps the new state in hub-state. */
  write: (state: NotifyState) => void;
}

/** Why a messenger did not take a message, in words that never hold the address. */
async function post(url: string, body: unknown, fetcher: typeof fetch, name: string): Promise<string | undefined> {
  try {
    if (!/^https?:$/.test(new URL(url).protocol)) return "The variable does not hold a web address";
  } catch {
    return "The variable does not hold a web address";
  }
  try {
    const r = await fetcher(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(15_000) });
    if (r.ok) return undefined;
    // The answer can repeat the address, so only a short word of it is shown: "channel_not_found", "invalid_payload".
    const word = /^[a-z][a-z_ ]{2,40}$/i.exec((await r.text()).trim())?.[0];
    return `${name} answered ${r.status}${word ? `: ${word.replace(/_/g, " ")}` : ""}`;
  } catch (e) {
    return (e as Error).name === "TimeoutError" ? `${name} did not answer in 15 seconds` : `${name} could not be reached from the pipeline`;
  }
}

export async function notify(o: NotifyOptions): Promise<{ ok: boolean; lines: Line[] }> {
  const { config, roles, flow } = o.project;
  if (!config.notify) return { ok: true, lines: [{ ok: true, text: "No messenger is chosen on Settings" }] };
  const { to, send = "needs" } = config.notify;
  const m = MESSENGER[to];
  const text = o.view.hubState?.read(NOTIFY_STATE);
  const was: NotifyState = (text ? parseNotifyState(text).value : undefined) ?? { schema_version: 1, features: {}, last: [] };
  const hello = was.to !== to;

  const features: Record<string, FeatureNote> = {};
  const found: NotifyLine[] = [];
  for (const slug of listFeatures(o.view.specs)) {
    const state = detectFeature(o.project, o.view, slug);
    const now = noteOf(state, releaseView(o.view.specs, flow, slug));
    features[slug] = now;
    if (!hello) found.push(...notifyLines({ state, roles, was: was.features[slug], now, send }));
  }
  if (!hello && !found.length) {
    if (JSON.stringify(features) !== JSON.stringify(was.features)) o.write({ ...was, features });
    return { ok: true, lines: [{ ok: true, text: "Nothing new to tell" }] };
  }

  const url = o.env[m.variable]?.trim();
  const greeting = "SDLC Hub writes here from now on.";
  const error = url ? await post(url, notifyPayload(to, config.project.name, hello ? greeting : found), o.fetcher ?? fetch, m.name) : `The pipeline on main has no variable ${m.variable}`;
  const at = new Date(o.view.now).toISOString().replace(/\.\d+Z$/, "Z");
  const entry = { at, text: hello ? greeting : `${found[0]!.title} ${found[0]!.text}`, ...(found.length > 1 ? { more: found.length - 1 } : {}), ...(error ? { error } : {}) };
  // A try that failed stands once, however often it is repeated.
  const last = [entry, ...(was.last[0]?.error ? was.last.slice(1) : was.last)].slice(0, KEEP);
  // Not sent: what was seen before stays, so the next run says it.
  o.write(error ? { ...was, last } : { schema_version: 1, to, features, last });
  return error
    ? { ok: false, lines: [{ ok: false, text: `Not sent: ${error}. The next run tries again` }] }
    : { ok: true, lines: [{ ok: true, text: hello ? `${m.name} got the first message` : `${m.name}: ${found.length} change${found.length === 1 ? "" : "s"}` }] };
}

/** The edit of a hub-state checkout that keeps the state. */
export const notifyStateEdit = (state: NotifyState) => (dir: string) => {
  const path = join(dir, NOTIFY_STATE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
  return true;
};
