// The guides in docs/guides/, built into the site, so the admin reads them where the hub runs: installing on GitLab
// or GitHub with the tokens and permissions each needs, adding people, and Settings.

import MarkdownIt from "markdown-it";
import { useEffect } from "preact/hooks";
import github from "../../../docs/guides/github.md?raw";
import gitlab from "../../../docs/guides/gitlab.md?raw";
import people from "../../../docs/guides/people.md?raw";
import settings from "../../../docs/guides/settings.md?raw";
import changes from "../../../docs/guides/changes.md?raw";
import keys from "../../../docs/guides/keys.md?raw";
import { diagramSvg } from "./diagrams.ts";
import { Link, useApp } from "./ui.tsx";
import { hereSection } from "./where.ts";

export const GUIDES: Record<string, { title: string; text: string }> = {
  gitlab: { title: "Install on GitLab", text: gitlab },
  github: { title: "Install on GitHub", text: github },
  people: { title: "People", text: people },
  settings: { title: "Settings", text: settings },
  changes: { title: "When something changes under your step", text: changes },
  keys: { title: "Usage, keys and hub-state", text: keys },
};

/** Heading ids as GitHub makes them, so links such as gitlab.md#what-each-person-needs-on-gitlab work here too. */
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9 -]/g, "").trim().replace(/ /g, "-");

const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
md.renderer.rules["heading_open"] = (tokens, i, opts, env, self) => {
  const text = tokens[i + 1]?.children?.map((c) => c.content).join("") ?? "";
  tokens[i]!.attrSet("id", slug(text));
  return self.renderToken(tokens, i, opts);
};
md.renderer.rules["link_open"] = (tokens, i, opts, env, self) => {
  const href = tokens[i]!.attrGet("href") ?? "";
  if (/^https?:\/\//.test(href)) {
    tokens[i]!.attrSet("target", "_blank");
    tokens[i]!.attrSet("rel", "noopener noreferrer");
  }
  return self.renderToken(tokens, i, opts);
};

// A mermaid block is its drawn picture, made in the repository from the guide itself (scripts/diagrams.mjs).
const fence = md.renderer.rules["fence"]!;
md.renderer.rules["fence"] = (tokens, i, opts, env, self) => {
  const t = tokens[i]!;
  const svg = t.info.trim() === "mermaid" ? diagramSvg(t.content) : undefined;
  return svg ? `<figure class="diagram">${svg}</figure>` : fence(tokens, i, opts, env, self);
};

/** A link to another guide (people.md#x) becomes a page of the site (/guides/people#x). */
const local = (text: string) => text.replace(/\]\((gitlab|github|people|settings|changes|keys)\.md(#[^)]*)?\)/g, "](/guides/$1$2)");

export function GuideDoc({ name }: { name: string }) {
  const { go } = useApp();
  const g = GUIDES[name];
  // Opened at a section (/guides/people#every-day): go to that heading once the guide is on the page.
  useEffect(() => {
    const id = hereSection();
    if (id) setTimeout(() => document.getElementById(id)?.scrollIntoView(), 30);
  }, [name]);
  if (!g)
    return (
      <div class="lockbox">
        There is no such guide. <Link to="/help">Back to Help</Link>
      </div>
    );
  return (
    <>
      <nav class="crumb" aria-label="Breadcrumb">
        <Link to="/help">Help</Link>
        <span aria-hidden="true">›</span>
        <span>{g.title}</span>
      </nav>
      <div class="row guides-nav">
        {Object.entries(GUIDES).map(([k, x]) => (
          <Link key={k} to={`/guides/${k}`} class={`chipbtn${k === name ? " on" : ""}`}>
            {x.title}
          </Link>
        ))}
      </div>
      <article
        class="card md guide"
        id="guide"
        // Raw HTML is off in the renderer, so a guide cannot put markup on the page; only its drawn diagrams are SVG.
        dangerouslySetInnerHTML={{ __html: md.render(local(g.text)) }}
        onClick={(e) => {
          const a = (e.target as HTMLElement).closest("a");
          const href = a?.getAttribute("href") ?? "";
          if (!href.startsWith("/guides/")) return;
          e.preventDefault();
          const [path, hash] = href.split("#");
          go(path!);
          if (hash) setTimeout(() => document.getElementById(hash)?.scrollIntoView(), 50);
        }}
      />
    </>
  );
}
