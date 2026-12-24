import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { contentHash } from "@sdlc-hub/core";
import { signedVersion } from "../src/index.ts";

const dir = mkdtempSync(join(tmpdir(), "hub-signed-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x", GIT_CONFIG_GLOBAL: "/dev/null" };
const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, env, encoding: "utf8" }).trim();
const F = "docs/features/a";
const put = (files: Record<string, string>) => {
  for (const [p, t] of Object.entries(files)) {
    mkdirSync(join(dir, F, p, ".."), { recursive: true });
    writeFileSync(join(dir, F, p), t);
  }
  git("add", ".");
  git("commit", "-q", "-m", "x");
};

describe("the version of a document a sign-off approved", () => {
  it("is the commit where the file had that hash, with the files of a folder that changed since", () => {
    git("init", "-q", "-b", "main");
    put({ "screens.md": "# v1\n", "design/A.png": "a1", "design/B.png": "b1" });
    put({ "other.md": "later\n" });
    put({ "screens.md": "# v2\n", "design/A.png": "a2", "design/C.png": "c1" });
    const v = signedVersion(dir, `${F}/screens.md`, contentHash("# v1\n"), `${F}/design`)!;
    expect(v.changed).toEqual([`${F}/design/A.png`, `${F}/design/C.png`]);
    expect(v.bytes(`${F}/design/A.png`)!.toString()).toBe("a1");
    expect(v.bytes(`${F}/design/C.png`)).toBeUndefined(); // new since
    expect(v.lines(`${F}/screens.md`)).toEqual([{ was: "# v1", now: "# v2" }]);
    expect(v.lines(`${F}/other.md`)).toEqual([{ was: "", now: "later" }]);
    expect(signedVersion(dir, `${F}/screens.md`, contentHash("never"), `${F}/design`)).toBeUndefined();
  });
});
