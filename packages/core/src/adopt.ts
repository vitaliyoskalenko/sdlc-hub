// Adopting the hub in a project that is already under way. /hub:adopt <source> has the assistant read one source
// through its MCP server (the Figma file, Jira, TaskMe, Confluence, or the team repositories), read only, and propose how what
// is there maps onto the hub's features: docs/adopt/<source>.yaml for the site, docs/adopt/<source>.md for people.
// Nothing in the source is renamed or moved. Each item is done or not by what main has, never by a field typed in:
// a link is done when feature.yaml has it, a feature when its folder exists, the design system when its file does.

import { parse as parseYamlText } from "yaml";
import { z } from "zod";
import type { Change } from "./access.ts";
import type { FileSource } from "./source.ts";
import { isoTime, kebab, schemaVersion } from "./schema/common.ts";
import { LINK_KINDS } from "./release.ts";

export const ADOPT_SOURCES = ["figma", "jira", "taskme", "confluence", "repos"] as const;
export type AdoptSource = (typeof ADOPT_SOURCES)[number];

export const adoptPath = (source: AdoptSource) => `docs/adopt/${source}.yaml`;
export const adoptReportPath = (source: AdoptSource) => `docs/adopt/${source}.md`;
export const DESIGN_SYSTEM = "docs/design-system.md";

const https = z.string().regex(/^https:\/\/\S+$/, "A link starts with https://");
const links = z.partialRecord(z.enum(LINK_KINDS), https);

const item = z.discriminatedUnion("kind", [
  /** A feature the hub has, and where it is in the source. */
  z.strictObject({ kind: z.literal("link"), feature: kebab, links, name: z.string().min(1), why: z.string().optional() }),
  /** Work under way in the source that the hub has no feature for yet: the PO starts it with /hub:new <slug>. */
  z.strictObject({ kind: z.literal("feature"), slug: kebab, title: z.string().min(1), links: links.optional(), name: z.string().min(1), why: z.string().optional() }),
  /** The design system as the Figma file has it, as a first docs/design-system.md for the designer. */
  z.strictObject({ kind: z.literal("design-system"), content: z.string().min(1), name: z.string().min(1), why: z.string().optional() }),
  /** Something in the source that matches nothing, for a person to look at. */
  z.strictObject({ kind: z.literal("unmatched"), name: z.string().min(1), link: https.optional(), why: z.string().optional() }),
]);
export type AdoptItem = z.output<typeof item>;

export const adoptSchema = z.strictObject({
  schema_version: schemaVersion,
  source: z.enum(ADOPT_SOURCES),
  read_at: isoTime,
  items: z.array(item),
});
export type Adoption = z.output<typeof adoptSchema>;

/** Who acts on an item: the roles that may write what it changes. */
export function adoptRoles(source: AdoptSource, i: AdoptItem): string[] {
  if (i.kind === "feature") return ["po"];
  if (i.kind === "design-system") return ["designer"];
  if (i.kind === "link") return Object.keys(i.links).every((k) => k === "figma") ? ["designer", "po", "pm"] : ["po", "pm"];
  return source === "figma" ? ["designer"] : source === "repos" ? ["dev"] : ["po", "pm"];
}

/** Which roles run /hub:adopt for a source, and so may write its proposal. */
export const ADOPT_RUNNERS: Record<AdoptSource, string[]> = { figma: ["designer"], jira: ["po", "pm"], taskme: ["po", "pm"], confluence: ["po", "pm"], repos: ["dev"] };

export type AdoptState = "todo" | "done" | "differs" | "no-feature" | "exists" | "info";

/** Where an item stands, from main: done when main has what it proposes. */
export function adoptState(specs: FileSource, i: AdoptItem): AdoptState {
  if (i.kind === "unmatched") return "info";
  if (i.kind === "feature") return specs.read(`docs/features/${i.slug}/hub/feature.yaml`) !== undefined ? "done" : "todo";
  if (i.kind === "design-system") {
    const now = specs.read(DESIGN_SYSTEM);
    return now === undefined ? "todo" : now.trim() === i.content.trim() ? "done" : "exists";
  }
  const text = specs.read(`docs/features/${i.feature}/hub/feature.yaml`);
  if (text === undefined) return "no-feature";
  let have: Record<string, unknown> = {};
  try {
    have = ((parseYamlText(text) as { links?: Record<string, unknown> } | null)?.links ?? {}) as Record<string, unknown>;
  } catch {
    /* a broken feature.yaml has no links */
  }
  const entries = Object.entries(i.links);
  if (entries.every(([k, v]) => have[k] === v)) return "done";
  return entries.some(([k, v]) => have[k] !== undefined && have[k] !== v) ? "differs" : "todo";
}

/** The proposals on main, each read with its problems. */
export function readAdoptions(specs: FileSource): { source: AdoptSource; adoption?: Adoption; error?: string }[] {
  const out: { source: AdoptSource; adoption?: Adoption; error?: string }[] = [];
  for (const source of ADOPT_SOURCES) {
    const text = specs.read(adoptPath(source));
    if (text === undefined) continue;
    try {
      const r = adoptSchema.safeParse(parseYamlText(text));
      out.push(r.success ? { source, adoption: r.data } : { source, error: r.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; ") });
    } catch (e) {
      out.push({ source, error: (e as Error).message });
    }
  }
  return out;
}

/** What a new feature takes from the proposals: its title and links, when an item proposed this slug. */
export function adoptedFeature(specs: FileSource, slug: string): { title: string; links: Partial<Record<(typeof LINK_KINDS)[number], string>>; from: AdoptSource[] } | undefined {
  let found: { title: string; links: Partial<Record<(typeof LINK_KINDS)[number], string>>; from: AdoptSource[] } | undefined;
  for (const r of readAdoptions(specs))
    for (const i of r.adoption?.items ?? [])
      if (i.kind === "feature" && i.slug === slug) {
        found ??= { title: i.title, links: {}, from: [] };
        found.links = { ...i.links, ...found.links };
        found.from.push(r.source);
      }
  return found;
}

/** The files of a proposal: the data for the site and the report for people, replacing the source's last one. */
export function adoptChanges(specs: FileSource, a: Adoption, report: string): Change[] {
  const check = adoptSchema.safeParse(a);
  if (!check.success) throw new Error(check.error.issues.map((x) => `${x.path.join(".")}: ${x.message}`).join("; "));
  const yaml = [
    "# Written by /hub:adopt: how what is already in the source maps onto the hub's features. Read only from the source;",
    "# each item is done when main has what it proposes. Run /hub:adopt again to read the source anew.",
    `schema_version: 1`,
    `source: ${a.source}`,
    `read_at: "${a.read_at}"`,
    `items: ${a.items.length ? "" : "[]"}`,
    ...a.items.map((i) => `  - ${JSON.stringify(i)}`),
    "",
  ].join("\n");
  return [
    { path: adoptPath(a.source), ...(specs.read(adoptPath(a.source)) !== undefined ? { base: specs.read(adoptPath(a.source))! } : {}), next: yaml },
    { path: adoptReportPath(a.source), ...(specs.read(adoptReportPath(a.source)) !== undefined ? { base: specs.read(adoptReportPath(a.source))! } : {}), next: `${report.trim()}\n` },
  ];
}

/** The design system's first version, from an item of the Figma proposal. */
export function designSystemChange(specs: FileSource, content: string): Change {
  const base = specs.read(DESIGN_SYSTEM);
  if (base !== undefined && base.trim() === content.trim()) throw new Error("Nothing to change");
  return { path: DESIGN_SYSTEM, ...(base !== undefined ? { base } : {}), next: `${content.trim()}\n` };
}
