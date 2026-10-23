import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { refSource, workingTreeSource } from "../src/index.ts";

const temp: string[] = [];
afterAll(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("a design snapshot among the files of a ref", () => {
  it("is read as its exact bytes, and the files after it in the batch stay whole", () => {
    const root = mkdtempSync(join(tmpdir(), "hub-binary-"));
    temp.push(root);
    const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@x", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@x", GIT_CONFIG_GLOBAL: "/dev/null" };
    const git = (...a: string[]) => execFileSync("git", a, { cwd: root, env });
    git("init", "-q", "-b", "main");
    mkdirSync(join(root, "docs/design"), { recursive: true });
    // Bytes that are not valid UTF-8, then a text file sorted after them.
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0xfe, 0x00, 0xc3, 0x28, 0x80]);
    writeFileSync(join(root, "docs/design/a.png"), png);
    writeFileSync(join(root, "docs/screens.md"), "# Screens — ünïcode\n");
    git("add", ".");
    git("commit", "-q", "-m", "x");
    const ref = refSource(root, "HEAD");
    expect(Buffer.from(ref.bytes!("docs/design/a.png")!)).toEqual(png);
    expect(ref.read("docs/screens.md")).toBe("# Screens — ünïcode\n");
    expect(Buffer.from(workingTreeSource(root).bytes!("docs/design/a.png")!)).toEqual(png);
  });
});
