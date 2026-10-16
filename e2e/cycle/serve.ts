// A person's site, with their real assistant in the console: the hub's plugin from their checkout and SDD loaded by
// --plugin-dir, so this machine's plugin registry is not touched. The stand-in `claude` that setup uses is left off
// PATH. Runs until Ctrl+C.
//   node --experimental-transform-types --no-warnings e2e/cycle/serve.ts <user> [port]

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { clone, envOf, home } from "./lib.ts";

const [user, port = "4180"] = process.argv.slice(2);
if (!user) throw new Error("serve.ts <user> [port]");
const dir = clone(user, "product-specs");
const sdd = resolve(process.env["CYCLE_SDD"] ?? join(process.env["CYCLE_WORK"] ?? "", "../sdd"));
const plugins = [join(dir, "hub/plugin"), ...(existsSync(join(sdd, ".claude-plugin")) ? [sdd] : [])];
// The real assistants first; the person's bin (setup's stand-in claude) is not on PATH here.
const stand = join(home(user), "bin");
const path = [join(homedir(), ".local/bin"), "/opt/homebrew/bin", ...(process.env["PATH"] ?? "").split(":").filter((p) => p && p !== stand)].join(":");
const cli = resolve(import.meta.dirname, "../../packages/cli/dist/cli.mjs");
const server = spawn("node", [cli, "serve", "--port", port, "--plugin-dir", plugins.join(",")], { cwd: dir, env: { ...envOf(user), PATH: path }, stdio: "inherit" });
console.log(`${user}: the console runs the real assistant, with --plugin-dir ${plugins.join(" ")}`);
process.on("SIGINT", () => server.kill("SIGINT"));
server.on("exit", (code) => process.exit(code ?? 0));
