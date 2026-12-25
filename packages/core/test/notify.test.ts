import { describe, expect, it } from "vitest";
import type { FeatureState } from "../src/detect.ts";
import { MESSENGER, noteOf, notifyLines, notifyPayload, parseNotifyState, quietNow, reminder, timedNote, type FeatureNote, type NotifySend } from "../src/notify.ts";
import type { Roles } from "../src/schema/project.ts";

const roles = { schema_version: 1, people: [{ user: "iryna.s", name: "Iryna S.", roles: ["qa"] }, { user: "petro.v", name: "Petro V.", roles: ["dev"] }] } as Roles;
const feature = (o: { current?: string; status?: string; waitingOn?: string[]; reason?: string } & Partial<FeatureState> = {}): FeatureState => {
  const { current = "verify", status = "ready", waitingOn = ["iryna.s"], reason, ...rest } = o;
  return { slug: "low-stock", title: "Low stock alerts", current, steps: [{ id: current, role: "qa", status, waitingOn, ...(reason ? { reason } : {}) }], bugs: [], bugWork: [], redCi: [], questions: [], ...rest } as unknown as FeatureState;
};
const lines = (state: FeatureState, was: FeatureNote | undefined, send: NotifySend = "everything", release = {}) => notifyLines({ state, roles, was, now: noteOf(state, release), send });
const text = (...a: Parameters<typeof lines>) => lines(...a).map((l) => `${l.text}${l.who.length ? ` (${l.who.join(", ")})` : ""}`);

describe("what the messenger is told", () => {
  it("says nothing when nothing changed", () => {
    const st = feature();
    expect(lines(st, noteOf(st, {}))).toEqual([]);
  });
  it("names the step and who moves next: a return with its reason, a sign-off, a step that is ready", () => {
    const was = noteOf(feature({ current: "staging", status: "running" }), {});
    expect(text(feature({ status: "returned", reason: "no unread badge" }), was, "needs")).toEqual(["came back to Check: no unread badge (Iryna S.)"]);
    expect(text(feature({ status: "signoff" }), was, "needs")).toEqual(["needs a sign-off: Check (Iryna S.)"]);
    expect(text(feature(), was, "needs")).toEqual(["is ready for Check (Iryna S.)"]);
  });
  it("tells of bugs once, to the lead who fixes and then for the retest", () => {
    const bug = { id: "BUG-0031", title: "No badge", severity: "high", status: "open", team: "web" };
    const work = [{ id: "BUG-0031", title: "No badge", team: "web", lead: "petro.v", fixed: false }];
    const st = feature({ bugs: [bug], bugWork: work } as unknown as FeatureState);
    const was = noteOf(feature(), {});
    expect(text(st, was, "needs")).toEqual(["has a new high bug, BUG-0031: No badge (Petro V.)"]);
    const fixed = feature({ bugs: [{ ...bug, status: "retest" }], bugWork: work } as unknown as FeatureState);
    expect(text(fixed, noteOf(st, {}), "needs")).toEqual(["BUG-0031 is fixed and needs a retest: No badge"]);
    const closed = feature({ bugs: [{ ...bug, status: "closed" }] } as unknown as FeatureState);
    expect(text(closed, noteOf(fixed, {}), "needs")).toEqual([]);
    expect(text(closed, noteOf(fixed, {}))).toEqual(["BUG-0031 is closed: No badge"]);
  });
  it("only releases: the go, the rollout and the release, and nothing else", () => {
    const at = { at: "2026-12-25T10:00:00Z" };
    const st = feature({ current: "release", status: "running" });
    const was = noteOf(feature({ current: "accept", status: "signoff" }), {});
    expect(text(st, was, "releases", { go: { value: "go", user: "x", ...at }, rollout: { stage: 10 } })).toEqual(["has the go for release", "is at 10% of the rollout"]);
    expect(text(feature({ current: "released" }), noteOf(st, {}), "releases")).toEqual(["is released"]);
  });
  it("a red pipeline and an overdue question are told when they start, not on every run", () => {
    const st = feature({ redCi: [{ team: "web", lead: "petro.v" }], questions: [{ from: "spec", text: "Q", open: true, overdue: true, user: "iryna.s" }] } as unknown as FeatureState);
    expect(text(st, noteOf(feature(), {}), "needs")).toEqual(["has a red pipeline in web (Petro V.)", "has 1 overdue question (Iryna S.)"]);
    expect(lines(st, noteOf(st, {}))).toEqual([]);
  });
});

