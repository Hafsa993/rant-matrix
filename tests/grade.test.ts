import { describe, expect, it } from "vitest";
import type { Extraction } from "../server/extract.ts";
import { grade } from "../trial/grade.ts";
import { rants, type Gold } from "../trial/rants.ts";
import { make } from "./helpers.ts";

const named = (): Extraction => {
  const d = make([8, 3], [[5, null], [1, 4]], [0]);
  d.options[0]!.name = "Honda"; d.options[1]!.name = "Skoda"; d.factors[0]!.name = "Boot"; d.factors[1]!.name = "Price";
  return { kind: "decision", decision: d };
};
const gold: Gold = {
  id: "g", rant: "", options: [/honda/i, /skoda/i], notOptions: [/mazda/i], factors: [/boot/i, /price/i], musts: [/boot/i],
  heavier: [[/boot/i, /price/i]], scores: [[/honda/i, /boot/i, "good"], [/skoda/i, /boot/i, "bad"], [/honda/i, /price/i, "unknown"]],
};

describe("trial grading", () => {
  it("gives full marks for a perfect answer", () => {
    const g = grade(gold, named());
    expect(g.notes).toEqual([]);
    expect([g.options, g.factors, g.musts, g.heavier, g.scores]).toEqual([{ hit: 3, total: 3 }, { hit: 2, total: 2 }, { hit: 1, total: 1 }, { hit: 1, total: 1 }, { hit: 3, total: 3 }]);
  });
  it("marks wrong scores, order, extras and missing items", () => {
    const g = grade({ ...gold, notOptions: [/skoda/i], factors: [/colour/i], musts: undefined, heavier: [[/price/i, /boot/i]], scores: [[/honda/i, /boot/i, "bad"], [/skoda/i, /price/i, "unknown"], [/audi/i, /boot/i, "unknown"], [/honda/i, /colour/i, "unknown"]] }, named());
    expect([g.options.hit, g.factors.hit, g.musts, g.heavier.hit, g.scores.hit]).toEqual([2, 0, { hit: 0, total: 1 }, 0, 0]);
  });
  it("does not let one option count twice", () => expect(grade({ ...gold, options: [/honda/i, /hon/i], notOptions: [] }, named()).options.hit).toBe(1));
  it("fails everything when the outcome is wrong", () => {
    const g = grade(gold, { kind: "no-decision", sentences: [] });
    expect([g.kind, g.options.hit, g.scores.hit]).toEqual([false, 1, 0]); // the 1 is "Mazda is absent"
  });
  it("checks which options could go several ways, and marks extra ones", () => {
    const got = named();
    if (got.kind !== "decision") throw new Error();
    got.decision.options[0]!.outcomes = ["a", "b"].map((id) => ({ id, name: id, chance: null, scores: {}, origin: "ai", evidence: [] }));
    const name = new RegExp(got.decision.options[0]!.name);
    expect(grade({ ...gold, ways: [name] }, got).ways).toEqual({ hit: 1, total: 1 });
    expect(grade(gold, got).ways).toEqual({ hit: 0, total: 1 });
    expect(grade({ ...gold, ways: [name] }, named()).ways).toEqual({ hit: 0, total: 1 });
  });
  it("has 23 rants with unique ids", () => {
    expect(rants).toHaveLength(23);
    expect(new Set(rants.map((r) => r.id)).size).toBe(23);
    for (const r of rants) if (!r.kind) expect(r.options!.length).toBeGreaterThanOrEqual(2);
  });
});
