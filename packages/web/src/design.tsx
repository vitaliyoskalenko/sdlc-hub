// The approved design of a feature: the snapshots of its frames in product-specs (design/), stamped into screens.md,
// with the pinned version in the design tool. What the PO signs off at screens, and what the teams build at implement.

import type { FeatureDesign, FeatureDetail } from "./api.ts";
import { ScreenMap } from "./screen-map.tsx";
import { Info, Pill } from "./ui.tsx";

const assetUrl = (slug: string, path: string) => `/api/features/${encodeURIComponent(slug)}/asset?path=${encodeURIComponent(path)}`;
const isUrl = (s: string | undefined) => !!s && /^https?:\/\//.test(s);

/** Whether the snapshots are the ones screens.md is stamped with, in words. */
export function DesignState({ design }: { design: FeatureDesign }) {
  if (design.missing.length) return <Pill kind="warn">{design.missing.length} state{design.missing.length === 1 ? "" : "s"} without a snapshot</Pill>;
  if (!design.hash) return null;
  return design.matches ? <Pill kind="ok">snapshots match screens.md</Pill> : <Pill kind="bad">snapshots changed without screens.md</Pill>;
}

/** The tool, the pinned version, and each screen's states as their snapshots. */
export function DesignCard({ detail, compact = false }: { detail: FeatureDetail; compact?: boolean }) {
  const d = detail.design;
  const slug = detail.state.slug;
  if (!d) return null;
  const drawn = d.tool === "figma" || d.tool === "pencil" || d.tool === "claude";
  const where = d.tool === "pencil" ? ".pen file" : d.tool === "claude" ? "Claude design" : "Figma file";
  const counts = Object.fromEntries([...new Set(d.snapshots.map((x) => x.screen))].map((s) => [s, d.snapshots.filter((x) => x.screen === s).length]));
  const pick = (id: string) => {
    const el = document.querySelector(`#${compact ? "review-design" : "design"} [data-screen="${id}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    el?.classList.add("flash");
    setTimeout(() => el?.classList.remove("flash"), 1200);
  };
  const screens = [...new Set(d.snapshots.map((x) => x.screen))];
  return (
    <div class={compact ? "design compact" : "design inline"} id={compact ? "review-design" : "design"}>
      <div class="row sp">
        <span class="k">The approved design</span>
        <span class="row">
          {d.tool && <span class="tag">{d.tool}</span>}
          <DesignState design={d} />
        </span>
      </div>
      {!drawn ? (
        <p class="muted">Wireframes in screens.md, no design file. <Info label="How to get a design file">Name Figma, Pencil or Claude design in <code>docs/design-system.md</code>: the screens step then draws there and attaches the frames here.</Info></p>
      ) : (
        <>
          <p class="muted">
            The images below are the design as approved: snapshots of each state, kept in product-specs and stamped into screens.md with the files below, so a later edit of the {where} changes nothing until screens runs again.
            {isUrl(d.version) ? null : d.tool === "figma" ? " No pinned version yet: the designer saves a named version in Figma and writes its link as design_version." : " No link yet: the designer writes the design's link as design_version."}
          </p>
          <div class="row">
            {isUrl(d.version) && (
              <a class="btn sm" href={d.version} target="_blank" rel="noopener noreferrer" id="design-version">
                {d.tool === "claude" ? "Open the design in Claude ↗" : "Open the approved version ↗"}
              </a>
            )}
            {isUrl(d.file) && (
              <a class="btn sm" href={d.file} target="_blank" rel="noopener noreferrer">
                The live file ↗
              </a>
            )}
          </div>
          {!d.matches && d.hash && !d.missing.length && <p class="bad-text">The snapshots in design/ are not the ones screens.md is stamped with: run screens again, so the sign-off and the teams see the same design.</p>}
          {d.missing.length > 0 && <p class="muted">No snapshot yet for: {d.missing.join(", ")}.</p>}
        </>
      )}
      {d.since && (
        <div class="shots changed" id="design-changed">
          <b>
            {d.since.changed.length
              ? `Changed since the sign-off of ${d.since.at.slice(0, 10)}: ${d.since.changed.length} image${d.since.changed.length === 1 ? "" : "s"}`
              : `No image changed since the sign-off of ${d.since.at.slice(0, 10)}: only the words of screens.md`}
          </b>
          {d.since.changed.map((c) => {
            const x = d.snapshots.find((y) => y.path === c.path);
            const name = x ? `${x.screen} ${x.state}` : c.path.replace(/^design\//, "");
            return (
              <div class="beforeafter" key={c.path}>
                <figure>
                  {c.before ? <img src={`${assetUrl(slug, c.path)}&before=1`} alt={`${name}, before`} /> : <span class="muted">New: it was not in the signed design</span>}
                  <figcaption>{name} · before</figcaption>
                </figure>
                <figure>
                  {x ? <img src={assetUrl(slug, c.path)} alt={`${name}, now`} /> : <span class="muted">Not in the design now</span>}
                  <figcaption>{name} · now</figcaption>
                </figure>
              </div>
            );
          })}
        </div>
      )}
      {(d.files?.length ?? 0) > 0 && (
        <div class="buildfiles" id="design-files">
          <span class="k">Files to build the UI from</span>
          <span class="chips">
            {d.files!.map((f) => (
              <a key={f.path} class="filechip" href={assetUrl(slug, f.path)} target="_blank" rel="noopener noreferrer" title={["html", "htm", "svg"].includes(f.kind) ? "Opens in a sandbox of its own" : f.path}>
                {f.path.replace(/^design\//, "")} ↗
              </a>
            ))}
          </span>
        </div>
      )}
      {d.map && d.map.edges.length > 0 && (
        <div class="mapwrap">
          <span class="k">How the screens lead to one another</span>
          <ScreenMap map={d.map} shots={counts} onPick={pick} />
          <span class="muted small">From the screen inventory of ux-flows.md. Hover a line for how; click a screen for its states.</span>
        </div>
      )}
      {screens.map((s) => {
        const shots = d.snapshots.filter((x) => x.screen === s);
        return (
          <div class="shots" key={s} data-screen={s}>
            <b>
              {s}
              {shots[0]?.name ? ` — ${shots[0].name}` : ""}
            </b>
            <div class="shotgrid">
              {shots.map((x) => (
                <figure key={x.path}>
                  <a href={assetUrl(slug, x.path)} target="_blank" rel="noopener noreferrer">
                    <img src={assetUrl(slug, x.path)} alt={`${s} ${x.state}`} loading="lazy" />
                  </a>
                  <figcaption>
                    {x.state}
                    {/^[\w:.-]{1,24}$/.test(x.ref) ? <span class="muted"> · {x.ref}</span> : null}
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
