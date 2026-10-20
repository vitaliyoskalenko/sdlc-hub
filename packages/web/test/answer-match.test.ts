import { describe, expect, it } from "vitest";
import { answersFor } from "../src/answer-match.ts";

// The spec's two answered questions and the backend's open items of low-stock-alerts, as the cycle has them.
const Q1 = { n: 1, text: "Is the threshold set per product, or per variant of a product (size, colour) where a product has variants? Default now: per product, judged on the product's total available stock.", answer: "Per product." };
const Q2 = { n: 2, text: "Who measures the baselines of failed orders, out-of-stock complaints and crossings restocked before zero (§7), and when? Default now: the support team counts failed orders and complaints, and the warehouse team measures restocked crossings from the stock history, all over the 4 weeks before release.", answer: "The support team lead." };
const spec = [Q1, Q2];

describe("which of the spec's answers an open item of a team's design is about", () => {
  it("offers the answer whose question the item repeats", () => {
    expect(answersFor("Spec §8: threshold per product or per variant — this design takes the default, per product on the total available stock (decision override, §1)", spec)).toEqual([Q1]);
  });

  it("offers none for an item about something else, even when a word or two are shared", () => {
    expect(answersFor("The Staff directory's interface (active, role, email by staff id) and its availability are not confirmed (ADR-0004); while it is down, notifications are late and emails may be abandoned at 10 minutes", spec)).toEqual([]);
    expect(answersFor("The stock records and the catalogue do not yet send versioned events with retry until acknowledged (ADR-0001). Without them, changes go unjudged and crossings are missed", spec)).toEqual([]);
    expect(answersFor("Effort budget and deadline are not stated in the spec", spec)).toEqual([]);
    expect(answersFor("Size class: five outside owners must build or change something for this feature (decision override, §1)", spec)).toEqual([]);
  });
});
