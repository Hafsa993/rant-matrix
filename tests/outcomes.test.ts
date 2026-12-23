import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { fingerprint } from "../shared/chat.ts";
import { applyEdit, type Edit } from "../shared/edits.ts";
import { verdict } from "../shared/explain.ts";
import { chanceText, chanceTippingPoints, howSolid, openQuestions, questionText, sameForAll } from "../shared/insight.ts";
import { mergeRerun } from "../shared/merge.ts";
import { isSplit, withChance } from "../shared/outcomes.ts";
import { drivers, parts, rank, tippingPoints } from "../shared/scoring.ts";
import { sampleDecision } from "../shared/sample.ts";
import { swings } from "../shared/tradeoffs.ts";
import type { Decision, Outcome, ScoreValue } from "../shared/types.ts";
import { make, split } from "./helpers.ts";

vi.setConfig({ testTimeout: 60_000 }); // the random ones are slow when everything runs at once
const row = (d: Decision, id = "o0") => rank(d).ranked.find((r) => r.optionId === id)!;
const outs = (d: Decision, i = 0) => d.options[i]!.outcomes!;
const near = (a: (number | null)[], b: number[]) => a.forEach((x, i) => expect(x).toBeCloseTo(b[i]!, 9));

describe("an option that could turn out several ways", () => {
  // Shared: F0 = 4. F1 is 5 if it goes well and 1 if it doesn't. Equal weights: 4.5 or 2.5.
  const gamble = (chance: number | null) => split(make([5, 5], [[4, null], [4, 4]]), 0, [[chance, { 1: 5 }], [chance === null ? null : 100 - chance, { 1: 1 }]]);

  it("scores the average of its outcomes, by hand", () => {
    const r = row(gamble(70));
    near([r.score, r.low, r.high], [0.7 * 4.5 + 0.3 * 2.5, 3.9, 3.9]);
    expect(r.outcomes).toEqual([{ id: "o0x0", name: "X0", chance: 70, score: 4.5, failed: [] }, { id: "o0x1", name: "X1", chance: 30, score: 2.5, failed: [] }]);
  });
  it("counts outcomes equally while nobody has said how likely they are, and shows the whole range", () => {
    const r = row(gamble(null));
    near([r.score, r.low, r.high], [3.5, 2.5, 4.5]);
  });
  it("shares what is left between the ones without a chance", () => {
    const d = split(make([5], [[null], [3]]), 0, [[40, { 0: 5 }], [null, { 0: 3 }], [null, { 0: 1 }]]);
    const r = row(d);
    near([r.score, r.low, r.high], [0.4 * 5 + 0.3 * 3 + 0.3, 0.4 * 5 + 0.6, 0.4 * 5 + 0.6 * 3]);
  });
  it("adds unknown scores to the range", () => near([row(split(make([5, 5], [[null, null], [3, 3]]), 0, [[50, { 1: 5 }], [50, { 1: 1 }]])).low, row(split(make([5, 5], [[null, null], [3, 3]]), 0, [[50, { 1: 5 }], [50, { 1: 1 }]])).high], [2, 4]));
  it("says when it hangs on the chances", () => {
    const d = split(make([5], [[null], [3]]), 0, [[null, { 0: 5 }], [null, { 0: 2 }]]);
    expect(verdict(rank(d)).detail).toBe("You haven’t said how likely each outcome is, and that could change the winner.");
    expect(verdict(rank(applyEdit(d, { type: "chance", optionId: "o0", outcomeId: "o0x0", chance: 90 }))).headline).toBe("O0 comes out ahead");
  });
  it("makes up its bar and the head to head from averages", () => {
    const d = gamble(70);
    expect(parts(d, "o0").map((p) => [p.factorId, p.known])).toEqual([["f0", true], ["f1", true]]);
    expect(parts(gamble(null), "o0")[1]!.known).toBe(true);
    expect(parts(split(make([5], [[3], [3]]), 0, [[50, { 0: null }], [50, {}]]), "o0")[0]!.known).toBe(false);
    near(drivers(d).map((x) => x.points), [0.1]);
  });

  describe("must-haves", () => {
    const must = (a: [number | null, ScoreValue | null], b: [number | null, ScoreValue | null]) => split(make([5, 5], [[null, 5], [5, 1]], [0]), 0, [[a[0], { 0: a[1] }], [b[0], { 0: b[1] }]]);
    it("rules it out only when every possible outcome fails", () => {
      expect(row(must([70, 5], [30, 1])).failed).toEqual([]);
      expect(row(must([70, 5], [30, 1])).outcomes!.map((x) => x.failed)).toEqual([[], ["F0"]]);
      expect(row(must([70, 2], [30, 1])).failed).toEqual(["F0"]);
      expect(row(must([0, 5], [100, 1])).failed).toEqual(["F0"]);
    });
    it("warns about the outcome that fails", () => {
      expect(verdict(rank(must([70, 5], [30, 1]))).detail).toContain("But if “X1” happens (30% likely), it fails a must-have: F0.");
      expect(verdict(rank(must([null, 5], [null, 1]))).detail).toContain("if “X1” happens, it fails");
      expect(verdict(rank(must([100, 5], [0, 1]))).detail).not.toContain("X1");
    });
    it("isn’t settled while the failing outcome could still be certain, or a must-have is unknown in one", () => {
      const far = (d: Decision) => ({ ...d, scores: d.scores.map((s) => (s.optionId === "o1" ? { ...s, value: 1 as const } : s)), factors: d.factors.map((f) => ({ ...f, weight: f.id === "f0" ? 1 : 10 })) });
      const rival = (d: Decision) => applyEdit(far(d), { type: "score", optionId: "o1", factorId: "f0", value: 3 });
      expect(rank(rival(must([70, 5], [30, 1]))).status).toBe("clear");
      expect(rank(rival(must([null, 5], [null, 1]))).status).toBe("unsettled");
      expect(rank(rival(must([70, 5], [30, null]))).leader!.unconfirmed).toEqual(["F0"]);
      expect(rank(rival(must([100, 5], [0, null]))).leader!.unconfirmed).toEqual([]);
    });
  });
});

