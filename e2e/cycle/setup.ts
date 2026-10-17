// One person sets their machine up with the script the admin generated for them, as install.ts does for everyone:
// for a person added later, or a workspace that was removed. Claude Code is a stand-in here, so the script's
// "claude plugin install" does not touch this machine's plugin registry.
//   node --experimental-transform-types --no-warnings e2e/cycle/setup.ts <user>

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseConfig, parseRoles, setupScript } from "@sdlc-hub/core";
import { as, home, projectId, run } from "./lib.ts";

const [user] = process.argv.slice(2);
if (!user) throw new Error("setup.ts <user>");
const admin = as("nazar.t");
const specs = projectId("product-specs");
const config = parseConfig((await admin.file(specs, ".hub/config.yaml", "main"))!, "config").value!;
const person = parseRoles((await admin.file(specs, ".hub/roles.yaml", "main"))!, "roles").value!.people.find((p) => p.user === user);
if (!person) throw new Error(`${user} is not in roles.yaml on main: add them on the Team page first`);
const dir = home(user);
mkdirSync(join(dir, "bin"), { recursive: true });
writeFileSync(join(dir, "setup.sh"), setupScript({ config, person, shell: "bash", release: "cycle", date: new Date().toISOString().slice(0, 10), by: "nazar.t" }));
writeFileSync(join(dir, "bin/claude"), `#!/bin/sh\necho "$@" >> "${join(dir, "claude-setup.log")}"\n`, { mode: 0o755 });
const out = run(user, dir, "bash", [join(dir, "setup.sh")], { PATH: `${join(dir, "bin")}:${process.env["PATH"]}`, HUB_NO_START: "1" });
console.log(out.trim());
