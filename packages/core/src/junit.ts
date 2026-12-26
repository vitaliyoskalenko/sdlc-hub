// A test report in the JUnit XML format, which nearly every test tool writes: the name, the result and the reason of
// each test. Only <testcase> and what it holds is read; a file in another format has none.

export interface TestResult {
  name: string;
  result: "passed" | "failed" | "skipped";
  /** Why it failed, the first lines. */
  message?: string;
  ms?: number;
}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const plain = (s: string) =>
  s
    .replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex, dec, name) => {
      const code = hex ? parseInt(hex, 16) : dec ? Number(dec) : undefined;
      return code === undefined ? (ENTITIES[name] ?? all) : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    // Terminal colours and other control characters.
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return m ? plain(m[1] ?? m[2] ?? "") : undefined;
};
const text = (body: string) => plain(body.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, s: string) => s.replace(/&/g, "&amp;")));
const short = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** The tests of one report file, in its order. */
export function parseJunit(xml: string): TestResult[] {
  const out: TestResult[] = [];
  for (const m of xml.matchAll(/<testcase\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/testcase\s*>)/g)) {
    const [, tag = "", body = ""] = m;
    const bad = /<(failure|error)\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/\1\s*>)/.exec(body);
    const seconds = Number(attr(tag, "time"));
    const message = bad ? (attr(bad[2] ?? "", "message") || text(bad[3] ?? "")).trim().split("\n").slice(0, 6).join("\n") : "";
    out.push({
      name: short((attr(tag, "name") || "A test without a name").replace(/\s+/g, " ").trim(), 300),
      result: bad ? "failed" : /<skipped\b/.test(body) ? "skipped" : "passed",
      ...(message ? { message: short(message, 600) } : {}),
      ...(attr(tag, "time") !== undefined && Number.isFinite(seconds) && seconds >= 0 ? { ms: Math.round(seconds * 1000) } : {}),
    });
  }
  return out;
}

/** What a run keeps: the counts of all, and each test, the failed first, up to a limit so that hub-state stays small. */
export function testsOf(all: TestResult[], max = 1000): { passed: number; failed: number; skipped: number; tests: TestResult[] } {
  const n = (r: TestResult["result"]) => all.filter((t) => t.result === r).length;
  const order = { failed: 0, skipped: 1, passed: 2 };
  return { passed: n("passed"), failed: n("failed"), skipped: n("skipped"), tests: all.map((t, i) => ({ t, i })).sort((a, b) => order[a.t.result] - order[b.t.result] || a.i - b.i).slice(0, max).map((x) => x.t) };
}