describe("chances", () => {
  const at = (...cs: (number | null)[]): Outcome[] => cs.map((chance, i) => ({ id: `${i}`, name: `${i}`, chance, scores: {}, origin: "user", evidence: [] }));
  const after = (cs: (number | null)[], i: number, chance: number | null) => withChance(at(...cs), `${i}`, chance).map((x) => x.chance);
  it("gives the other one the rest", () => expect([after([null, null], 0, 70), after([50, 50], 1, 80), after([100, 0], 0, 40)]).toEqual([[70, 30], [20, 80], [40, 60]]));
  it("moves several others in proportion, in whole numbers", () => expect([after([50, 30, 20], 0, 0), after([100, 0, 0], 0, 50), after([10, 45, 45], 0, 1)]).toEqual([[0, 60, 40], [50, 25, 25], [1, 50, 49]]));
  it("leaves the rest open while more than one has none", () => expect([after([null, null, null], 0, 40), after([40, null, null], 1, 25), after([40, null, null, null], 1, 80)]).toEqual([[40, null, null], [40, 25, 35], [20, 80, null, null]]));
  it("can be cleared, and stays within 0 to 100", () => expect([after([70, 30], 0, null), after([70, 30], 0, 400), after([70, 30], 0, -3)]).toEqual([[null, null], [100, 0], [0, 100]]));
  it("always adds up to 100 once all are known", () => fc.assert(fc.property(
    fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 2, maxLength: 4 }), fc.nat(3), fc.integer({ min: 0, max: 100 }), (cs, i, c) => {
      const got = after(cs, i % cs.length, c);
      expect(got.reduce<number>((n, x) => n + x!, 0)).toBe(100);
      expect(got.every((x) => x! >= 0)).toBe(true);
    })));
});

