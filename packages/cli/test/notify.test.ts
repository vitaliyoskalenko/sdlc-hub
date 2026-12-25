import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseNotifyState, type NotifyState } from "@sdlc-hub/core";
import { fixtures, materialize } from "@sdlc-hub/fixtures";
import { openProject } from "@sdlc-hub/git";
import { beforeAll, describe, expect, it } from "vitest";
import { notify, type NotifyOptions } from "../src/notify.ts";

const URL_ = "https://hooks.example.com/services/T0/B0/verysecret";
let base: Pick<NotifyOptions, "project" | "view">;
beforeAll(() => {
  const root = materialize(fixtures["demo"]!, mkdtempSync(join(tmpdir(), "hub-notify-"))).root;
  const p = openProject(root, { now: "2026-12-25T10:00:00.000Z" });
  base = { project: { ...p.project!, config: { ...p.project!.config, notify: { to: "slack", channel: "#product-hub" } } }, view: p.view };
});

/** One run on what the last one left in hub-state. */
async function run(state: NotifyState | undefined, o: { status?: number; body?: string; env?: NodeJS.ProcessEnv; send?: "everything"; more?: object } = {}) {
  const sent: { url: string; body: { text: string } }[] = [];
  let next = state;
  const r = await notify({
    project: { ...base.project, config: { ...base.project.config, notify: { ...base.project.config.notify!, ...(o.send ? { send: o.send } : {}), ...o.more } } },
    view: { ...base.view, hubState: { ...base.view.hubState!, read: (p) => (p === "notify/state.json" ? state && JSON.stringify(state) : base.view.hubState!.read(p)) } },
    env: o.env ?? { HUB_SLACK_WEBHOOK: URL_ },
    fetcher: (async (url: string, init: RequestInit) => {
      sent.push({ url, body: JSON.parse(String(init.body)) as { text: string } });
      return new Response(o.body ?? "ok", { status: o.status ?? 200 });
    }) as unknown as typeof fetch,
    write: (s) => (next = s),
  });
  return { r, sent, next: next! };
}

describe("hub notify", () => {
  it("greets the channel first, without a message for every old feature, then says only what changed", async () => {
    const first = await run(undefined);
    expect(first.sent).toHaveLength(1);
    expect(first.sent[0]!.body.text).toContain("writes here from now on");
    expect(parseNotifyState(JSON.stringify(first.next)).value).toBeTruthy();
    const quiet = await run(first.next);
    expect(quiet.sent).toHaveLength(0);
    // Yesterday the feature was a step behind.
    const [slug, note] = Object.entries(first.next.features).find(([, n]) => ["returned", "signoff", "ready"].includes(n.status))!;
    const later = await run({ ...first.next, features: { ...first.next.features, [slug]: { ...note, step: "specify", status: "running" } } });
    expect(later.sent[0]!.body.text).toContain(`/features/${slug}|`);
    expect(later.next.last).toHaveLength(2);
  });
  it("a message that did not go is said by the next run, and its error stands once and never holds the address", async () => {
    const first = (await run(undefined)).next;
    const slug = Object.entries(first.features).find(([, n]) => ["returned", "signoff", "ready"].includes(n.status))![0];
    const old = { ...first, features: { ...first.features, [slug]: { ...first.features[slug]!, step: "specify", status: "running" } } };
    const failed = await run(old, { status: 404, body: "channel_not_found" });
    expect(failed.r.ok).toBe(false);
    expect(failed.next.last[0]!.error).toBe("Slack answered 404: channel not found");
    const again = await run(failed.next, { status: 500, body: `oops ${URL_}` });
    expect(JSON.stringify([again.next, again.r])).not.toContain("verysecret");
    expect(again.next.last).toHaveLength(2);
    const sent = await run(again.next);
    expect(sent.sent[0]!.body.text).toContain(slug);
    expect(sent.next.last[0]!.error).toBeUndefined();
  });
  it("in quiet hours it neither writes nor forgets; a reminder is said once for its days", async () => {
    const first = (await run(undefined)).next;
    const [slug, note] = Object.entries(first.features).find(([, n]) => ["returned", "signoff", "ready"].includes(n.status))!;
    const old = { ...first, features: { ...first.features, [slug]: { ...note, step: "specify", status: "running" } } };
    const quiet = await run(old, { more: { quiet: { from: "09:00", to: "11:00", zone: "UTC" } } });
    expect(quiet.sent).toHaveLength(0);
    expect(quiet.next).toBe(old);
    const waits = { ...first, features: { ...first.features, [slug]: { ...note, since: "2026-12-20T10:00:00Z", told: "2026-12-20T10:00:00Z" } } };
    const again = await run(waits, { more: { remind_days: 3 } });
    expect(again.sent[0]!.body.text).toContain("still waits at");
    expect((await run(again.next, { more: { remind_days: 3 } })).sent).toHaveLength(0);
  });
  it("names the variable when the pipeline has none", async () => {
    const r = await run(undefined, { env: {} });
    expect(r.sent).toHaveLength(0);
    expect(r.next.last[0]!.error).toBe("The pipeline on main has no variable HUB_SLACK_WEBHOOK");
    expect(r.next.to).toBeUndefined();
  });
});
