import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyEdit } from "../shared/edits.ts";
import { howSolid, openQuestions, questionText, sameForAll, shareText } from "../shared/insight.ts";
import { mergeRerun } from "../shared/merge.ts";
import { sampleDecision } from "../shared/sample.ts";
import { rank } from "../shared/scoring.ts";
import { suggestWeights, swings, type Pick } from "../shared/tradeoffs.ts";
import type { ScoreValue } from "../shared/types.ts";
import { make } from "./helpers.ts";

const cell = fc.constantFrom<ScoreValue | null>(null, 1, 2, 3, 4, 5);
const anyDecision = fc.integer({ min: 1, max: 5 }).chain((n) =>
  fc.tuple(
    fc.array(fc.integer({ min: 0, max: 10 }), { minLength: n, maxLength: n }),
    fc.array(fc.array(cell, { minLength: n, maxLength: n }), { minLength: 2, maxLength: 4 }),
    fc.subarray([...Array(n).keys()], { maxLength: 1 }),
  )).map(([w, rows, musts]) => make(w, rows, musts));

describe("what to find out next", () => {
  it("finds the answers that matter in the example", () => {
    const qs = openQuestions(sampleDecision).map((q) => [q.option, q.factor, questionText(q)]);
    expect(qs).toEqual([
      ["Go freelance", "Health insurance", "If it’s very good, Go freelance wins. If it’s bad or worse, it’s ruled out."],
      ["Northwind offer", "Team", "If it’s very bad, Stay put wins."],
    ]);
  });
  it("says when the leader could be ruled out, and when nothing would be left", () => {
    const two = openQuestions(make([5, 5], [[5, null], [2, 5]], [1]));
    expect(two[0]).toMatchObject({ option: "O0", mustHave: true });
    expect(questionText(two[0]!)).toBe("If it’s bad or worse, it’s ruled out and O1 wins.");
    const one = openQuestions(make([5, 5], [[5, null], [5, 1]], [1]));
    expect(questionText(one[0]!)).toBe("If it’s bad or worse, it’s ruled out and nothing is left.");
  });
  it("asks nothing when no answer matters", () => {
    expect(openQuestions(make([9, 1], [[5, null], [1, 3]]))).toEqual([]);
    expect(openQuestions(make([5], [[5], [1]]))).toEqual([]);
    expect(openQuestions(make([5], [[null]]))).toEqual([]);
  });
  it("puts the most decisive question first", () => {
    const qs = openQuestions(make([4, 9, 4], [[4, null, 4], [4, 3, null]]));
    expect(qs[0]!.factor).toBe("F1");
    // Two answers rule out the leader; only one answer to the heavier factor matters.
    expect(openQuestions(make([1, 9], [[null, 5], [4, null]], [0])).map((q) => [q.factor, q.flips.length])).toEqual([["F0", 2], ["F1", 1]]);
  });
  it("always agrees with giving that answer", () => {
    fc.assert(fc.property(anyDecision, (d) => {
      const before = rank(d);
      const qs = openQuestions(d);
      for (const o of d.options) for (const f of d.factors) {
        if (d.scores.find((s) => s.optionId === o.id && s.factorId === f.id)?.value !== null) continue;
        const q = qs.find((x) => x.optionId === o.id && x.factorId === f.id);
        for (const value of [1, 2, 3, 4, 5] as const) {
          const after = rank(applyEdit(d, { type: "score", optionId: o.id, factorId: f.id, value }));
          const flip = q?.flips.find((x) => x.value === value);
          if (flip?.winner) expect(after.leader!.name).toBe(flip.winner);
          const clean = (r: typeof after) => r.leader && r.status !== "tie";
          if (clean(before) && clean(after)) expect(!!flip).toBe(before.leader!.optionId !== after.leader!.optionId);
        }
      }
    }));
  });
});

