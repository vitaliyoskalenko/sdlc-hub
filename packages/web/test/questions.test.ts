import { describe, expect, it } from "vitest";
import type { OpenQuestion } from "../src/api.ts";
import { asksMe, whoAnswers } from "../src/questions.tsx";

const q = (o: Partial<OpenQuestion>): OpenQuestion => ({ from: "web", text: "?", open: true, overdue: false, ...o });
const name = (u: string) => ({ "petro.v": "Petro V.", "olena.k": "Olena K." })[u] ?? u;

describe("open questions of a step", () => {
  it("are summed up in one line: how many are overdue and who answers them", () => {
    expect(whoAnswers([q({ user: "petro.v", overdue: true }), q({ user: "olena.k", overdue: true }), q({ user: "petro.v" }), q({ owner: "Security Lead" })], name)).toBe("2 overdue · Petro V. 2, Olena K. 1, nobody told 1");
    expect(whoAnswers([q({ user: "petro.v" })], name)).toBe("Petro V. 1");
  });

  it("are a person's when they name them, and the spec's are the PO's when nobody is named", () => {
    const po = asksMe({ user: "olena.k", roles: ["po"] });
    expect(po(q({ from: "spec" }))).toBe(true);
    expect(po(q({ from: "spec", user: "petro.v" }))).toBe(false);
    expect(po(q({}))).toBe(false);
    expect(asksMe({ user: "petro.v", roles: ["dev"] })(q({ user: "petro.v" }))).toBe(true);
    expect(asksMe({ user: "petro.v", roles: ["dev"] })(q({ user: "petro.v", open: false }))).toBe(false);
  });
});
