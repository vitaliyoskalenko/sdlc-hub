// What needs a look: the features whose step moved since this person last looked, and a browser notification when
// a new action reaches them while the site is in the background. Both are kept in this browser only.

import { useEffect, useRef, useState } from "preact/hooks";
import type { ProjectInfo, Summary } from "./api.ts";
import type { Action } from "./home.tsx";
import { STATUS } from "./text.ts";
import { showToast } from "./ui.tsx";
import { SAMPLE } from "./where.ts";

const read = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* kept for this visit only */
  }
};

export interface Seen {
  /** What changed in a feature since this person last looked, or null. */
  changed: (slug: string) => string | null;
  /** How many features changed. */
  count: number;
  mark: (slug: string) => void;
  markAll: () => void;
}

const stateOf = (f: Summary) => (f.released ? "released|done" : `${f.current}|${f.status}`);

/** The first visit takes everything as seen; later visits compare with what was seen. */
export function useSeen(project: ProjectInfo | null, user: string | undefined, features: Summary[] | null): Seen {
  const key = project && user ? `hub.seen.${project.project.namespace}/${project.project.repo}.${user}` : "";
  const [map, setMap] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    if (!key || !features) return;
    let m: Record<string, string> | null = null;
    try {
      m = JSON.parse(read(key) ?? "null") as Record<string, string> | null;
    } catch {
      m = null;
    }
    if (!m || typeof m !== "object") {
      m = Object.fromEntries(features.map((f) => [f.slug, stateOf(f)]));
      write(key, JSON.stringify(m));
    }
    setMap(m);
  }, [key, features === null]);
  const changed = (slug: string): string | null => {
    const f = features?.find((x) => x.slug === slug);
    if (!map || !f) return null;
    const was = map[slug];
    if (was === undefined) return "new";
    if (was === stateOf(f)) return null;
    if (f.released) return "released";
    return was.split("|")[0] !== f.current ? `moved to ${f.current}` : `now ${STATUS[f.status][1].toLowerCase()}`;
  };
  const save = (next: Record<string, string>) => {
    setMap(next);
    write(key, JSON.stringify(next));
  };
  const list = features ?? [];
  return {
    changed,
    count: list.filter((f) => changed(f.slug) !== null).length,
    mark: (slug) => {
      const f = list.find((x) => x.slug === slug);
      if (map && f && map[slug] !== stateOf(f)) save({ ...map, [slug]: stateOf(f) });
    },
    markAll: () => map && save(Object.fromEntries(list.map((f) => [f.slug, stateOf(f)]))),
  };
}

const notifyKey = (user: string) => `hub.notify.${user}`;
const actionKey = (a: Action) => `${a.slug}|${a.step}|${a.kind}|${a.title}`;
const canNotify = () => typeof Notification !== "undefined";

/** A browser notification, when the person turned them on with the bell and the browser allows them. */
export function notifyIfOn(user: string, title: string, body: string, onClick: () => void) {
  if (!canNotify() || Notification.permission !== "granted" || read(notifyKey(user)) !== "on") return;
  const n = new Notification(title, { body, tag: `${title}|${body}` });
  n.onclick = () => {
    focus();
    onClick();
    n.close();
  };
}

/** A notification for each new action, while the site is in the background and the person turned them on. */
export function useActionNotifications(acts: Action[] | null, user: string | undefined, open: (a: Action) => void) {
  const before = useRef<{ user: string; keys: Set<string> } | null>(null);
  const opener = useRef(open);
  opener.current = open;
  const keys = acts?.map(actionKey).join("\n") ?? "";
  useEffect(() => {
    if (!acts || !user) return;
    // Another person (the demo's picker) starts again: their actions are not new.
    const was = before.current?.user === user ? before.current.keys : null;
    before.current = { user, keys: new Set(acts.map(actionKey)) };
    if (!was || !canNotify() || Notification.permission !== "granted" || read(notifyKey(user)) !== "on" || !document.hidden) return;
    for (const a of acts.filter((x) => !was.has(actionKey(x)))) {
      const n = new Notification(a.title, { body: a.text, tag: actionKey(a) });
      n.onclick = () => {
        focus();
        opener.current(a);
        n.close();
      };
    }
  }, [keys, user]);
}

/** A bell, outlined and struck through when off, filled when on. */
function Bell({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill={on ? "currentColor" : "none"} stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" fill="none" />
      {!on && <path d="M3 3l18 18" />}
    </svg>
  );
}

/**
 * The switch for those notifications, in the top bar of every page: they come from any page while the tab is in the
 * background. Blocked by the browser, it stays where it is and says why when clicked.
 */
export function NotifyToggle({ user }: { user: string }) {
  const [on, setOn] = useState(() => canNotify() && Notification.permission === "granted" && read(notifyKey(user)) === "on");
  const [blocked, setBlocked] = useState(() => canNotify() && Notification.permission === "denied");
  if (!canNotify() || SAMPLE) return null;
  const toggle = async () => {
    if (blocked) return showToast("Notifications are blocked for this site in the browser's settings: allow them there to use this.");
    if (on) {
      write(notifyKey(user), "off");
      setOn(false);
      return showToast("Notifications off.");
    }
    const p = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (p !== "granted") {
      setBlocked(true);
      return showToast("The browser did not allow notifications for this site: allow them in its settings to use this.");
    }
    write(notifyKey(user), "on");
    setOn(true);
    showToast("Notifications on: the browser tells you when a new action waits for you, while this tab is in the background.");
  };
  const label = blocked ? "Notifications are blocked in the browser's settings" : on ? "Notifications on: click to turn them off" : "Notify me of new actions while this tab is in the background";
  return (
    <button type="button" class={`btn sm iconbtn notify${on ? " on" : ""}${blocked ? " blocked" : ""}`} id="notify" aria-pressed={on} aria-label={label} title={label} onClick={() => void toggle()}>
      <Bell on={on} />
    </button>
  );
}