describe("how solid it is", () => {
  it("is repeatable and adds up", () => {
    const a = howSolid(sampleDecision);
    expect(howSolid(sampleDecision)).toEqual(a);
    expect(a.reduce((n, x) => n + x.share, 0)).toBeCloseTo(1);
    expect(a[0]!.share).toBeLessThan(0.7);
  });
  it("is sure about a landslide and split on identical options", () => {
    expect(howSolid(make([8, 8], [[5, 5], [1, 1]]))[0]).toMatchObject({ name: "O0", share: 1 });
    for (const x of howSolid(make([8, 8, 8], [[3, 3, 3], [3, 3, 3]]))) expect(x.share).toBeCloseTo(0.5, 1);
  });
  it("never lets an option that fails a must-have win, and has nothing to say without weights", () => {
    const s = howSolid(make([1, 9], [[1, 5], [5, 1]], [0]));
    expect(s.find((x) => x.name === "O0")!.share).toBe(0);
    expect(howSolid(make([0], [[1], [5]]))).toEqual([]);
    expect(howSolid(make([5], [[1]]))).toEqual([]);
  });
  it("leaves a weight of 0 and known must-haves alone", () => {
    // Nudged, the 0 would favour O1; a nudged 3 would sometimes be ruled out.
    expect(howSolid(make([3, 0], [[5, 1], [1, 5]]))[0]).toMatchObject({ name: "O0", share: 1 });
    expect(howSolid(make([1, 10], [[3, 5], [3, 1]], [0]))[0]).toMatchObject({ name: "O0", share: 1 });
  });
  it("agrees with the ranking when nothing is nudged or unknown", () => {
    fc.assert(fc.property(anyDecision, (d) => {
      const full = { ...d, scores: d.scores.map((s) => ({ ...s, value: s.value ?? (4 as const) })) };
      const r = rank(full);
      if (!d.factors.some((f) => f.weight)) expect(howSolid(full, false)).toEqual([]); // a must-have can leave one option, but there are no weights to test
      else if (r.leader && r.status !== "tie") expect(howSolid(full, false)[0]).toMatchObject({ optionId: r.leader.optionId, share: 1 });
    }), { numRuns: 40 });
  });
  it("puts shares into words", () => expect([1, 0.96, 0.7, 0.04].map(shareText)).toEqual(["almost every version", "almost every version", "about 7 of 10 versions", "almost no version"]));
});

it("spots factors that are the same for every option", () => {
  expect(sameForAll(make([5, 5, 0, 5], [[3, 3, 2, null], [3, 4, 2, null]]))).toEqual(["F0"]);
  expect(sameForAll(make([5], [[2], [2]], [0]))).toEqual([]);
  expect(sameForAll(make([5], [[2]]))).toEqual([]);
});

