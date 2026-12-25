// Writes what an engine stage would leave, as a stub: for looking at the flow with many teams without spending tokens.
//   node --experimental-transform-types --no-warnings e2e/cycle/stub.ts <user> <repo> <slug> <stage> [args]
// In product-specs: specify, ux-flows, screens, plan-tests. In a team repository, on feat/<slug>, committed as the
// person: design, tasks, build <T1=done,T2=in_progress,...>, review <PASS|CHANGES>, ship, fix <BUG-NNNN>.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { clone, NAMES, run } from "./lib.ts";

const [user, repo, slug, stage, arg = ""] = process.argv.slice(2);
if (!user || !repo || !slug || !stage) throw new Error("stub.ts <user> <repo> <slug> <stage> [args]");
const dir = clone(user, repo);
const docs = join(dir, "docs/features", slug);
const put = (path: string, text: string, base = docs) => {
  mkdirSync(dirname(join(base, path)), { recursive: true });
  writeFileSync(join(base, path), text);
};
const client = !["product-specs", "backend"].includes(repo);
const day = new Date().toISOString().slice(0, 10);
const ACS = [
  ["AC-01", "happy path", "a customer has a paid order", "they open it", "they see its status: Packed, On the way or Delivered"],
  ["AC-02", "error", "the status cannot be read", "the customer opens the order", "they read: Status not available. Try again."],
  ["AC-03", "authorization", "an order of someone else", "a customer opens its address", "they read that the order does not exist"],
] as const;

const TASKS = client
  ? [["T1", "The status line with its states, on a mock", "ui", ""], ["T2", "The client for the order status", "ports", "T1"], ["T3", "Connect the screen to the real status", "wiring", "T2, backend:T2"]]
  : [["T1", "The status of an order and its changes", "app", ""], ["T2", "GET /orders/{id}/status", "ports", "T1"], ["T3", "Read the carrier's updates", "wiring", "T2"]];
const tracker = (states: Record<string, string>) =>
  `# Tracker\n\n| # | Task | Layer | Owner | Estimate | Blocked by | Status |\n|---|---|---|---|---|---|---|\n${TASKS.map(([id, title, layer, by]) => `| ${id} | ${title} | ${layer} | ${user} | S | ${by || "—"} | ${states[id!] ?? "todo"} |`).join("\n")}\n`;

const stages: Record<string, () => void> = {
  specify: () => {
    put(".size", "M\n");
    put(".route", "standard\n");
    put("spec.md", `# Order tracking\n\n## 1. Context\n\nCustomers write to support to ask where their order is. They should see it themselves, in the web shop and in both apps.\n\n## 4. User stories\n\n- US-01 As a customer I see where my order is.\n\n## 5. Acceptance criteria\n\n${ACS.map(([id, kind, g, w, t]) => `### ${id} (US-01) — ${kind}\n\n**Given** ${g}\n**When** ${w}\n**Then** ${t}\n`).join("\n")}\n## 8. Open questions\n\nNone.\n`);
  },
  "ux-flows": () => put("ux-flows.md", "# Order tracking: flows\n\nOrders → Order → the status line. The same on web, Android and iOS.\n"),
  screens: () => put("screens.md", "# Order tracking: screens\n\n## SCR-01 Order\n\nStates: loading, packed, on the way, delivered, not available (\"Status not available. Try again.\").\n"),
  "plan-tests": () => put("test-plan.md", `# Order tracking: test plan\n\n${ACS.map(([id, kind]) => `- ${id}: ${kind}, by hand on each client and by an API test.`).join("\n")}\n`),
  design: () => {
    put("sad.md", "---\nfeature_size: M\n---\n\n# Order tracking: technical design\n\nThe backend keeps the status and gives it to every client by one call. Clients never ask the carrier.\n");
    put("adr/ADR-0001-status-in-backend.md", "# ADR-0001: the backend keeps the status\n\nAccepted. One place asks the carrier.\n");
    put("_sequences-log.md", "One flow: a client reads the status.\n");
    put("data-model.md", "# Data model\n\nOrderStatus: order_id, status (packed, on_the_way, delivered), changed_at.\n");
    put("contracts/openapi.yaml", 'openapi: 3.1.0\ninfo: { title: Order status, version: 1.0.0 }\npaths:\n  /orders/{id}/status:\n    get:\n      parameters: [{ name: id, in: path, required: true, schema: { type: string } }]\n      responses:\n        "200": { description: The status }\n        "404": { description: No such order }\n');
  },
  tasks: () => {
    if (client && !existsSync(join(docs, "sad.md"))) put("sad.md", `---\nfeature_size: M\n---\n\n# Order tracking on ${repo}\n\nOne status line on the order screen.\n`);
    put("tasks.json", `${JSON.stringify({ slug, tasks: TASKS.map(([id, title, layer, by]) => ({ id, title, layer, deps: by ? by.split(", ").filter((d) => !d.includes(":")) : [], acs: ACS.map((a) => a[0]), dod: "Its test passes.", file: `docs/features/${slug}/tasks/${id!.toLowerCase()}.md` })) }, null, 2)}\n`);
    for (const [id, title] of TASKS) put(`tasks/${id!.toLowerCase()}.md`, `# ${id} ${title}\n\nA stub task of the test cycle.\n`);
    put("tasks/tracker.md", tracker({}));
  },
  build: () => {
    const states = Object.fromEntries(arg.split(",").map((x) => x.split("=") as [string, string]));
    put("tasks/tracker.md", tracker(states));
    const file = repo === "ios-app" ? "Sources/OrderStatus.swift" : repo === "android-app" ? "app/src/main/kotlin/OrderStatus.kt" : "src/order-tracking.js";
    put(file, `// Order tracking, a stub for the test cycle: ${Object.entries(states).map(([k, v]) => `${k} ${v}`).join(", ")}.\n${repo.endsWith("-app") ? "" : 'export const statuses = ["packed", "on_the_way", "delivered"];\n'}`, dir);
  },
  review: () => {
    let n = 1;
    const name = () => `_review/review-${day}${n > 1 ? `-${n}` : ""}.md`;
    while (existsSync(join(docs, name()))) n++;
    put(name(), `# Review of order tracking\n\n- **Gate result: \`${arg === "PASS" ? "PASS" : "CHANGES REQUESTED"}\`**\n\n${arg === "PASS" ? "Nothing blocks." : "The text of the not-available state differs from screens.md."}\n`);
  },
  ship: () => {
    put("changelog.md", "- Customers see where their order is.\n");
    put("pr-body.md", `Order tracking in ${repo}. A stub of the test cycle.\n`);
  },
  fix: () => {
    put(`_fixes/${day}-${arg.toLowerCase()}.md`, `# ${arg}\n\nFixed, with a test.\n`);
    const log = join(docs, "changelog.md");
    put("changelog.md", `${existsSync(log) ? readFileSync(log, "utf8") : ""}- ${arg} fixed.\n`);
  },
};
const write = stages[stage];
if (!write) throw new Error(`No stage ${stage}: ${Object.keys(stages).join(", ")}`);
write();
if (repo !== "product-specs") {
  run(user, dir, "git", ["add", "-A"]);
  run(user, dir, "git", ["commit", "-qm", `${slug}: ${stage}${arg ? ` ${arg}` : ""} (stub)`]);
}
console.log(`${NAMES[user]} · ${repo} · ${stage} ${arg}`);
