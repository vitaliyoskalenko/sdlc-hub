// What a person's assistant showed it has: an MCP server whose tools answered in a session (/hub:connect calls
// hub_connected). Kept per checkout in the git directory, outside the repository, and never sent anywhere. Where the
// assistant's own CLI cannot say whether a server works (Codex, Cursor), this is the hub's best evidence.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface Seen {
  ok: boolean;
  at: string;
  note?: string;
}
export type SeenTools = Record<string, Record<string, Seen>>;

function file(root: string): string {
  const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim();
  return join(resolve(root, common), "sdlc-hub", "tools.json");
}

export function readSeen(root: string): SeenTools {
  try {
    const f = file(root);
    return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as SeenTools) : {};
  } catch {
    return {};
  }
}

export function writeSeen(root: string, assistant: string, id: string, seen: Seen): void {
  const f = file(root);
  const all = readSeen(root);
  all[assistant] = { ...(all[assistant] ?? {}), [id]: seen };
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, `${JSON.stringify(all, null, 2)}\n`);
}