describe("quiet hours and reminders", () => {
  it("quiet runs over midnight in the project's time zone, and over the weekend", () => {
    const q = { from: "20:00", to: "08:00", zone: "Europe/Kyiv" };
    // Kyiv is two hours ahead of UTC in December; the 25th of 2026 is a Friday.
    expect(["17:59", "18:00", "23:00"].map((t) => quietNow(q, new Date(`2026-12-25T${t}:00Z`)))).toEqual([false, true, true]);
    expect(["05:59", "06:00"].map((t) => quietNow(q, new Date(`2026-12-25T${t}:00Z`)))).toEqual([true, false]);
    expect(quietNow({ ...q, weekends: true }, new Date("2026-12-26T12:00:00Z"))).toBe(true);
    expect(quietNow(q, new Date("2026-12-26T12:00:00Z"))).toBe(false);
    expect(quietNow(undefined, new Date())).toBe(false);
  });
  it("a step that still waits is said again after the days, counted from the last time", () => {
    const st = feature();
    const first = timedNote(noteOf(st, {}), undefined, "2026-12-20T10:00:00Z");
    const later = (at: string, was = first) => reminder({ state: st, roles, note: timedNote(noteOf(st, {}), was, at), days: 2, at });
    expect(later("2026-12-21T10:00:00Z")).toBeUndefined();
    expect(later("2026-12-23T10:00:00Z")).toMatchObject({ text: "still waits at Check, 3 days", who: ["Iryna S."] });
    expect(later("2026-12-24T10:00:00Z", { ...first, told: "2026-12-23T10:00:00Z" })).toBeUndefined();
    const run = feature({ status: "running" });
    expect(reminder({ state: run, roles, note: timedNote(noteOf(run, {}), undefined, "2026-12-01T00:00:00Z"), days: 1, at: "2026-12-24T10:00:00Z" })).toBeUndefined();
  });
});

describe("the message of each messenger", () => {
  const l = { slug: "low-stock", title: "Alerts <b> & [x]", text: "came back to Check: @here *look*", who: ["Iryna S."] };
  it("links the feature and lets no text of a document become markup or a mention", () => {
    const slack = notifyPayload("slack", "Shop", [l])["text"] as string;
    expect(slack).toContain("<http://127.0.0.1:4173/features/low-stock|Alerts &lt;b&gt; &amp; [x]>");
    expect(slack).toContain("*Iryna S.*, your move");
    const discord = notifyPayload("discord", "Shop", [l]);
    expect(discord["allowed_mentions"]).toEqual({ parse: [] });
    expect(discord["content"]).toContain("\\*look\\*");
    for (const t of [slack, discord["content"] as string, notifyPayload("rocketchat", "Shop", [l])["text"] as string]) expect(t).not.toContain("@here");
  });
  it("says how many more there are, and stays inside Discord's 2000 characters", () => {
    expect(notifyPayload("slack", "Shop", Array(20).fill(l))["text"]).toContain("and 8 more in the hub");
    const long = notifyPayload("discord", "Shop", Array(12).fill({ ...l, text: "x".repeat(400) }))["content"] as string;
    expect(long.length).toBeLessThanOrEqual(2000);
    expect(long.endsWith("…")).toBe(true);
  });
  it("keeps each address in a variable of its own", () => {
    expect(Object.values(MESSENGER).map((m) => m.variable)).toEqual(["HUB_SLACK_WEBHOOK", "HUB_DISCORD_WEBHOOK", "HUB_ROCKETCHAT_WEBHOOK"]);
  });
  it("reads its own state and refuses another", () => {
    expect(parseNotifyState('{"schema_version":1,"features":{},"last":[]}').value).toBeTruthy();
    expect(parseNotifyState("{}").value).toBeUndefined();
  });
});