describe("editing outcomes", () => {
  const run = (d: Decision, ...es: Edit[]) => es.reduce(applyEdit, d);
  const start = run(make([5, 5], [[4, 2], [3, 3]]), { type: "split-option", id: "o0", outcomes: [{ id: "a", name: " Goes well " }, { id: "b", name: "Goes badly" }] });
  it("splits an option without changing its score", () => {
    expect(outs(start).map((x) => [x.name, x.chance, x.scores])).toEqual([["Goes well", null, {}], ["Goes badly", null, {}]]);
    near([row(start).score, row(start).low, row(start).high], [3, 3, 3]);
    expect(run(start, { type: "split-option", id: "o0", outcomes: [{ id: "c", name: "C" }, { id: "d", name: "D" }] })).toBe(start);
    expect(run(start, { type: "split-option", id: "o1", outcomes: [{ id: "c", name: "C" }, { id: "d", name: " " }] })).toBe(start);
  });
  it("splits one score, and joins it again", () => {
    const d = run(start, { type: "outcome-score", optionId: "o0", outcomeId: "a", factorId: "f1", value: 5 });
    expect([isSplit(d.options[0]!, "f1"), isSplit(d.options[0]!, "f0")]).toEqual([true, false]);
    near(row(d).outcomes!.map((x) => x.score), [4.5, 3]);
    const joined = run(d, { type: "score", optionId: "o0", factorId: "f1", value: 2 });
    expect(isSplit(joined.options[0]!, "f1")).toBe(false);
    near([row(joined).score], [3]);
  });
  it("adds up to four, renames, and spreads the chance of a removed one", () => {
    const three = run(start, { type: "chance", optionId: "o0", outcomeId: "a", chance: 60 }, { type: "add-outcome", optionId: "o0", id: "c", name: "Falls through" }, { type: "chance", optionId: "o0", outcomeId: "c", chance: 50 }, { type: "rename-outcome", optionId: "o0", id: "c", name: "Never starts" });
    expect(outs(three).map((x) => [x.name, x.chance])).toEqual([["Goes well", 30], ["Goes badly", 20], ["Never starts", 50]]);
    expect(outs(run(three, { type: "remove-outcome", optionId: "o0", id: "c" })).map((x) => x.chance)).toEqual([60, 40]);
    expect(outs(run(three, { type: "add-outcome", optionId: "o0", id: "d", name: "D" })).at(-1)!.chance).toBe(0);
    expect(outs(run(start, { type: "add-outcome", optionId: "o0", id: "d", name: "D" })).at(-1)!.chance).toBeNull();
    const four = run(three, { type: "add-outcome", optionId: "o0", id: "d", name: "D" });
    expect(run(four, { type: "add-outcome", optionId: "o0", id: "e", name: "E" })).toBe(four);
  });
  it("keeps the scores of the last one left", () => {
    const d = run(start, { type: "outcome-score", optionId: "o0", outcomeId: "a", factorId: "f1", value: 5 }, { type: "remove-outcome", optionId: "o0", id: "b" });
    expect(outs(d)).toEqual([]);
    near([row(d).score], [4.5]);
    expect(row(d).outcomes).toBeUndefined();
  });
  it("ignores what doesn’t exist", () => {
    for (const e of [
      { type: "chance", optionId: "o1", outcomeId: "a", chance: 5 }, { type: "chance", optionId: "o0", outcomeId: "z", chance: 5 }, { type: "chance", optionId: "o0", outcomeId: "a", chance: Number.NaN },
      { type: "outcome-score", optionId: "o0", outcomeId: "z", factorId: "f0", value: 1 }, { type: "outcome-score", optionId: "o0", outcomeId: "a", factorId: "z", value: 1 },
      { type: "remove-outcome", optionId: "o0", id: "z" }, { type: "rename-outcome", optionId: "o0", id: "a", name: " " }, { type: "add-outcome", optionId: "o1", id: "q", name: "Q" }, { type: "split-option", id: "z", outcomes: [] },
    ] as Edit[]) expect(applyEdit(start, e)).toBe(start);
  });
  it("follows removed and joined factors", () => {
    const d = run(start, { type: "outcome-score", optionId: "o0", outcomeId: "a", factorId: "f1", value: 5 });
    expect(outs(run(d, { type: "remove-factor", id: "f1" }))[0]!.scores).toEqual({});
    expect(outs(run(d, { type: "merge-factors", from: "f1", into: "f0" })).map((x) => x.scores)).toEqual([{ f0: 4 }, { f0: 4 }]);
    const gap = run(d, { type: "score", optionId: "o0", factorId: "f0", value: null }, { type: "merge-factors", from: "f1", into: "f0" });
    expect(outs(gap).map((x) => x.scores)).toEqual([{ f0: 5 }, { f0: 2 }]);
  });
  it("comes along when options are joined, but not over a score the other already had", () => {
    const d = run(make([5, 5], [[null, null], [3, null]]), { type: "split-option", id: "o0", outcomes: [{ id: "a", name: "A" }, { id: "b", name: "B" }] },
      { type: "outcome-score", optionId: "o0", outcomeId: "a", factorId: "f0", value: 5 }, { type: "outcome-score", optionId: "o0", outcomeId: "a", factorId: "f1", value: 5 });
    expect(outs(run(d, { type: "merge-options", from: "o0", into: "o1" })).map((x) => x.scores)).toEqual([{ f1: 5 }, {}]);
    expect(outs(run(d, { type: "merge-options", from: "o1", into: "o0" })).map((x) => x.id)).toEqual(["a", "b"]);
  });
  it("changes the fingerprint, but only for options that are split", () => {
    const d = make([5], [[1], [2]]);
    expect(fingerprint(sampleDecision)).toBe("121oqx2-320"); // as before outcomes existed, so older chats aren't marked out of date
    expect(fingerprint({ ...d, options: d.options.map((o) => ({ ...o, outcomes: [] })) })).toBe(fingerprint(d));
    const prints = [start, run(start, { type: "chance", optionId: "o0", outcomeId: "a", chance: 5 }), run(start, { type: "outcome-score", optionId: "o0", outcomeId: "a", factorId: "f0", value: 1 })].map(fingerprint);
    expect(new Set(prints).size).toBe(3);
  });
});