describe("either/or questions", () => {
  it("uses factors the options differ on, strongest pull first, without must-haves", () => {
    const s = swings(sampleDecision);
    expect(s.map((x) => x.name)).toEqual(["Commute", "Pay", "Learning"]);
    expect(s[1]).toMatchObject({ best: { value: 5, option: "Northwind offer" }, worst: { value: 2 } });
  });
  it("leaves out must-haves, weights of 0, and factors without a real difference", () => {
    expect(swings(make([5, 5, 5, 0, 5, 5], [[5, 1, 5, 5, 3, null], [1, 5, 1, 1, 3, 5]], [2])).map((x) => x.name)).toEqual(["F0", "F1"]);
  });
  it("changes nothing when your answers already fit, or you skip", () => {
    const s = swings(sampleDecision); // 7×4=28, 8×3=24, 6×3=18
    for (const picks of [["first", "first"], [null, null]] as (Pick | null)[][])
      expect(suggestWeights(s, picks)).toMatchObject({ exact: true, weights: s.map((x) => ({ from: x.weight, to: x.weight })) });
  });
  it("makes the smallest change that fits an answer", () => {
    const s = swings(make([5, 5], [[5, 1], [1, 5]]));
    const w = (p: Pick) => suggestWeights(s, [p]).weights.map((x) => x.to);
    expect(w("same")).toEqual([5, 5]);
    expect(Math.abs(w("first")[0]! - w("first")[1]!)).toBe(1);
    expect(w("first")[0]).toBeGreaterThan(w("first")[1]!);
    expect(w("second")[0]).toBeLessThan(w("second")[1]!);
  });
  it("takes the size of the difference into account", () => {
    // A tiny difference in F0 preferred over a huge one in F1 means F0 matters far more.
    const [a, b] = [make([5, 5], [[3, 1], [2, 5]])].map(swings)[0]!;
    const { weights, exact } = suggestWeights([a!, b!], [a!.name === "F0" ? "first" : "second"]);
    const to = Object.fromEntries(weights.map((x) => [x.name, x.to]));
    expect(exact).toBe(true);
    expect(to.F0!).toBeGreaterThan(4 * to.F1!);
  });
  it("finds a fit whenever one exists, and says when none does", () => {
    const chain = fc.array(fc.record({ now: fc.integer({ min: 1, max: 10 }), real: fc.integer({ min: 1, max: 10 }), gap: fc.integer({ min: 1, max: 4 }) }), { minLength: 2, maxLength: 6 });
    fc.assert(fc.property(chain, (xs) => {
      const s = xs.map((x, i) => ({ factorId: `f${i}`, name: `F${i}`, weight: x.now, best: { value: 1 + x.gap, option: "a" }, worst: { value: 1, option: "b" } }));
      const pull = xs.map((x) => x.real * x.gap);
      const picks = pull.slice(1).map((p, i): Pick => (pull[i]! > p ? "first" : pull[i]! < p ? "second" : "same"));
      const got = suggestWeights(s, picks);
      expect(got.exact).toBe(true);
      picks.forEach((p, i) => {
        const lead = got.weights[i]!.to * xs[i]!.gap - got.weights[i + 1]!.to * xs[i + 1]!.gap;
        if (p !== "same") expect(Math.sign(lead)).toBe(p === "first" ? 1 : -1);
      });
    }));
    const steep = [1, 4, 4, 4, 4, 4].map((gap, i) => ({ factorId: `f${i}`, name: `F${i}`, weight: 5, best: { value: 1 + gap, option: "a" }, worst: { value: 1, option: "b" } }));
    expect(suggestWeights(steep, Array<Pick>(5).fill("first")).exact).toBe(false);
  });
});

describe("gut answer", () => {
  const d = make([5], [[5], [1], [3]]);
  const hoped = applyEdit(d, { type: "gut", optionId: "o1" });
  it("is remembered, can be 'don't know', and ignores unknown options", () => {
    expect(hoped.gut).toBe("o1");
    expect(applyEdit(d, { type: "gut", optionId: null }).gut).toBeNull();
    expect(applyEdit(d, { type: "gut", optionId: "nope" })).toBe(d);
    expect(applyEdit(hoped, { type: "gut", optionId: "o1" })).toBe(hoped);
  });
  it("follows a merge and is forgotten with its option", () => {
    expect(applyEdit(hoped, { type: "merge-options", from: "o1", into: "o2" }).gut).toBe("o2");
    expect("gut" in applyEdit(hoped, { type: "remove-option", id: "o1" })).toBe(false);
    expect(applyEdit(hoped, { type: "remove-option", id: "o2" }).gut).toBe("o1");
  });
  it("survives reading the rant again only if the option does", () => {
    const fresh = { ...d, options: d.options.map((o) => ({ ...o, id: `n${o.id}` })), scores: [] };
    expect(mergeRerun(hoped, fresh).gut).toBe("o1");
    expect("gut" in mergeRerun(hoped, { ...fresh, options: fresh.options.filter((o) => o.name !== "O1") })).toBe(false);
  });
});
