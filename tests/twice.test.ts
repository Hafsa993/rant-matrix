import { describe, expect, it } from "vitest";
import { EditSchema } from "../shared/api.ts";
import { applyEdit, type Edit } from "../shared/edits.ts";
import { aiSide, verdict } from "../shared/explain.ts";
import { countedTwice } from "../shared/insight.ts";
import { mergeRerun } from "../shared/merge.ts";
import { rank } from "../shared/scoring.ts";
import type { Decision, ScoreValue } from "../shared/types.ts";
import { make, split } from "./helpers.ts";

/** Scores with the sentences behind them, one list of sentences per score. */
const cited = (weights: number[], rows: [ScoreValue | null, number[]][][]): Decision => {
  const d = make(weights, rows.map((r) => r.map(([v]) => v)));
  return { ...d, scores: d.scores.map((s, i) => ({ ...s, evidence: rows.flat()[i]![1] })) };
};
/** O0 is cheap, said once and counted as two factors. O1 is better at a third thing. */
const cheap = (more: Partial<Record<"a" | "b", [ScoreValue | null, number[]]>> = {}, weights = [6, 7, 8]) =>
  cited(weights, [[[5, [0]], more.a ?? [5, [0]], [1, [2]]], [[2, [1]], more.b ?? [2, [1]], [5, [2]]]]);
const pairs = (d: Decision) => countedTwice(d).map((t) => [t.from.id, t.into.id]);

describe("the same thing counted twice", () => {
  it("asks when two factors rest on the same words and joining them changes the result", () => {
    const d = cheap();
    const [t, ...rest] = countedTwice(d);
    expect(rest).toEqual([]);
    // The heavier one stays.
    expect(t).toMatchObject({ from: { id: "f0", name: "F0" }, into: { id: "f1", name: "F1" } });
    const joined = applyEdit(d, { type: "merge-factors", from: "f0", into: "f1" });
    expect(t!.headline).toBe(verdict(rank(joined)).headline);
    expect(t!.headline).not.toBe(verdict(rank(d)).headline);
    expect(countedTwice(joined)).toEqual([]);
  });
  it("counts one factor’s words being among the other’s, in either direction", () => {
    expect(pairs(cheap({ a: [4, [0, 2]] }))).toEqual([["f0", "f1"]]);
    const wide = cheap();
    wide.scores[0]!.evidence = [0, 2];
    expect(pairs(wide)).toEqual([["f0", "f1"]]);
  });
  it("says nothing when the words, the direction or the result differ", () => {
    expect(pairs(cheap({ a: [5, [2]] }))).toEqual([]); // other words for one option
    for (let w = 1; w <= 10; w++) for (let v = 1; v <= 10; v++) expect(pairs(cheap({ b: [4, [1]] }, [w, v, 8]))).toEqual([]); // good for one factor, bad for the other
    expect(pairs(cheap({ a: [5, []], b: [2, []] }))).toEqual([]); // no words at all
    expect(pairs(cheap({}, [6, 7, 1]))).toEqual([]); // the same option wins either way
  });
  it("leaves out unknowns and scores that depend on how an option goes", () => {
    expect(pairs(cheap({ a: [null, [0]], b: [null, [1]] }))).toEqual([]);
    expect(pairs(split(cheap(), 0, [[null, { 0: 5 }], [null, { 0: 4 }]]))).toEqual([]);
  });
  it("puts the heaviest pair first", () => {
    const same = (v: ScoreValue, n: number): [ScoreValue, number[]] => [v, [n]];
    const d = cited([4, 4, 6, 6, 10, 7], [[same(5, 0), same(5, 0), same(5, 1), same(5, 1), same(1, 2), same(1, 3)], [same(1, 0), same(1, 0), same(1, 1), same(1, 1), same(5, 2), same(5, 3)]]);
    expect(pairs(d)).toEqual([["f3", "f2"], ["f1", "f0"]]);
  });
  it("doesn’t ask again once you say they are different, even after the rant is read again", () => {
    const e: Edit = { type: "keep-apart", a: "f1", b: "f0" };
    expect(EditSchema.parse(e)).toEqual(e);
    const d = applyEdit(cheap(), e);
    expect(countedTwice(d)).toEqual([]);
    expect(applyEdit(d, { type: "keep-apart", a: "f0", b: "f1" })).toBe(d);
    for (const bad of [{ a: "f0", b: "f0" }, { a: "f0", b: "no" }, { a: "no", b: "f0" }]) for (const x of [d, cheap()]) expect(applyEdit(x, { type: "keep-apart", ...bad })).toBe(x);
    const fresh = JSON.parse(JSON.stringify(cheap()).replace(/"([of])(\d)"/g, '"n$1$2"')) as Decision;
    expect(countedTwice(mergeRerun(cheap(), fresh))).toHaveLength(1);
    expect(countedTwice(mergeRerun(d, fresh))).toEqual([]);
  });
});

describe("the AI’s reason for a weight", () => {
  const reasons = (d: Decision) => ({ ...d, factors: d.factors.map((f) => ({ ...f, reason: `Reason ${f.name}` })) });
  it("is given until you set the weight yourself", () => {
    const d = reasons(make([4, 7], [[1, 2]]));
    expect(aiSide(d, "f0")).toEqual({ reason: "Reason F0" });
    expect(aiSide(applyEdit(d, { type: "weight", factorId: "f0", weight: 4 }), "f0")).toBeNull();
    expect(aiSide(make([4], [[1]]), "f0")).toBeNull();
    expect(aiSide(d, "no")).toBeNull();
    const yours = { ...d, scores: d.scores.map((s) => ({ ...s, origin: "user" as const, notes: "Old." })) };
    expect(aiSide(yours, "f0", "o0")).toBeNull();
  });
  it("stays with the weight that is kept when factors become one", () => {
    const d = reasons(make([4, 7], [[1, 2]]));
    for (const [from, into] of [["f0", "f1"], ["f1", "f0"]] as const)
      expect(aiSide(applyEdit(d, { type: "merge-factors", from, into }), into)).toEqual({ reason: "Reason F1" });
    const joined = applyEdit(d, { type: "merge-factors", from: "f1", into: "f0" });
    const fresh = JSON.parse(JSON.stringify(reasons(make([2, 9], [[1, 2]]))).replace(/"([of])(\d)"/g, '"n$1$2"')) as Decision;
    expect(aiSide(mergeRerun(joined, fresh), "f0")).toEqual({ reason: "Reason F1" });
  });
});
