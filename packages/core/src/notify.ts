// Messages to the team's messenger. The pipeline on main runs `hub notify`: it compares each feature with what the last
// run saw (kept in hub-state) and sends one message with what changed. The address of the channel is a secret of the
// host's CI and is never in a file, on the site or in a log.

import { z } from "zod";
import type { FeatureState } from "./detect.ts";
import { parseJson } from "./parse.ts";
import { isoTime } from "./schema/common.ts";
import type { Release } from "./schema/feature.ts";
import type { MESSENGERS, NOTIFY_SEND, Roles } from "./schema/project.ts";

export type Messenger = (typeof MESSENGERS)[number];
export type NotifySend = (typeof NOTIFY_SEND)[number];

export const MESSENGER: Record<Messenger, { name: string; variable: string }> = {
  slack: { name: "Slack", variable: "HUB_SLACK_WEBHOOK" },
  discord: { name: "Discord", variable: "HUB_DISCORD_WEBHOOK" },
  rocketchat: { name: "Rocket.Chat", variable: "HUB_ROCKETCHAT_WEBHOOK" },
};

export const NOTIFY_STATE = "notify/state.json";

const noteSchema = z.object({
  step: z.string(),
  status: z.string(),
  bugs: z.record(z.string(), z.string()),
  red: z.array(z.string()),
  late: z.number(),
  go: z.string().optional(),
  stage: z.number().optional(),
  /** Since when the step stands so, and when its people were last told. */
  since: isoTime.optional(),
  told: isoTime.optional(),
});
/** What the messages say about a feature, as one run saw it. */
export type FeatureNote = z.output<typeof noteSchema>;

const stateSchema = z.object({
  schema_version: z.literal(1),
  /** The messenger the last message reached; another one starts again with a greeting. */
  to: z.string().optional(),
  features: z.record(z.string(), noteSchema),
  /** The last messages, newest first, for Settings. */
  last: z.array(z.object({ at: isoTime, text: z.string(), more: z.number().optional(), error: z.string().optional() })),
});
export type NotifyState = z.output<typeof stateSchema>;
export const parseNotifyState = (text: string) => parseJson(stateSchema, text, NOTIFY_STATE);

export interface NotifyLine {
  slug: string;
  title: string;
  /** What happened, after the feature's name: "came back to Check: no unread badge". */
  text: string;
  /** Who moves next, by name. */
  who: string[];
}

const STEP: Record<string, string> = {
  specify: "Spec", clarify: "Questions", epic: "Size", "ux-flows": "Flows", "tech-design": "Tech design", "data-model": "Schema", api: "API", screens: "Screens",
  tasks: "Tasks", sprint: "Sprint", "plan-tests": "Test plan", implement: "Build", review: "Review", ship: "Merge", staging: "Staging", verify: "Check",
  autotests: "Autotests", "qa-final": "Final check", accept: "Accept", release: "Release",
};
export const stepName = (id: string) => STEP[id] ?? id;
const oneLine = (s: string, max = 160) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

export function noteOf(st: FeatureState, release: Pick<Release, "go" | "rollout">): FeatureNote {
  return {
    step: st.current,
    status: st.steps.find((s) => s.id === st.current)?.status ?? "done",
    bugs: Object.fromEntries(st.bugs.map((b) => [b.id, b.status])),
    red: st.redCi.map((r) => r.team).sort(),
    late: st.questions.filter((q) => q.open && q.overdue).length,
    ...(release.go ? { go: release.go.value } : {}),
    ...(release.rollout ? { stage: release.rollout.stage } : {}),
  };
}

const DAY = 86_400_000;
const WAITS = ["returned", "signoff", "blocked", "missed", "ready"];

/** The note with its times: a step that did not move keeps them. */
export function timedNote(now: FeatureNote, was: FeatureNote | undefined, at: string): FeatureNote {
  const stood = was?.step === now.step && was.status === now.status;
  return { ...now, since: (stood && was.since) || at, told: (stood && was.told) || at };
}

/** A step that still waits for its people after so many days, said again; undefined when it is not time. */
export function reminder(o: { state: FeatureState; roles: Roles; note: FeatureNote; days: number; at: string }): NotifyLine | undefined {
  const { state, note } = o;
  if (!WAITS.includes(note.status) || !note.since || !note.told || Date.parse(o.at) - Date.parse(note.told) < o.days * DAY) return undefined;
  const n = Math.floor((Date.parse(o.at) - Date.parse(note.since)) / DAY);
  const who = state.steps.find((s) => s.id === state.current)?.waitingOn ?? [];
  if (!who.length) return undefined;
  return { slug: state.slug, title: state.title ?? state.slug, text: `still waits at ${stepName(note.step)}, ${n} day${n === 1 ? "" : "s"}`, who: [...new Set(who.map((u) => o.roles.people.find((p) => p.user === u)?.name ?? u))] };
}