describe("reading the rant again", () => {
  const base = make([5, 5], [[4, 2], [3, 3]]);
  const fresh = (d: Decision): Decision => ({
    ...d, options: d.options.map((o) => ({ ...o, id: `n${o.id}` })), factors: d.factors.map((f) => ({ ...f, id: `n${f.id}` })), scores: d.scores.map((s) => ({ ...s, optionId: `n${s.optionId}`, factorId: `n${s.factorId}` })),
  });
  const ai = fresh(base);
  ai.options[0]!.outcomes = [5, 1].map((v, i) => ({ id: `n${i}`, name: `N${i}`, chance: null, scores: { nf1: v as ScoreValue, nf0: 1 }, origin: "ai", evidence: [0] }));
  it("takes new outcomes from the AI, tied to the factors you have", () => {
    expect(outs(mergeRerun(base, ai)).map((x) => x.scores)).toEqual([{ f1: 5, f0: 1 }, { f1: 1, f0: 1 }]);
    const set = applyEdit(base, { type: "score", optionId: "o0", factorId: "f0", value: 4 });
    expect(outs(mergeRerun(set, ai)).map((x) => x.scores)).toEqual([{ f1: 5 }, { f1: 1 }]);
  });
  it("replaces the AI’s earlier outcomes, and drops them when it no longer sees any", () => {
    const before = split(base, 0, [[null, { 1: 5 }], [null, { 1: 1 }]], "ai");
    expect(outs(mergeRerun(before, ai)).map((x) => x.name)).toEqual(["N0", "N1"]);
    expect(mergeRerun(before, fresh(base)).options[0]!.outcomes).toBeUndefined();
  });
  it("keeps yours, even if the AI no longer hears the option, and remembers that you said there is only one way", () => {
    const mine = split(base, 0, [[70, { 1: 5 }], [30, { 1: 1 }]]);
    expect(outs(mergeRerun(mine, ai))).toEqual(outs(mine));
    const gone = fresh(base);
    gone.options = gone.options.slice(1);
    expect(mergeRerun(mine, gone).options.map((o) => o.name)).toContain("O0");
    const none = applyEdit(mine, { type: "remove-outcome", optionId: "o0", id: "o0x1" });
    expect(outs(mergeRerun(none, ai))).toEqual([]);
  });
});

