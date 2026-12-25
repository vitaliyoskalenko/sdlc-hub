// Adopt: for a project the hub joins mid-way. /hub:adopt <source> has the assistant read Figma, Jira, TaskMe, Confluence or
// the team repositories, read only, and propose how what is there maps onto the hub's features. Here each item is
// taken by the role it belongs to: a link saved in feature.yaml, a feature started in the console, the design
// system saved as docs/design-system.md. An item is done when main has what it proposes.

import { useEffect, useState } from "preact/hooks";
import { api, type AdoptItem, type AdoptSource } from "./api.ts";
import { RunButton } from "./console.tsx";
import { renderMarkdown } from "./markdown.ts";
import { useAction } from "./saves.tsx";
import { hubCmd, roleOf } from "./text.ts";
import { Info, Cmd, Link, Pill, useApp } from "./ui.tsx";

const SOURCES: { id: AdoptSource["source"]; name: string; roles: string[]; what: string; server?: string }[] = [
  { id: "figma", name: "Figma", roles: ["designer"], what: "the file's pages, mapped onto features, and its design system", server: "figma" },
  { id: "jira", name: "Jira", roles: ["po", "pm"], what: "the epics and stories under way", server: "atlassian" },
  { id: "taskme", name: "TaskMe", roles: ["po", "pm"], what: "the lists and tasks under way", server: "taskme" },
  { id: "confluence", name: "Confluence", roles: ["po", "pm"], what: "the pages of each feature and its releases", server: "atlassian" },
  { id: "repos", name: "Team repositories", roles: ["dev"], what: "the features already in each team's docs/features and feat/ branches" },
];

const STATE: Record<AdoptItem["state"], [kind: string, label: string]> = {
  todo: ["info", "to take"],
  done: ["ok", "done"],
  differs: ["warn", "differs"],
  "no-feature": ["bad", "no such feature"],
  exists: ["warn", "a version exists"],
  info: ["mute", "to look at"],
};

export function Adopt() {
  const { version, me, project, assistant } = useApp();
  const [data, setData] = useState<{ sources: AdoptSource[] } | null | "error">(null);
  useEffect(() => {
    api.adopt().then(setData, () => setData("error"));
  }, [version]);
  const lead = me.lead && me.roles.includes("dev");
  const runs = (x: (typeof SOURCES)[number]) => me.roles.includes("admin") || (x.roles.some((r) => me.roles.includes(r)) && (x.id !== "repos" || lead));
  return (
    <>
      <div class="ph">
        <div>
          <h1>Import existing work</h1>
          <p class="sub">Bring in what the team already has. <Info label="What it does">The assistant reads Figma, the issue tracker, Confluence and the team repositories, and maps what it finds onto features here. Nothing there is renamed or moved.</Info></p>
        </div>
      </div>
      <div class="card" id="adopt-sources">
        <h3>Read a source</h3>
        <ul class="gates">
          {/* A tracker the project does not use is no source, unless its server is on. */}
          {SOURCES.filter((x) => x.id === "jira" ? project.tracker.type !== "taskme" || !!project.mcp?.["atlassian"] : x.id === "taskme" ? project.tracker.type === "taskme" || !!project.mcp?.["taskme"] : true).map((x) => {
            const missing = x.server && !project.mcp?.[x.server];
            const why = !runs(x) ? `For ${x.id === "repos" ? "a team lead" : x.roles.map((r) => roleOf(r).n).join(" or ")}.` : missing ? `The project has no ${x.server} MCP server: the admin adds it in Settings.` : "";
            return (
              <li key={x.id} data-source={x.id}>
                <b>{x.name}</b>
                <span class="muted">{x.what}</span>
                {why ? <span class="reason">{why}</span> : <Cmd text={hubCmd(assistant, "adopt", x.id)} />}
              </li>
            );
          })}
        </ul>
        <p class="muted">The assistant reads the source read only, shows you what it found, and saves it as a proposal once you confirm. It reaches main through a merge request, like any save.</p>
      </div>
      {data === null ? (
        <p class="muted">Loading…</p>
      ) : data === "error" ? (
        <p class="note warn">The proposals did not load.</p>
      ) : !data.sources.length ? (
        <p class="muted" id="adopt-none">
          No source was read yet.
        </p>
      ) : (
        data.sources.map((src) => <SourceCard key={src.source} src={src} />)
      )}
    </>
  );
}

