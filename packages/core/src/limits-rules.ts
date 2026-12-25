// Restrictions for the code assistants: the rules, the presets, and what a rule means. No imports, so the site uses the
// same code to show and try a rule as the hub does to write it.

export const LIMIT_DO = ["read", "change", "run", "open"] as const;
export type LimitDo = (typeof LIMIT_DO)[number];

export interface LimitRule {
  do: LimitDo;
  /** A file pattern (read, change), a command's start (run), or a site (open). `*` alone is all of them. */
  which: string;
  when: "never" | "ask";
  /** Shown to the person when it stops something. */
  why?: string;
}
export interface Limits {
  rules: LimitRule[];
  /** Nobody switches the assistant's questions off (Claude Code's bypass mode). The project's only. */
  no_skip?: boolean;
}
export type LimitPreset = "none" | "open" | "careful" | "strict";

const SECRETS: LimitRule[] = [".env", ".env.local", ".env.production", "*.pem", "*.key", "**/secrets/**"].map((which) => ({ do: "read", which, when: "never" }));
const CAREFUL: LimitRule[] = [
  ...SECRETS,
  { do: "change", which: "/.hub/**", when: "never" },
  { do: "change", which: "/hub/**", when: "never" },
  { do: "change", which: ".gitlab-ci.yml", when: "ask" },
  { do: "change", which: "/.github/workflows/**", when: "ask" },
  { do: "run", which: "git push --force", when: "never" },
  { do: "run", which: "terraform apply", when: "never" },
  { do: "run", which: "git push", when: "ask" },
  { do: "run", which: "npm publish", when: "ask" },
  { do: "open", which: "*", when: "ask" },
];
export const LIMIT_PRESETS: Record<LimitPreset, Limits> = {
  none: { rules: [] },
  open: { rules: SECRETS },
  careful: { rules: CAREFUL, no_skip: true },
  strict: { rules: [...CAREFUL.filter((r) => r.do !== "open"), { do: "run", which: "*", when: "ask" }, { do: "open", which: "*", when: "never" }], no_skip: true },
};

const same = (a: LimitRule, b: LimitRule) => a.do === b.do && a.which === b.which && a.when === b.when;
/** The preset these limits are, or undefined when someone changed them. */
export const presetOf = (l: Limits): LimitPreset | undefined =>
  (Object.keys(LIMIT_PRESETS) as LimitPreset[]).find((k) => !!LIMIT_PRESETS[k].no_skip === !!l.no_skip && LIMIT_PRESETS[k].rules.length === l.rules.length && LIMIT_PRESETS[k].rules.every((r) => l.rules.some((x) => same(x, r))));

/** What is wrong with the `which` of a rule, or undefined. */
export function limitProblem(r: Pick<LimitRule, "do" | "which">): string | undefined {
  const w = r.which.trim();
  if (!w) return "Write which first";
  if (/[\n\r"\\`()]/.test(w)) return "Leave out quotes, brackets and backslashes";
  if (r.do === "open" && w !== "*" && !/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(w)) return "Write a site as example.com, or * for any";
  if ((r.do === "read" || r.do === "change") && /\s/.test(w)) return "Write one file or folder, such as migrations/**";
  if ((r.do === "read" || r.do === "change") && w.startsWith("//")) return "Start with one /, the top of the repository";
  return undefined;
}

/** A command's start, without the ` *` a person may write after it. */
const start = (which: string) => which.trim().replace(/\s+/g, " ").replace(/(:| )\*$/, "");

const escape = (s: string) => s.replace(/[.+?^${}|[\]\\()]/g, "\\$&");
const pathRegex = (p: string) => {
  const anchored = p.includes("/") && !p.startsWith("**/");
  const body = p
    .replace(/^\//, "")
    .split(/(\*\*\/|\*\*|\*)/)
    .map((x) => (x === "**/" ? "(?:.*/)?" : x === "**" ? ".*" : x === "*" ? "[^/]*" : escape(x)))
    .join("");
  return new RegExp(`^${anchored ? "" : "(?:.*/)?"}${body}(?:/.*)?$`);
};

/** Whether a rule covers a command, a file or a site. */
export function limitCovers(r: LimitRule, what: LimitDo, text: string): boolean {
  if (r.do !== what || !text.trim()) return false;
  if (r.which.trim() === "*") return true;
  if (what === "run") {
    // Each command of a line counts: npm test && git push.
    const re = new RegExp(`^${start(r.which).split("*").map(escape).join(".*")}(?: .*)?$`);
    return text.split(/&&|\|\||[;|\n]/).some((c) => re.test(c.trim().replace(/\s+/g, " ")));
  }
  if (what === "open") {
    const host = text.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/[/:?#].*$/, "");
    const w = r.which.toLowerCase();
    return w.startsWith("*.") ? host.endsWith(w.slice(1)) : host === w;
  }
  return pathRegex(r.which.trim()).test(text.trim().replace(/^\.?\//, ""));
}

/** The strictest rule for something: never before ask; the project's before the team's. */
export function limitFor<T extends LimitRule>(rules: T[], what: LimitDo, text: string): T | undefined {
  const hit = rules.filter((r) => limitCovers(r, what, text));
  return hit.find((r) => r.when === "never") ?? hit[0];
}

/** A rule in Claude Code's words. In project settings a leading / is the top of the repository; a bare name matches at any depth. */
export function claudeRule(r: LimitRule): string {
  const w = r.which.trim();
  if (r.do === "run") return w === "*" ? "Bash" : `Bash(${start(w)} *)`;
  if (r.do === "open") return w === "*" ? "WebFetch" : `WebFetch(domain:${w})`;
  const path = w === "*" ? "/**" : w.includes("/") && !w.startsWith("/") && !w.startsWith("**/") ? `/${w}` : w;
  return `${r.do === "read" ? "Read" : "Edit"}(${path})`;
}

export interface ClaudePermissions {
  deny?: string[];
  ask?: string[];
  disableBypassPermissionsMode?: "disable";
}
export function claudePermissions(l: Limits): ClaudePermissions {
  const of = (when: LimitRule["when"]) => [...new Set(l.rules.filter((r) => r.when === when).map(claudeRule))];
  const deny = of("never");
  const ask = of("ask");
  return { ...(deny.length ? { deny } : {}), ...(ask.length ? { ask } : {}), ...(l.no_skip ? { disableBypassPermissionsMode: "disable" as const } : {}) };
}