const cell = fc.constantFrom<ScoreValue | null>(null, 1, 2, 3, 4, 5);
/** Any matrix, with none, some or all options split. */
export const anySplit = fc.record({ f: fc.integer({ min: 1, max: 4 }), o: fc.integer({ min: 2, max: 4 }) }).chain(({ f, o }) => fc.record({
  w: fc.array(fc.integer({ min: 0, max: 10 }), { minLength: f, maxLength: f }),
  rows: fc.array(fc.array(cell, { minLength: f, maxLength: f }), { minLength: o, maxLength: o }),
  musts: fc.subarray([...Array(f).keys()], { maxLength: 1 }),
  splits: fc.array(fc.option(fc.array(fc.tuple(fc.option(fc.integer({ min: 0, max: 100 })), fc.dictionary(fc.integer({ min: 0, max: f - 1 }).map(String), cell)), { minLength: 2, maxLength: 4 })), { minLength: o, maxLength: o }),
})).map(({ w, rows, musts, splits }) => splits.reduce((d, s, i) => {
  if (!s) return d;
  // As the app keeps them: known chances add up to 100, or to at most 100 while some are open.
  const said = s.reduce((n, [c]) => n + (c ?? 0), 0);
  const open = s.some(([c]) => c === null);
  const scale = said > 100 || (!open && said) ? 100 / said : 1;
  return split(d, i, s.map(([c, own]) => [c === null ? null : !open && !said ? 100 / s.length : c * scale, own as Record<number, ScoreValue | null>]));
}, make(w, rows, musts)));

/** Fills every unknown score and chance with something. */
const filled = (d: Decision, dice: number[]): Decision => {
  let i = 0;
  const next = () => dice[i++ % dice.length]!;
  const score = () => (1 + Math.floor(next() * 5)) as ScoreValue;
  return {
    ...d, scores: d.scores.map((s) => ({ ...s, value: s.value ?? score() })),
    options: d.options.map((o) => {
      if (!o.outcomes) return o;
      const said = o.outcomes.reduce((n, x) => n + (x.chance ?? 0), 0);
      const share = o.outcomes.map((x) => (x.chance === null ? Math.max(0, next() - 0.3) : 0));
      const sum = share.reduce((a, b) => a + b, 0);
      const first = o.outcomes.findIndex((x) => x.chance === null);
      return { ...o, outcomes: o.outcomes.map((x, k) => ({
        ...x, chance: x.chance ?? (sum ? (Math.max(0, 100 - said) * share[k]!) / sum : k === first ? Math.max(0, 100 - said) : 0),
        scores: Object.fromEntries(Object.entries(x.scores).map(([f, v]) => [f, v ?? score()])),
      })) };
    }),
  };
};
const rolls = fc.array(fc.double({ min: 0, max: 0.999, noNaN: true }), { minLength: 40, maxLength: 40 });

describe("rules that hold however options are split", () => {
  it("stays inside its range however the unknowns turn out", () => fc.assert(fc.property(anySplit, rolls, (d, r) => {
    const after = filled(d, r);
    for (const o of d.options) {
      const [a, b] = [row(d, o.id), row(after, o.id)];
      if (a.score === null) continue;
      for (const x of [a.score, b.score!]) { expect(x).toBeGreaterThan(a.low! - 1e-6); expect(x).toBeLessThan(a.high! + 1e-6); }
    }
  }), { numRuns: 2000 }));
  it("never loses a clear lead, however the unknowns turn out", () => fc.assert(fc.property(anySplit, rolls, (d, r) => {
    const before = rank(d);
    if (before.status === "clear") expect(rank(filled(d, r)).leader!.optionId).toBe(before.leader!.optionId);
  }), { numRuns: 4000 }));
  it("adds up: bars to scores, and the head to head to the gap", () => fc.assert(fc.property(anySplit, (d) => {
    const r = rank(d);
    for (const x of r.ranked) if (x.score !== null) expect(parts(d, x.optionId).reduce((n, p) => n + p.size, 0)).toBeCloseTo(((x.score - 1) / 4) * 100, 6);
    if (r.gap !== null) expect(drivers(d).reduce((n, x) => n + x.points, 0)).toBeCloseTo(r.gap, 6);
  }), { numRuns: 1000 }));
  it("means nothing to split an option into identical outcomes", () => fc.assert(fc.property(anySplit, fc.integer({ min: 0, max: 100 }), (d, c) => {
    const plain = { ...d, options: d.options.map(({ outcomes: _, ...o }) => o) };
    const same = split(plain, 0, [[c, {}], [100 - c, {}]]);
    const [a, b] = [rank(plain), rank(same)];
    const near3 = (x: number | null, y: number | null) => (x === null ? expect(y).toBeNull() : expect(y).toBeCloseTo(x, 9));
    for (const x of a.ranked) { const y = b.ranked.find((z) => z.optionId === x.optionId)!; near3(x.score, y.score); near3(x.low, y.low); near3(x.high, y.high); expect(y.failed).toEqual(x.failed); expect(y.unconfirmed).toEqual(x.unconfirmed); }
  }), { numRuns: 1000 }));
  it("finds tipping points that really flip the lead", () => fc.assert(fc.property(anySplit, (d) => {
    for (const t of tippingPoints(d)) expect(rank(applyEdit(d, { type: "weight", factorId: t.factorId, weight: t.at })).leader!.optionId).toBe(t.newLeaderId);
  }), { numRuns: 500 }));
});

