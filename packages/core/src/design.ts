// The version of a feature's design. Figma or Pencil is the designer's workspace; what is approved, implemented and
// checked is a frozen copy in product-specs: a snapshot of every frame screens.md names, in docs/features/<slug>/design/
// (and the .pen file itself in Pencil mode), versioned by git. screens.md carries one hash over them (design_hash), so
// the screens sign-off, which records screens.md's hash, covers the images too, and hub-guard refuses snapshots and a
// manifest that do not match. A change of the design goes through the step: new snapshots, a new stamp, a new sign-off.

import { createHash } from "node:crypto";
import type { Change } from "./access.ts";
import { bytesHash, isBinaryPath } from "./content/binary.ts";
import { contentHash } from "./content/hash.ts";
import { parseScreenInventory, parseScreensManifest, snapshotName, type ScreenMap } from "./sdd.ts";
import type { FileSource } from "./source.ts";

export { bytesHash, isBinaryPath } from "./content/binary.ts";

const DESIGN = /^docs\/features\/([^/]+)\/(screens\.md|screens\.pen|design\/.+)$/;
/** A path of a feature's design: its manifest, its snapshots, its .pen file. */
export const designPathOf = (path: string): { slug: string; rel: string } | undefined => {
  const m = DESIGN.exec(path);
  return m ? { slug: m[1]!, rel: m[2]! } : undefined;
};
const versioned = (rel: string) => rel !== "screens.md";

/** A file's bytes: from the source where it has them, else from its text (base64 for a binary file). */
export function fileBytes(src: FileSource, path: string): Uint8Array | undefined {
  const b = src.bytes?.(path);
  if (b) return b;
  const t = src.read(path);
  return t === undefined ? undefined : isBinaryPath(path) ? Buffer.from(t, "base64") : Buffer.from(t, "utf8");
}

const hashOfFile = (src: FileSource, path: string): string | undefined => {
  if (!isBinaryPath(path)) {
    const t = src.read(path);
    return t === undefined ? undefined : contentHash(t);
  }
  const b = fileBytes(src, path);
  return b ? bytesHash(b) : undefined;
};
const hashOfChange = (c: Change): string => (c.encoding === "base64" ? bytesHash(Buffer.from(c.next!, "base64")) : isBinaryPath(c.path) ? bytesHash(Buffer.from(c.next!, "utf8")) : contentHash(c.next!));

/** The files that make up a feature's design version, relative to its folder: design/** and screens.pen. */
export function designFiles(src: FileSource, slug: string): string[] {
  const dir = `docs/features/${slug}`;
  return src.list(dir).filter((p) => p.startsWith(`${dir}/design/`) || p === `${dir}/screens.pen`).map((p) => p.slice(dir.length + 1));
}

/**
 * One hash over the design's files, their names and bytes; with `changes`, as it would be after them. Undefined when the
 * feature has none (code mode: the wireframes are in screens.md itself).
 */
export function designHashOf(src: FileSource, slug: string, changes: Change[] = []): string | undefined {
  const dir = `docs/features/${slug}`;
  const hashes = new Map(designFiles(src, slug).map((rel) => [rel, hashOfFile(src, `${dir}/${rel}`)!]));
  for (const c of changes) {
    const d = designPathOf(c.path);
    if (d?.slug === slug && versioned(d.rel)) {
      if (c.next === undefined) hashes.delete(d.rel);
      else hashes.set(d.rel, hashOfChange(c));
    }
    const from = c.from ? designPathOf(c.from) : undefined;
    if (from?.slug === slug && versioned(from.rel) && c.from !== c.path) hashes.delete(from.rel);
  }
  if (!hashes.size) return undefined;
  const lines = [...hashes].sort(([a], [b]) => a.localeCompare(b)).map(([rel, h]) => `${rel} ${h}\n`);
  return "sha256:" + createHash("sha256").update(lines.join("")).digest("hex");
}

