import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyEdit, type Edit } from "../shared/edits.ts";
import { mergeRerun } from "../shared/merge.ts";
import type { Decision, ScoreValue } from "../shared/types.ts";
import { make, split } from "./helpers.ts";

/** A second AI result: same names, new ids. */
const again = (weights: number[], rows: (ScoreValue | null)[][], musts: number[] = []) =>
  JSON.parse(JSON.stringify(make(weights, rows, musts)).replace(/"([of])(\d)"/g, '"n$1$2"')) as Decision;
const old = () => make([4, 7], [[5, null], [1, 2]]);
const cell = (d: Decision, o: string, f: string) => {
  const oi = d.options.find((x) => x.name === o)!.id; const fi = d.factors.find((x) => x.name === f)!.id;
  return d.scores.find((s) => s.optionId === oi && s.factorId === fi);
};

describe("running the AI again", () => {
  it("takes the new result where you changed nothing, keeping ids", () => {
    const m = mergeRerun(old(), again([9, 1], [[2, 2], [3, 3]], [1]));
    expect(m.options.map((o) => o.id)).toEqual(["o0", "o1"]);
    expect(m.factors.map((f) => [f.id, f.weight, f.dealbreaker])).toEqual([["f0", 9, false], ["f1", 1, true]]);
    expect(m.scores.map((s) => s.value)).toEqual([2, 2, 3, 3]);
    expect(m.reviewed).toBe(false);
  });
  it("keeps your weights, must-haves and scores, even a deliberate unknown", () => {
    let d = applyEdit(old(), { type: "weight", factorId: "f0", weight: 2 });
    d = applyEdit(d, { type: "dealbreaker", factorId: "f1", on: false });
    d = applyEdit(d, { type: "score", optionId: "o0", factorId: "f0", value: null });
    const m = mergeRerun(d, again([9, 9], [[1, 1], [1, 1]], [1]));
    expect(m.factors.map((f) => [f.weight, f.dealbreaker])).toEqual([[2, false], [9, false]]);
    expect(cell(m, "O0", "F0")).toMatchObject({ value: null, origin: "user" });
    expect(cell(m, "O1", "F0")!.value).toBe(1);
  });
  it("recognises renamed and merged items instead of duplicating them", () => {
    let d = applyEdit(old(), { type: "rename-option", id: "o0", name: "Mine" });
    d = applyEdit(d, { type: "merge-factors", from: "f1", into: "f0" });
    const m = mergeRerun(d, again([1, 1], [[4, 5], [2, 3]]));
    expect(m.options.map((o) => o.name)).toEqual(["Mine", "O1"]);
    expect(m.factors.map((f) => f.name)).toEqual(["F0"]);
    expect(cell(m, "Mine", "F0")!.value).toBe(4);
  });
  it("does not bring back what you removed, or drop what you added", () => {
    let d = applyEdit(old(), { type: "remove-option", id: "o1" });
    d = applyEdit(d, { type: "add-option", id: "x", name: "Third" });
    d = applyEdit(d, { type: "score", optionId: "x", factorId: "f0", value: 4 });
    const m = mergeRerun(d, again([1, 1], [[1, 1], [1, 1]]));
    expect(m.options.map((o) => o.name)).toEqual(["O0", "Third"]);
    expect(cell(m, "Third", "F0")!.value).toBe(4);
  });
  it("drops AI items the new result no longer has, unless you touched them", () => {
    const fresh = again([5], [[1]]);
    expect(mergeRerun(old(), fresh).options).toHaveLength(1);
    const touched = applyEdit(old(), { type: "score", optionId: "o1", factorId: "f1", value: 5 });
    const m = mergeRerun(touched, fresh);
    expect([m.options.length, m.factors.length, cell(m, "O1", "F1")!.value]).toEqual([2, 2, 5]);
  });
  it("keeps a score you set in one of the outcomes, even an unknown, when the AI no longer finds its factor", () => {
    for (const value of [1, null] as const) {
      const d = applyEdit(split(old(), 0, [[null, { 0: 5 }], [null, { 0: 1 }]], "ai"), { type: "outcome-score", optionId: "o0", outcomeId: "o0x0", factorId: "f1", value });
      const m = mergeRerun(d, again([6], [[2], [2]]));
      expect(m.factors.map((f) => f.name)).toEqual(["F0", "F1"]);
      expect(m.options[0]!.outcomes!.map((x) => x.scores)).toEqual([{ f0: 5, f1: value }, { f0: 1 }]);
    }
  });
  it("keeps what you set or added after joining it into something from the AI", () => {
    let d = applyEdit(old(), { type: "weight", factorId: "f1", weight: 9 });
    d = applyEdit(d, { type: "dealbreaker", factorId: "f1", on: true });
    d = applyEdit(d, { type: "merge-factors", from: "f1", into: "f0" });
    expect(mergeRerun(d, again([3], [[1], [1]])).factors).toMatchObject([{ name: "F0", weight: 9, dealbreaker: true }]);
    d = applyEdit(applyEdit(old(), { type: "add-option", id: "x", name: "Mine" }), { type: "merge-options", from: "x", into: "o1" });
    d = applyEdit(applyEdit(d, { type: "add-factor", id: "y", name: "Own" }), { type: "merge-factors", from: "y", into: "f1" });
    const m = mergeRerun(d, again([5], [[1]]));
    expect([m.options.map((o) => o.name), m.factors.map((f) => f.name)]).toEqual([["O0", "O1"], ["F0", "F1"]]);
  });
  it("combines everything the AI finds again for items you joined", () => {
    const joined = applyEdit(applyEdit(old(), { type: "merge-factors", from: "f1", into: "f0" }), { type: "merge-options", from: "o1", into: "o0" });
    const fresh = again([5, 10, 5], [[4, null, null], [2, 3, null]], [1]);
    fresh.factors[0]!.evidence = [2]; fresh.factors[1]!.evidence = [0, 2];
    fresh.options[1]!.outcomes = [5, 1].map((v, i) => ({ id: `w${i}`, name: `W${i}`, chance: null, origin: "ai", evidence: [1], scores: { nf0: v as ScoreValue, nf2: v as ScoreValue } }));
    const m = mergeRerun(joined, fresh);
    expect(m.factors[0]).toMatchObject({ id: "f0", weight: 10, dealbreaker: true, evidence: [0, 2] });
    expect(m.options).toHaveLength(1);
    expect(m.options[0]!.evidence).toEqual([0, 1]);
    // As when joining, a known score of the first one wins over the other's outcomes.
    expect(cell(m, "O0", "F0")!.value).toBe(4);
    expect(m.options[0]!.outcomes!.map((x) => [x.name, x.scores])).toEqual([["W0", { nf2: 5 }], ["W1", { nf2: 1 }]]);
  });
  it("uses the first known score in an outcome when two factors became one", () => {
    const joined = applyEdit(old(), { type: "merge-factors", from: "f1", into: "f0" });
    const fresh = again([5, 5], [[null, null], [2, 3]]);
    fresh.options[0]!.outcomes = ([{ nf0: 5, nf1: null }, { nf0: null, nf1: 2 }, { nf0: 4, nf1: 1 }] as Record<string, ScoreValue | null>[]).map((scores, i) => ({ id: `w${i}`, name: `W${i}`, chance: null, origin: "ai", evidence: [], scores }));
    expect(mergeRerun(joined, fresh).options[0]!.outcomes!.map((x) => x.scores)).toEqual([{ f0: 5 }, { f0: 2 }, { f0: 4 }]);
  });
  it("takes the new title unless you wrote it, or it isn’t known who did", () => {
    const title = (d: Decision) => mergeRerun(d, { ...again([1], [[1]]), title: "New", titleOrigin: "ai" }).title;
    const ai: Decision = { ...old(), titleOrigin: "ai" };
    expect([title(ai), title(applyEdit(ai, { type: "title", title: "Mine" })), title(old())]).toEqual(["New", "Mine", "t"]);
  });
  it("fills in the scores of something you removed and added back", () => {
    let d = applyEdit(applyEdit(old(), { type: "remove-factor", id: "f0" }), { type: "add-factor", id: "y", name: "F0" });
    d = applyEdit(applyEdit(d, { type: "remove-option", id: "o1" }), { type: "add-option", id: "x", name: "o1" });
    const m = mergeRerun(d, again([1, 1], [[4, 5], [2, 3]]));
    expect([m.options.map((o) => o.id), m.factors.map((f) => f.id)]).toEqual([["o0", "x"], ["f1", "y"]]);
    expect([cell(m, "O0", "F0")!.value, cell(m, "o1", "F0")!.value, cell(m, "o1", "F1")!.value]).toEqual([4, 2, 3]);
  });
  it("points old evidence at the right sentence after the rant changes", () => {
    const d = old();
    d.scores[0]!.evidence = [1];
    const mine = applyEdit(d, { type: "score", optionId: "o0", factorId: "f0", value: 3 });
    const m = mergeRerun(mine, { ...again([1, 1], [[1, 1], [1, 1]]), sentences: ["new", "one", "two"] });
    expect(m.sentences[cell(m, "O0", "F0")!.evidence[0]!]).toBe("two");
  });
  it("never loses one of your edits or breaks the matrix", () => {
    const o = fc.constantFrom("o0", "o1"); const f = fc.constantFrom("f0", "f1");
    const edit = fc.oneof(
      fc.record({ type: fc.constant("weight"), factorId: f, weight: fc.integer({ min: 0, max: 10 }) }),
      fc.record({ type: fc.constant("score"), optionId: o, factorId: f, value: fc.constantFrom(null, 1, 5) }),
      fc.record({ type: fc.constant("rename-option"), id: o, name: fc.constantFrom("A", "B") }),
      fc.record({ type: fc.constant("remove-factor"), id: f }),
      fc.record({ type: fc.constant("merge-options"), from: o, into: o }),
      fc.record({ type: fc.constant("merge-factors"), from: f, into: f }),
      fc.record({ type: fc.constant("dealbreaker"), factorId: f, on: fc.boolean() }),
      fc.record({ type: fc.constant("split-option"), id: o, outcomes: fc.constant([{ id: "a", name: "A" }, { id: "b", name: "B" }]) }),
      fc.record({ type: fc.constant("outcome-score"), optionId: o, outcomeId: fc.constantFrom("a", "b"), factorId: f, value: fc.constantFrom(null, 1, 5) }),
    ) as fc.Arbitrary<Edit>;
    fc.assert(fc.property(fc.array(edit, { maxLength: 8 }), fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 3 }), (edits, no, nf) => {
      const mine = edits.reduce(applyEdit, old());
      const m = mergeRerun(mine, again(Array(nf).fill(6), Array.from({ length: no }, () => Array(nf).fill(2))));
      for (const s of mine.scores.filter((x) => x.origin === "user"))
        expect(m.scores.find((x) => x.optionId === s.optionId && x.factorId === s.factorId)).toMatchObject({ value: s.value, origin: "user" });
      for (const x of mine.factors.filter((y) => y.weightOrigin === "user")) expect(m.factors.find((y) => y.id === x.id)!.weight).toBe(x.weight);
      for (const x of mine.factors.filter((y) => y.dealbreakerOrigin === "user")) expect(m.factors.find((y) => y.id === x.id)!.dealbreaker).toBe(x.dealbreaker);
      for (const x of mine.options.filter((y) => y.outcomes)) expect(m.options.find((y) => y.id === x.id)!.outcomes!.map((y) => y.scores)).toEqual(x.outcomes!.map((y) => y.scores));
      for (const x of mine.options.filter((y) => y.origin === "user")) expect(m.options.some((y) => y.id === x.id && y.name === x.name)).toBe(true);
      for (const n of mine.removed) expect(m.factors.some((y) => y.name === n)).toBe(false);
      const cells = m.scores.map((s) => `${s.optionId}|${s.factorId}`);
      expect(new Set(cells).size).toBe(cells.length);
      expect(m.scores.every((s) => m.options.some((y) => y.id === s.optionId) && m.factors.some((y) => y.id === s.factorId))).toBe(true);
    }), { numRuns: 1000 });
  });
});