describe("how likely it has to be", () => {
  // O0 is worth 5 or 1. O1 is a steady 3.4: (6 × 3 + 4 × 4) / 10.
  const steady = (chances: [number | null, number | null], flip = false) => split(make([6, 4], [[null, null], [3, 4]]), 0, flip ? [[chances[0], { 0: 1, 1: 1 }], [chances[1], { 0: 5, 1: 5 }]] : [[chances[0], { 0: 5, 1: 5 }], [chances[1], { 0: 1, 1: 1 }]]);
  it("finds the chance at which it wins, by hand", () => {
    // 1 + 4p > 3.4 once p > 0.6, and exactly 60% is a tie.
    expect(chanceTippingPoints(steady([30, 70])).map(chanceText)).toEqual(["O0 wins if “X0” is at least 65% likely"]);
    expect(chanceTippingPoints(steady([30, 70]))[0]!.now).toBe(30);
    expect(chanceTippingPoints(steady([null, null]))[0]!.now).toBeNull();
  });
  it("talks about the better outcome, whichever comes first", () => expect(chanceTippingPoints(steady([70, 30], true)).map(chanceText)).toEqual(["O0 wins if “X1” is at least 65% likely"]));
  it("says nothing when no chance changes the winner", () => {
    expect(chanceTippingPoints(split(make([5], [[5], [1]]), 0, [[50, { 0: 5 }], [50, { 0: 4 }]]))).toEqual([]);
    expect(chanceTippingPoints(split(make([5], [[1], [5]]), 0, [[50, { 0: 1 }], [50, { 0: 2 }]]))).toEqual([]);
    expect(chanceTippingPoints(make([5], [[5], [1]]))).toEqual([]);
  });
  it("covers each of three outcomes, once their chances are known", () => {
    const d = (c: number | null) => split(make([5], [[null], [3]]), 0, [[40, { 0: 5 }], [c, { 0: 1 }], [c, { 0: 1 }]]);
    expect(chanceTippingPoints(d(null))).toEqual([]);
    expect(chanceTippingPoints(d(30)).map(chanceText)).toEqual(["O0 wins if “X0” is at least 55% likely", "O0 wins if “X1” is at most 10% likely", "O0 wins if “X2” is at most 10% likely"]);
  });
  it("is right on both sides, for any matrix", () => fc.assert(fc.property(anySplit, (d) => {
    for (const p of chanceTippingPoints(d)) for (let c = 5; c <= 95; c += 5) {
      const r = rank(applyEdit(d, { type: "chance", optionId: p.optionId, outcomeId: p.outcomeId, chance: c }));
      const wins = r.leader?.optionId === p.optionId && r.status !== "tie";
      const inside = p.side === "least" ? c >= p.at : c <= p.at;
      if (inside) expect(wins).toBe(true);
      else if (Math.abs(c - p.at) === 5 || d.options.find((o) => o.id === p.optionId)!.outcomes!.length === 2) expect(wins).toBe(false);
    }
  }), { numRuns: 1000 }), 60_000);
});