export interface FeatureDesign {
  tool?: string;
  file?: string;
  /** The pinned version: a Figma named version's link. */
  version?: string;
  /** The hash of the snapshots now, and the one screens.md is stamped with. */
  hash?: string;
  stamped?: string;
  matches: boolean;
  /** Each state's snapshot, relative to the feature's folder, with its frame. */
  snapshots: { screen: string; name: string; state: string; ref: string; path: string }[];
  /** States of a design tool's manifest with no snapshot yet: "SCR-01 empty". */
  missing: string[];
  /** The other files developers build from: the design's HTML, SVG, CSS, tokens, the .pen file. */
  files: { path: string; kind: string }[];
  /** How the screens lead to one another, from ux-flows.md's screen inventory, else the manifest's screens alone. */
  map: ScreenMap;
}

/** The design tools that draw the screens elsewhere and attach snapshots: Figma, Pencil, and Claude design (claude.ai/design). */
export const DRAWN_TOOLS = ["figma", "pencil", "claude"];

/** What a feature's design is: its manifest, its snapshots, and whether the stamp matches them. */
export function designOf(src: FileSource, slug: string): FeatureDesign | undefined {
  const dir = `docs/features/${slug}`;
  const text = src.read(`${dir}/screens.md`);
  if (text === undefined) return undefined;
  const m = parseScreensManifest(text);
  const have = new Set(designFiles(src, slug));
  const hash = designHashOf(src, slug);
  const tool = m.tool && !m.tool.startsWith("<") ? m.tool : undefined;
  const drawn = !!tool && DRAWN_TOOLS.includes(tool);
  const snapshots: FeatureDesign["snapshots"] = [];
  const missing: string[] = [];
  for (const s of m.screens)
    for (const st of s.states) {
      const path = `design/${snapshotName(s.id, st.state)}`;
      if (have.has(path)) snapshots.push({ screen: s.id, name: s.name, state: st.state, ref: st.ref, path });
      else if (drawn) missing.push(`${s.id} ${st.state}`);
    }
  const shot = new Set(snapshots.map((x) => x.path));
  const files = [...have].filter((p) => !shot.has(p) && !(/\.(png|jpe?g|webp|gif)$/i.test(p) && /^design\/SCR-/.test(p))).sort().map((path) => ({ path, kind: /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? "file" }));
  const inventory = parseScreenInventory(src.read(`${dir}/ux-flows.md`) ?? "");
  const map: ScreenMap = inventory.nodes.length ? inventory : { nodes: m.screens.map((x) => ({ id: x.id, name: x.name })), edges: [] };
  return {
    ...(tool ? { tool } : {}),
    ...(m.file ? { file: m.file } : {}),
    ...(m.designVersion ? { version: m.designVersion } : {}),
    ...(hash ? { hash } : {}),
    ...(m.designHash ? { stamped: m.designHash } : {}),
    matches: hash === m.designHash && missing.length === 0,
    snapshots,
    missing,
    files,
    map,
  };
}

/**
 * hub-guard's check of the design, refused in any mode like an invalid file: for each feature a change touches the
 * design of, screens.md as it would be must be stamped with the hash of the snapshots as they would be.
 */
export function designFindings(changes: Change[], main: FileSource): { path: string; reason: string }[] {
  const slugs = new Set(changes.flatMap((c) => [c.path, c.from ?? c.path].map(designPathOf).filter((d): d is { slug: string; rel: string } => !!d).map((d) => d.slug)));
  const out: { path: string; reason: string }[] = [];
  for (const slug of slugs) {
    const path = `docs/features/${slug}/screens.md`;
    const change = changes.find((c) => c.path === path);
    const text = change ? change.next : main.read(path);
    const expected = designHashOf(main, slug, changes);
    const stamped = text === undefined ? undefined : parseScreensManifest(text).designHash;
    if (expected === stamped) continue;
    out.push({
      path,
      reason: expected === undefined
        ? `screens.md is stamped design_hash ${stamped} but the feature has no snapshots in design/`
        : `design_hash in screens.md ${stamped ? `(${stamped}) ` : ""}does not match the snapshots in design/ (${expected}). The snapshots and the manifest change together: hub_record stamps the hash when the screens stage is saved`,
    });
  }
  return out;
}
