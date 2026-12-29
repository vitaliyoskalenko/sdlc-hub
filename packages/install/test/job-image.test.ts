import { describe, expect, it } from "vitest";
import { hubGuardCi, hubReportJob } from "../src/ci.ts";

describe("the image of the hub's jobs", () => {
  const files = { report: hubReportJob({ specs: "shop/product-specs", team: "web", stage: ".post" }), guard: hubGuardCi() };
  for (const [name, text] of Object.entries(files))
    it(`${name}: has git in it, and downloads git only where an admin chose an image without it`, () => {
      const images = [...text.matchAll(/^ +image: (.*)$/gm)].map((m) => m[1]);
      expect(images.length).toBeGreaterThan(0);
      expect(new Set(images)).toEqual(new Set(["node:22"]));
      const lines = text.split("\n").filter((l) => l.includes("apk add"));
      expect(lines.length).toBeGreaterThan(0);
      for (const l of lines) expect(l.trim()).toBe("command -v git >/dev/null || apk add --no-cache git >/dev/null");
    });
});