function SourceCard({ src }: { src: AdoptSource }) {
  const name = SOURCES.find((x) => x.id === src.source)?.name ?? src.source;
  const items = src.items ?? [];
  const open = items.filter((i) => i.state !== "done" && i.state !== "info").length;
  return (
    <div class="card" id={`adopt-${src.source}`}>
      <h3>
        {name}
        {src.readAt ? <span class="muted"> · read {src.readAt.slice(0, 10)}</span> : null}
      </h3>
      {src.error ? (
        <p class="note warn">
          <code>docs/adopt/{src.source}.yaml</code> does not load: {src.error}
        </p>
      ) : (
        <>
          <p class="muted">
            {items.length} item{items.length === 1 ? "" : "s"}, {open} still to take.
          </p>
          <table class="tbl adopt-items">
            <thead>
              <tr>
                <th>In {name}</th>
                <th>Proposed</th>
                <th>State</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i, n) => (
                <Row key={n} source={src.source} item={i} />
              ))}
            </tbody>
          </table>
        </>
      )}
      {src.report && (
        <details class="more">
          <summary>The report</summary>
          <div class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(src.report) }} />
        </details>
      )}
    </div>
  );
}

function Row({ source, item }: { source: AdoptSource["source"]; item: AdoptItem }) {
  const { me, assistant } = useApp();
  const { run, busy, problem } = useAction();
  const mine = me.roles.includes("admin") || item.roles.some((r) => me.roles.includes(r));
  const whose = item.roles.map((r) => roleOf(r).n).join(" or ");
  const [kind, label] = STATE[item.state];
  let proposed: preact.ComponentChildren = null;
  let action: preact.ComponentChildren = null;
  if (item.kind === "link") {
    proposed = (
      <>
        <Link to={`/features/${item.feature}`}>{item.feature}</Link>:{" "}
        {Object.entries(item.links).map(([k, v]) => (
          <a key={k} href={v} target="_blank" rel="noopener noreferrer">
            {k} ↗{" "}
          </a>
        ))}
      </>
    );
    if (item.state === "todo" || item.state === "differs")
      action = mine ? (
        <button type="button" class="btn sm pri" data-adopt="link" disabled={busy} onClick={() => void run("details", { slug: item.feature, edit: { links: item.links } })}>
          {item.state === "differs" ? "Replace the link" : "Save the link"}
        </button>
      ) : (
        <span class="reason">For {whose}.</span>
      );
  } else if (item.kind === "feature") {
    proposed = (
      <>
        A new feature <code>{item.slug}</code>, "{item.title}"
      </>
    );
    if (item.state === "todo") {
      const cmd = hubCmd(assistant, "new", item.slug);
      action = mine ? (
        <span class="runwhy">
          <RunButton text={cmd} assistant={assistant} labeled />
          <code>{cmd}</code>
        </span>
      ) : (
        <span class="reason">The PO starts it.</span>
      );
    }
  } else if (item.kind === "design-system") {
    proposed = (
      <details>
        <summary>
          A first <code>docs/design-system.md</code>
        </summary>
        <div class="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(item.content) }} />
      </details>
    );
    if (item.state === "todo" || item.state === "exists")
      action = mine ? (
        <button type="button" class="btn sm pri" data-adopt="design-system" disabled={busy} onClick={() => void run("design-system", { source })}>
          {item.state === "exists" ? "Replace docs/design-system.md" : "Save as docs/design-system.md"}
        </button>
      ) : (
        <span class="reason">For the designer.</span>
      );
  } else if (item.link) {
    proposed = (
      <a href={item.link} target="_blank" rel="noopener noreferrer">
        Open ↗
      </a>
    );
  }
  return (
    <tr data-item={item.kind}>
      <td>
        {item.name}
        {item.why && <span class="why">{item.why}</span>}
      </td>
      <td>{proposed}</td>
      <td>
        <Pill kind={kind}>{label}</Pill>
      </td>
      <td>
        {action}
        {problem}
      </td>
    </tr>
  );
}