/** Whether messages wait now: inside the quiet hours of the project's time zone, or on its weekend. */
export function quietNow(q: { from: string; to: string; zone: string; weekends?: boolean } | undefined, at: Date): boolean {
  if (!q) return false;
  const part = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: q.zone, ...o }).format(at);
  if (q.weekends && ["Sat", "Sun"].includes(part({ weekday: "short" }))) return true;
  const t = part({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return q.from <= q.to ? t >= q.from && t < q.to : t >= q.from || t < q.to;
}

/** What to say about one feature since the last run. A feature not seen before counts as new. */
export function notifyLines(o: { state: FeatureState; roles: Roles; was: FeatureNote | undefined; now: FeatureNote; send: NotifySend }): NotifyLine[] {
  const { state, was, now, send } = o;
  const title = state.title ?? state.slug;
  const name = (u: string | undefined) => (u ? (o.roles.people.find((p) => p.user === u)?.name ?? u) : undefined);
  const names = (us: (string | undefined)[]) => [...new Set(us.map(name).filter((x): x is string => !!x))];
  const out: NotifyLine[] = [];
  const add = (kind: "needs" | "releases" | "other", text: string, who: string[] = []) => {
    if (send === "everything" || send === kind) out.push({ slug: state.slug, title, text: oneLine(text), who });
  };
  const at = state.steps.find((s) => s.id === state.current);
  if (now.step === "released") {
    if (was?.step !== "released") add("releases", "is released");
  } else if (!was || was.step !== now.step || was.status !== now.status) {
    const who = names(at?.waitingOn ?? []);
    const moved = was?.step !== now.step;
    if (now.status === "returned") add("needs", `came back to ${stepName(now.step)}${at?.reason ? `: ${at.reason}` : ""}`, who);
    else if (now.status === "signoff") add("needs", `needs a sign-off: ${stepName(now.step)}`, who);
    else if (now.status === "blocked" || now.status === "missed") add("needs", `is stopped at ${stepName(now.step)}${at?.reason ? `: ${at.reason}` : ""}`, who);
    else if (now.status === "ready") add("needs", `is ready for ${stepName(now.step)}`, who);
    else if (moved) add("other", `is at ${stepName(now.step)}`);
  }
  for (const b of state.bugs) {
    const before = was?.bugs[b.id];
    if (before === b.status) continue;
    const lead = state.bugWork.find((x) => x.id === b.id)?.lead;
    if (before === undefined && b.status === "open") add("needs", `has a new ${b.severity} bug, ${b.id}: ${b.title}`, names([lead]));
    else if (b.status === "retest") add("needs", `${b.id} is fixed and needs a retest: ${b.title}`);
    else if (before !== undefined) add("other", `${b.id} is ${b.status}: ${b.title}`);
  }
  for (const r of state.redCi) if (!was?.red.includes(r.team)) add("needs", `has a red pipeline in ${r.team}`, names([r.lead]));
  if (now.late > (was?.late ?? 0)) add("needs", `has ${now.late} overdue question${now.late === 1 ? "" : "s"}`, names(state.questions.filter((q) => q.open && q.overdue).map((q) => q.user)));
  if (now.go && now.go !== was?.go) add("releases", now.go === "go" ? "has the go for release" : "has a no-go");
  if (now.stage !== undefined && now.stage !== was?.stage && now.step !== "released") add("releases", `is at ${now.stage}% of the rollout`);
  return out;
}

const SITE = "http://127.0.0.1:4173";
const MAX_LINES = 12;

/** The body of the POST to the messenger's webhook. Names never become mentions, and the documents' text no markup. */
export function notifyPayload(to: Messenger, project: string, lines: NotifyLine[] | string): Record<string, unknown> {
  const slack = to === "slack";
  // Slack escapes these three; in Discord and Rocket.Chat a backslash keeps markdown as it is written.
  const plain = (s: string) => (slack ? s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") : s.replace(/([\\*_~`|[\]<>])/g, "\\$1")).replace(/@/g, "@\u200b");
  const bold = (s: string) => (to === "discord" ? `**${s}**` : `*${s}*`);
  const link = (l: NotifyLine) => {
    const url = `${SITE}/features/${l.slug}`;
    return slack ? `<${url}|${plain(l.title)}>` : `[${plain(l.title)}](${url})`;
  };
  const body =
    typeof lines === "string"
      ? [plain(lines)]
      : [
          ...lines.slice(0, MAX_LINES).map((l) => `${link(l)} ${plain(l.text)}${l.who.length ? `. ${bold(plain(l.who.join(", ")))}, your move` : ""}`),
          ...(lines.length > MAX_LINES ? [`and ${lines.length - MAX_LINES} more in the hub`] : []),
        ];
  let text = `${bold(plain(project))}\n${body.join("\n")}`;
  if (to !== "discord") return { text };
  // Discord takes 2000 characters at most: whole lines go.
  while (text.length > 1950) text = `${text.slice(0, text.lastIndexOf("\n", text.length - 3))}\n…`;
  return { content: text, allowed_mentions: { parse: [] }, flags: 4 };
}