describe("insights with outcomes", () => {
  it("asks about a gap in one outcome, without calling the whole option ruled out", () => {
    const d = split(make([5, 5], [[5, 4], [3, 4]], [0]), 0, [[50, { 0: null }], [50, {}]]);
    const [q, ...rest] = openQuestions(applyEdit(d, { type: "score", optionId: "o1", factorId: "f1", value: 5 }));
    expect(rest).toEqual([]);
    expect(q).toMatchObject({ option: "O0", outcome: { id: "o0x0", name: "X0" }, factor: "F0", mustHave: false });
    expect(questionText(q!)).not.toContain("ruled out");
    const only = split(make([5, 5], [[5, 4], [3, 1]], [0]), 0, [[50, { 0: null }], [50, { 0: 1 }]]);
    expect(openQuestions(only)[0]).toMatchObject({ mustHave: true });
  });
  it("doesn’t ask about an outcome that can’t happen", () => expect(openQuestions(split(make([5], [[4], [3]]), 0, [[100, {}], [0, { 0: null }]]))).toEqual([]));
  it("never asks a question whose answer doesn’t change the winner", () => fc.assert(fc.property(anySplit, (d) => {
    for (const q of openQuestions(d)) for (const { value, winner } of q.flips) {
      const r = rank(applyEdit(d, q.outcome ? { type: "outcome-score", optionId: q.optionId, outcomeId: q.outcome.id, factorId: q.factorId, value } : { type: "score", optionId: q.optionId, factorId: q.factorId, value }));
      expect(r.leader?.name ?? null).toBe(winner);
      expect(winner).not.toBe(rank(d).status === "tie" ? null : (rank(d).leader?.name ?? null));
    }
  }), { numRuns: 300 }));
  it("agrees with the ranking when nothing is nudged or unknown", () => fc.assert(fc.property(anySplit, rolls, (d, dice) => {
    const full = filled(d, dice);
    const r = rank(full);
    if (d.factors.some((f) => f.weight) && r.leader && r.status !== "tie" && (r.gap ?? 1) > 1e-6) expect(howSolid(full, false)[0]).toMatchObject({ optionId: r.leader.optionId, share: 1 });
  }), { numRuns: 60 }));
  it("feels an uncertain chance", () => {
    const d = (c: number | null) => split(make([5], [[null], [3]]), 0, [[c, { 0: 5 }], [c === null ? null : 100 - c, { 0: 1 }]]);
    const share = (c: number | null, nudge = true) => howSolid(d(c), nudge).find((x) => x.name === "O0")!.share;
    expect(share(null, false)).toBeGreaterThan(0.4);
    expect(share(null, false)).toBeLessThan(0.6);
    expect(share(55, false)).toBe(1);
    // A must-have score isn't nudged, so only the moving chance can cost it the win.
    const must = { ...d(55), factors: d(55).factors.map((f) => ({ ...f, dealbreaker: true })) };
    const o0 = howSolid(must).find((x) => x.name === "O0")!.share;
    expect(o0).toBeGreaterThan(0.6);
    expect(o0).toBeLessThan(0.95);
  });
  it("draws chances nobody gave, and one value for a score the outcomes share", () => {
    const share = (d: Decision) => howSolid(d, false).find((x) => x.name === "O0")!.share;
    // 5 or 1 against a steady 4 needs a chance above 75%. Two random parts give that 1 time in 6.
    expect(share(split(make([5], [[null], [4]]), 0, [[null, { 0: 5 }], [null, { 0: 1 }]]))).toBeCloseTo(1 / 6, 1);
    // One draw from 1 to 5 beats 4 in 1 of 5 cases and ties in another. Two separate draws would give 0.18.
    const s = share(split(make([5], [[null], [4]]), 0, [[50, {}], [50, {}]]));
    expect(s).toBeGreaterThan(0.25);
    expect(s).toBeLessThan(0.35);
  });
  it("nudges a shared score the same way in every outcome", () => {
    const plain = make([5, 5], [[4, 3], [3, 4]]);
    const share = (d: Decision) => howSolid(d).find((x) => x.name === "O0")!.share;
    expect(share(split(plain, 0, [[50, {}], [50, {}]]))).toBeCloseTo(share(plain), 1);
  });
  it("sees that a factor differs once an outcome does", () => {
    const d = make([5, 5], [[4, 3], [4, 3]]);
    expect(sameForAll(d)).toEqual(["F0", "F1"]);
    expect(sameForAll(split(d, 0, [[50, { 0: 5 }], [50, {}]]))).toEqual(["F1"]);
    expect(sameForAll(split(d, 0, [[0, { 0: 5 }], [100, {}]]))).toEqual(["F0", "F1"]);
  });
  it("uses outcomes as the ends of an either/or question", () => {
    const [s] = swings(split(make([5], [[3], [3]]), 0, [[50, { 0: 5 }], [50, { 0: 1 }]]));
    expect([s!.best, s!.worst]).toEqual([{ value: 5, option: "O0, X0" }, { value: 1, option: "O0, X1" }]);
  });
});
