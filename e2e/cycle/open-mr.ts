// A person opens the merge request of a feature's branch in a team repository, with the text the ship stage wrote:
//   node --experimental-transform-types --no-warnings e2e/cycle/open-mr.ts <user> <repo> <slug>

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { as, clone, projectId } from "./lib.ts";

const [user, repo, slug] = process.argv.slice(2);
if (!user || !repo || !slug) throw new Error("open-mr.ts <user> <repo> <slug>");
const body = join(clone(user, repo), "docs/features", slug, "pr-body.md");
const text = existsSync(body) ? readFileSync(body, "utf8") : "";
const mr = await as(user).createMergeRequest(projectId(repo), `feat/${slug}`, "main", `${slug} (${repo})`, text);
console.log(`${user} · ${repo}: !${mr.iid}`);
