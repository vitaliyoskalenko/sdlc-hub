// The approved design of a feature: the snapshots of its frames in product-specs (design/), stamped into screens.md,
// with the pinned version in the design tool. What the PO signs off at screens, and what the teams build at implement.

import type { FeatureDesign, FeatureDetail } from "./api.ts";
import { Pill } from "./ui.tsx";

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
  const drawn = d.tool === "figma" || d.tool === "pencil";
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
        <p class="muted">The screens are wireframes in screens.md (code mode): no design file. A design system that names Figma or Pencil (docs/design-system.md) makes the screens stage draw them there.</p>
      ) : (
        <>
          <p class="muted">
            The images below are the design as approved: snapshots of the frames, kept in product-specs and stamped into screens.md, so a later edit of the {d.tool === "figma" ? "Figma file" : ".pen file"} changes nothing until screens runs again.
            {d.tool === "figma" && (isUrl(d.version) ? null : " No pinned version yet: the designer saves a named version in Figma and writes its link as design_version.")}
          </p>
          <div class="row">
            {isUrl(d.version) && (
              <a class="btn sm" href={d.version} target="_blank" rel="noopener noreferrer" id="design-version">
                Open the approved version ↗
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
      {screens.map((s) => {
        const shots = d.snapshots.filter((x) => x.screen === s);
        return (
          <div class="shots" key={s} data-screen={s}>
            <b>
              {s}
              {shots[0]?.name ? ` — ${shots[0].name}` : ""}
            </b>
            <div class="shotgrid">
              {(compact ? shots.slice(0, 4) : shots).map((x) => (
                <figure key={x.path}>
                  <a href={assetUrl(slug, x.path)} target="_blank" rel="noopener noreferrer">
                    <img src={assetUrl(slug, x.path)} alt={`${s} ${x.state}`} loading="lazy" />
                  </a>
                  <figcaption>
                    {x.state}
                    {x.ref ? <span class="muted"> · {x.ref}</span> : null}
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
