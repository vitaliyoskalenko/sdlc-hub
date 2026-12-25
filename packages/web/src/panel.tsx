// The side panel: the project, the pages, and the person. It collapses to icons (kept in this browser) and becomes a
// menu on a phone.

import { useState } from "preact/hooks";
import type { ProjectInfo, Session } from "./api.ts";
import { ASSISTANTS, roleOf } from "./text.ts";
import { href, roleLabel, useApp } from "./ui.tsx";
import { SAMPLE } from "./where.ts";

const KEY = "hub.panel";
const ICON: Record<string, string> = {
  home: "M4 11 12 4l8 7v9H4zM10 20v-6h4v6",
  features: "M5 6h14M5 12h14M5 18h9",
  releases: "M12 3v12M7 8l5-5 5 5M5 14v6h14v-6",
  people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 20c0-3.5 2.5-6 6-6s6 2.5 6 6M16 5a3 3 0 0 1 0 6M18 14c2 .8 3 3 3 6",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4",
  help: "M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 .9-1 1.7M12 17h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z",
  guide: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM15.5 8.5l-2 5-5 2 2-5z",
  panel: "M4 5h16v14H4zM9.5 5v14",
  menu: "M4 7h16M4 12h16M4 17h16",
};

export const Icon = ({ name }: { name: string }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d={ICON[name]!} />
  </svg>
);

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((x) => x[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function SidePanel({ page, live, actions, setParam }: { page: string; live: boolean; actions: number; setParam: (key: string, value: string) => void }) {
  const { me, role, setRole, project, features, go, session, assistant } = useApp();
  const [small, setSmall] = useState(read);
  const [menu, setMenu] = useState(false);
  const toggle = () => {
    try {
      localStorage.setItem(KEY, small ? "0" : "1");
    } catch {
      /* kept for this visit only */
    }
    setSmall(!small);
  };
  const item = (path: string, id: string, label: string, count?: number, hot?: boolean) => (
    <a
      class="nb"
      data-page={id}
      id={id === "guide" ? "guidebtn" : undefined}
      href={href(path)}
      title={small ? label : undefined}
      aria-label={count ? `${label}, ${count}` : label}
      aria-current={page === id ? "page" : undefined}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        setMenu(false);
        go(path);
      }}
    >
      <Icon name={id} />
      <span class="lb">{label}</span>
      {!!count && <span class={`cnt${hot ? " hot" : ""}`}>{count}</span>}
    </a>
  );
  const label = small ? "Expand the panel" : "Collapse the panel";
  return (
    <aside class={`side${small ? " small" : ""}${menu ? " open" : ""}`} id="nav" aria-label="Side panel">
      <div class="side-top">
        <Brand project={project} live={live} />
        <button type="button" class="side-btn collapse" id="panel-toggle" aria-label={label} title={label} aria-expanded={!small} onClick={toggle}>
          <Icon name="panel" />
        </button>
        <button type="button" class="side-btn menu" id="menu-toggle" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          <Icon name="menu" />
        </button>
      </div>
      <nav aria-label="Main">
        {item("/", "home", "Home", actions, true)}
        {item("/features", "features", "Features", features.length)}
        {item("/releases", "releases", "Releases")}
        {item("/people", "people", "Team")}
        {item("/settings", "settings", "Settings")}
        <hr />
        {item("/guide", "guide", "Your guide")}
        {item("/help", "help", "Help")}
      </nav>
      <div class="side-foot">
        <div class="who-am" id="me" title={`${me.name}, ${roleLabel(me)}`}>
          <span class="avatar" aria-hidden="true">
            {initials(me.name)}
          </span>
          <span class="lb">
            <b>{me.name}</b>
            <span class="muted">{roleLabel(me)}</span>
          </span>
        </div>
        {me.roles.length > 1 && (
          <label class="workas lb">
            <span>Working as</span>
            <select id="workas" value={role} onChange={(e) => setRole(e.currentTarget.value)}>
              {me.roles.map((x) => (
                <option key={x} value={x}>
                  {roleOf(x).n}
                </option>
              ))}
            </select>
          </label>
        )}
        {session.demo && (
          <div class="protoctl lb" title="Demo: a sample project. Choose who you are and which assistant you use.">
            <span class="pk">Demo</span>
            <PersonPicker session={session} current={me.user} pick={(u) => setParam("as", u)} />
            <select id="asst" aria-label="Assistant" value={assistant} onChange={(e) => setParam("asst", e.currentTarget.value)}>
              {ASSISTANTS.map(([a, n]) => (
                <option key={a} value={a}>
                  {n}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
    </aside>
  );
}

function Brand({ project, live }: { project: ProjectInfo; live: boolean }) {
  const host = project.project.provider === "github" ? "GitHub" : "GitLab";
  return (
    <div class="brand lb">
      <b>SDLC Hub</b>
      <span class="proj" title={`${project.project.namespace}/${project.project.repo} on ${host}`}>
        <span class="live" role="status" title={SAMPLE ? "A static sample: recorded data, no server" : live ? "Live: updates by itself" : "Reconnecting to the local server"} aria-label={SAMPLE ? "Sample" : live ? "Live" : "Reconnecting"}>
          <i class={`dot${live || SAMPLE ? "" : " off"}`} />
        </span>
        {project.project.name}
      </span>
    </div>
  );
}

export function PersonPicker({ session, current, pick }: { session: Session; current: string; pick: (user: string) => void }) {
  return (
    <label for="persona" class="persona">
      <span class="sr">View as</span>
      <select id="persona" value={current} onChange={(e) => pick(e.currentTarget.value)}>
        {!current && <option value="">Choose a person</option>}
        {session.people.map((p) => (
          <option key={p.user} value={p.user}>
            {p.name} · {roleLabel(p)}
          </option>
        ))}
      </select>
    </label>
  );
}
