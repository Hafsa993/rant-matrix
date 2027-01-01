import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyEdit, clampWeight, type Edit } from "../shared/edits.ts";
import type { Decision } from "../shared/types.ts";
import { make } from "./helpers.ts";

const base = () => make([4, 7], [[5, null], [null, 2]]);
const val = (d: Decision, o: string, f: string) => d.scores.find((s) => s.optionId === o && s.factorId === f)?.value;

describe("edits", () => {
  it("sets a weight and marks it as yours", () => {
    const f = applyEdit(base(), { type: "weight", factorId: "f0", weight: 9 }).factors[0]!;
    expect(f).toMatchObject({ weight: 9, weightOrigin: "user", origin: "ai" });
  });
  it.each([[-3, 0], [11, 10], [4.6, 5], [NaN, 0], [Infinity, 0]])("clamps weight %s to %s", (a, b) => expect(clampWeight(a)).toBe(b));
  it("sets, clears and creates scores", () => {
    let d = applyEdit(base(), { type: "score", optionId: "o0", factorId: "f0", value: null });
    expect(val(d, "o0", "f0")).toBeNull();
    d = applyEdit({ ...d, scores: [] }, { type: "score", optionId: "o1", factorId: "f1", value: 4 });
    expect(d.scores).toEqual([{ optionId: "o1", factorId: "f1", value: 4, origin: "user", evidence: [] }]);
  });
  it("keeps the evidence when a score is changed", () => {
    const d = base();
    d.scores[0]!.evidence = [2];
    expect(applyEdit(d, { type: "score", optionId: "o0", factorId: "f0", value: 1 }).scores[0]!.evidence).toEqual([2]);
  });
  it("trims names and ignores blank ones", () => {
    expect(applyEdit(base(), { type: "rename-option", id: "o0", name: "  New " }).options[0]).toMatchObject({ name: "New", origin: "user" });
    const d = base();
    for (const e of [
      { type: "rename-option", id: "o0", name: " " }, { type: "rename-factor", id: "f0", name: "" },
      { type: "add-option", id: "x", name: " " }, { type: "add-factor", id: "x", name: "" }, { type: "title", title: " " },
    ] as Edit[]) expect(applyEdit(d, e)).toBe(d);
  });
  it("adds and renames", () => {
    let d = applyEdit(base(), { type: "add-option", id: "x", name: "X" });
    d = applyEdit(d, { type: "add-factor", id: "y", name: "Y" });
    d = applyEdit(d, { type: "rename-factor", id: "y", name: "Z" });
    d = applyEdit(d, { type: "title", title: "T2" });
    expect([d.options.length, d.factors[2]!.name, d.factors[2]!.weight, d.title]).toEqual([3, "Z", 5, "T2"]);
  });
  it("removes an item with its scores", () => {
    expect(applyEdit(base(), { type: "remove-option", id: "o0" }).scores.every((s) => s.optionId === "o1")).toBe(true);
    expect(applyEdit(base(), { type: "remove-factor", id: "f0" }).scores.every((s) => s.factorId === "f1")).toBe(true);
  });
  it("merges options, filling only the gaps", () => {
    const d = applyEdit(base(), { type: "merge-options", from: "o1", into: "o0" });
    expect(d.options.map((o) => o.id)).toEqual(["o0"]);
    expect([val(d, "o0", "f0"), val(d, "o0", "f1")]).toEqual([5, 2]);
    expect(d.options[0]!.evidence).toEqual([0, 1]);
  });
  it("merges factors, keeping the higher weight and the must-have", () => {
    const d = applyEdit(make([4, 7], [[5, 1], [null, 2]], [1]), { type: "merge-factors", from: "f1", into: "f0" });
    expect(d.factors).toHaveLength(1);
    expect(d.factors[0]).toMatchObject({ id: "f0", weight: 7, dealbreaker: true });
    expect([val(d, "o0", "f0"), val(d, "o1", "f0")]).toEqual([5, 2]);
  });
  it("remembers after a merge that one of the two was yours", () => {
    for (const mine of ["f0", "f1"]) {
      const set = ([{ type: "weight", factorId: mine, weight: 9 }, { type: "dealbreaker", factorId: mine, on: true }] as Edit[]).reduce(applyEdit, base());
      expect(applyEdit(set, { type: "merge-factors", from: "f1", into: "f0" }).factors[0]).toMatchObject({ weight: 9, weightOrigin: "user", dealbreaker: true, dealbreakerOrigin: "user", origin: "ai" });
    }
    const added = ([{ type: "add-option", id: "x", name: "X" }, { type: "add-factor", id: "y", name: "Y" }] as Edit[]).reduce(applyEdit, base());
    expect(applyEdit(added, { type: "merge-options", from: "x", into: "o0" }).options[0]!.origin).toBe("user");
    expect(applyEdit(added, { type: "merge-factors", from: "y", into: "f0" }).factors[0]!.origin).toBe("user");
    expect(applyEdit(base(), { type: "merge-factors", from: "f1", into: "f0" }).factors[0]).toMatchObject({ weightOrigin: "ai", dealbreakerOrigin: "ai", origin: "ai" });
    expect(applyEdit(base(), { type: "merge-options", from: "o1", into: "o0" }).options[0]!.origin).toBe("ai");
  });
  it("ignores unknown ids and self-merges", () => {
    const d = base();
    for (const e of [
      { type: "weight", factorId: "no", weight: 1 }, { type: "dealbreaker", factorId: "no", on: true },
      { type: "score", optionId: "no", factorId: "f0", value: 1 }, { type: "remove-option", id: "no" }, { type: "remove-factor", id: "no" },
      { type: "merge-options", from: "o0", into: "o0" }, { type: "merge-factors", from: "f0", into: "no" },
      { type: "add-option", id: "o0", name: "dup" }, { type: "add-factor", id: "f0", name: "dup" },
    ] as Edit[]) expect(applyEdit(d, e)).toBe(d);
  });
  it("stays consistent through any sequence of edits, without changing its input", () => {
    const oid = fc.constantFrom("o0", "o1", "o2", "x"); const fid = fc.constantFrom("f0", "f1", "f2", "y");
    const edit = fc.oneof(
      fc.record({ type: fc.constant("remove-option"), id: oid }), fc.record({ type: fc.constant("remove-factor"), id: fid }),
      fc.record({ type: fc.constant("merge-options"), from: oid, into: oid }), fc.record({ type: fc.constant("merge-factors"), from: fid, into: fid }),
      fc.record({ type: fc.constant("add-option"), id: oid, name: fc.constant("n") }), fc.record({ type: fc.constant("add-factor"), id: fid, name: fc.constant("n") }),
      fc.record({ type: fc.constant("score"), optionId: oid, factorId: fid, value: fc.constantFrom(null, 1, 5) }),
      fc.record({ type: fc.constant("weight"), factorId: fid, weight: fc.integer({ min: -5, max: 15 }) }),
    ) as fc.Arbitrary<Edit>;
    fc.assert(fc.property(fc.array(edit, { maxLength: 25 }), (edits) => {
      let d = make([4, 7, 1], [[5, null, 1], [null, 2, 3], [1, 1, 1]]);
      for (const e of edits) {
        const before = JSON.stringify(d);
        const next = applyEdit(d, e);
        expect(JSON.stringify(d)).toBe(before);
        d = next;
        const o = new Set(d.options.map((x) => x.id)); const f = new Set(d.factors.map((x) => x.id));
        const cells = d.scores.map((s) => `${s.optionId}|${s.factorId}`);
        expect(new Set(cells).size).toBe(cells.length);
        expect(d.scores.every((s) => o.has(s.optionId) && f.has(s.factorId))).toBe(true);
        expect(d.factors.every((x) => x.weight >= 0 && x.weight <= 10)).toBe(true);
      }
    }), { numRuns: 1000 });
  });
});
