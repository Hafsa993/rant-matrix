import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { applyEdit } from "../shared/edits.ts";
import { tippingText, verdict } from "../shared/explain.ts";
import { sampleDecision } from "../shared/sample.ts";
import { drivers, parts, rank, tippingPoints } from "../shared/scoring.ts";
import type { Decision, ScoreValue } from "../shared/types.ts";
import { make } from "./helpers.ts";

const by = (d: Decision, id: string) => rank(d).ranked.find((r) => r.optionId === id)!;

describe("weighted score", () => {
  it("matches a hand calculation", () => {
    // (8*5 + 2*1) / 10 = 4.2 and (8*2 + 2*5) / 10 = 2.6
    const d = make([8, 2], [[5, 1], [2, 5]]);
    expect(by(d, "o0").score).toBeCloseTo(4.2);
    expect(by(d, "o1").score).toBeCloseTo(2.6);
    expect(rank(d).gap).toBeCloseTo(1.6);
  });
  it("counts unknowns as 3 and shows the possible range", () => {
    const r = by(make([5, 5], [[5, null], [1, 1]]), "o0");
    expect([r.score, r.low, r.high]).toEqual([4, 3, 5]);
  });
  it("treats a missing score row the same as unknown", () => {
    const d = make([5, 5], [[5, null], [1, 1]]);
    expect(rank({ ...d, scores: d.scores.filter((s) => s.value !== null) })).toEqual(rank(d));
  });
  it("ignores factors with weight 0", () => {
    const r = by(make([5, 0], [[4, null], [1, 1]]), "o0");
    expect([r.score, r.low, r.high]).toEqual([4, 4, 4]);
  });
});

describe("what a bar is made of", () => {
  it("adds up to the score for every option", () => {
    const cell = fc.constantFrom<ScoreValue | null>(null, 1, 2, 3, 4, 5);
    fc.assert(fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 10 }), cell, cell), { minLength: 1, maxLength: 6 }), (rows) => {
      const d = make(rows.map((r) => r[0]), [rows.map((r) => r[1]), rows.map((r) => r[2])]);
      for (const r of rank(d).ranked) {
        const sum = parts(d, r.optionId).reduce((n, p) => n + p.size, 0);
        expect(sum).toBeCloseTo(r.score === null ? 0 : ((r.score - 1) / 4) * 100);
      }
    }));
  });
  it("marks unknowns and leaves out what adds nothing", () => {
    const d = make([5, 5, 0], [[1, null, 5], [3, 3, 3]]);
    expect(parts(d, "o0")).toEqual([{ factorId: "f1", name: expect.any(String), known: false, size: 25 }]);
  });
});

describe("status", () => {
  it.each<[string, Decision]>([
    ["needs-options", make([5], [])],
    ["needs-options", make([5], [[3]])],
    ["needs-factors", make([], [[], []])],
    ["no-weights", make([0, 0], [[5, 5], [1, 1]])],
    ["all-ruled-out", make([5], [[1], [2]], [0])],
    ["one-left", make([5], [[1], [3]], [0])],
    ["tie", make([5, 5], [[5, 1], [1, 5]])],
    ["too-close", make([9, 10], [[5, 1], [1, 5]])],
    ["unsettled", make([5, 5], [[5, null], [3, 3]])],
    ["clear", make([5], [[5], [1]])],
  ])("%s", (status, d) => expect(rank(d).status).toBe(status));

  it("calls a gap of exactly 0.25 clear, and just under it too close", () => {
    // gap = 1 * w / total
    expect(rank(make([1, 3], [[4, 3], [3, 3]])).status).toBe("clear");
    expect(rank(make([1, 4], [[4, 3], [3, 3]])).status).toBe("too-close");
  });
  it("is unsettled when the leader has an unconfirmed must-have, even at weight 0", () => {
    expect(rank(make([5, 0], [[5, null], [1, 5]], [1])).status).toBe("unsettled");
  });
  it("is unsettled when a third option could overtake", () => {
    expect(rank(make([5, 5], [[5, 4], [3, 3], [1, null]])).status).toBe("clear");
    expect(rank(make([5, 5], [[4, 4], [3, 3], [3, null]])).status).toBe("unsettled");
  });
});

describe("must-haves", () => {
  it("rules out 1 and 2 but not 3, whatever the total score", () => {
    const d = make([10, 1], [[5, 2], [3, 3]], [1]);
    expect(rank(d).leader!.optionId).toBe("o1");
    expect(by(d, "o0").failed).toEqual(["F1"]);
    expect(by(make([10, 1], [[5, 3], [3, 3]], [1]), "o0").failed).toEqual([]);
  });
  it("still applies at weight 0", () => {
    expect(by(make([10, 0], [[5, 1], [3, 3]], [1]), "o0").failed).toEqual(["F1"]);
  });
  it("lists a ruled-out option last even when it has the best score", () => {
    const r = rank(make([10, 1], [[5, 1], [3, 3], [2, 3]], [1]));
    expect(r.ranked.map((x) => x.optionId)).toEqual(["o1", "o2", "o0"]);
    expect(r.ranked[2]!.score!).toBeGreaterThan(r.ranked[0]!.score!);
  });
  it("lists ruled-out options last", () => {
    expect(rank(make([5], [[1], [3], [2], [5]], [0])).ranked.map((r) => r.optionId)).toEqual(["o3", "o1", "o2", "o0"]);
  });
});

describe("tipping points", () => {
  it("matches the formula: weight - gap / difference", () => {
    // gap = 8*2 - 5*2 = 6; difference on F0 = 2; crosses at 5, so the lead changes at 4
    const tips = tippingPoints(make([8, 5], [[4, 2], [2, 4]]));
    expect(tips.find((t) => t.factorId === "f0")).toMatchObject({ direction: "down", from: 8, at: 4, newLeaderId: "o1" });
    expect(tips.find((t) => t.factorId === "f1")).toMatchObject({ direction: "up", from: 5, at: 9, newLeaderId: "o1" });
  });
  it("finds none when one option is better at everything", () => {
    expect(tippingPoints(make([5, 5], [[5, 5], [1, 1]]))).toEqual([]);
  });
  it("finds none for ties, single survivors or no weights", () => {
    expect(tippingPoints(make([5, 5], [[5, 1], [1, 5]]))).toEqual([]);
    expect(tippingPoints(make([5, 5], [[5, 1], [1, 5]], [1]))).toEqual([]);
    expect(tippingPoints(make([0, 0], [[5, 1], [1, 5]]))).toEqual([]);
  });
  it("skips a ruled-out option that would otherwise take the lead", () => {
    // O2 would overtake O0 as F1 rises, but it fails the must-have F2. Nobody else can.
    const d = make([5, 1, 0], [[4, 1, 5], [1, 1, 5], [1, 5, 1]], [2]);
    expect(tippingPoints({ ...d, factors: d.factors.map((f) => ({ ...f, dealbreaker: false })) }).some((t) => t.newLeaderId === "o2")).toBe(true);
    expect(tippingPoints(d)).toEqual([]);
  });
  it("never names a ruled-out option", () => {
    const d = make([8, 5, 1], [[4, 2, 5], [2, 4, 5], [1, 5, 1]], [2]);
    expect(tippingPoints(d).every((t) => t.newLeaderId !== "o2")).toBe(true);
  });
  it("puts the smallest change first", () => {
    const moves = tippingPoints(make([8, 5], [[4, 2], [2, 4]])).map((t) => Math.abs(t.at - t.from));
    expect(moves).toEqual([...moves].sort((a, b) => a - b));
  });
});

const cell = fc.option(fc.integer({ min: 1, max: 5 }) as fc.Arbitrary<ScoreValue>, { nil: null, freq: 5 });
const anyDecision = fc.tuple(fc.integer({ min: 2, max: 5 }), fc.integer({ min: 1, max: 6 })).chain(([o, f]) =>
  fc.record({
    w: fc.array(fc.integer({ min: 0, max: 10 }), { minLength: f, maxLength: f }),
    rows: fc.array(fc.array(cell, { minLength: f, maxLength: f }), { minLength: o, maxLength: o }),
    musts: fc.uniqueArray(fc.integer({ min: 0, max: f - 1 }), { maxLength: 1 }),
  }).map(({ w, rows, musts }) => make(w, rows, musts)));

describe("rules that hold for any matrix", () => {
  const check = (fn: (d: Decision) => void) => fc.assert(fc.property(anyDecision, fn), { numRuns: 1000 });

  it("keeps 1 <= low <= score <= high <= 5", () => check((d) => {
    for (const r of rank(d).ranked) {
      if (r.score === null) continue;
      expect(r.low!).toBeGreaterThanOrEqual(1 - 1e-9);
      expect(r.low!).toBeLessThanOrEqual(r.score + 1e-9);
      expect(r.score).toBeLessThanOrEqual(r.high! + 1e-9);
      expect(r.high!).toBeLessThanOrEqual(5 + 1e-9);
    }
  }));
  it("never hands the lead to anyone else when the result is clear, however unknowns turn out", () =>
    fc.assert(fc.property(anyDecision, fc.array(fc.integer({ min: 1, max: 5 }), { minLength: 30, maxLength: 30 }), (d, fill) => {
      const r = rank(d);
      if (r.status !== "clear") return;
      const known = { ...d, scores: d.scores.map((s, i) => ({ ...s, value: s.value ?? (fill[i] as ScoreValue) })) };
      expect(rank(known).leader!.optionId).toBe(r.leader!.optionId);
    }), { numRuns: 3000 }));
  it("reports tipping points that really flip the lead, and not one step sooner", () => check((d) => {
    const leader = rank(d).leader;
    for (const t of tippingPoints(d)) {
      const at = (w: number) => rank(applyEdit(d, { type: "weight", factorId: t.factorId, weight: w }));
      expect(at(t.at).leader!.optionId).toBe(t.newLeaderId);
      const before = at(t.at + (t.direction === "down" ? 1 : -1));
      if (before.status !== "tie" && before.leader) expect(before.leader.optionId).toBe(leader!.optionId);
    }
  }));
  it("agrees with the algebraic formula for two options", () => fc.assert(fc.property(
    fc.array(fc.tuple(fc.integer({ min: 0, max: 10 }), fc.integer({ min: 1, max: 5 }), fc.integer({ min: 1, max: 5 })), { minLength: 1, maxLength: 6 }),
    (fs) => {
      const d = make(fs.map((f) => f[0]), [fs.map((f) => f[1] as ScoreValue), fs.map((f) => f[2] as ScoreValue)]);
      const r = rank(d);
      if (!r.leader || r.status === "tie") return;
      const sign = r.leader.optionId === "o0" ? 1 : -1;
      const G = fs.reduce((n, [w, a, b]) => n + w * (a - b) * sign, 0);
      const expected = new Map<string, number>();
      fs.forEach(([w, a, b], i) => {
        const diff = (a - b) * sign;
        if (!diff) return;
        const cross = w - G / diff;
        const at = diff > 0 ? Math.ceil(cross - 1e-9) - 1 : Math.floor(cross + 1e-9) + 1;
        if (at >= 0 && at <= 10) expected.set(`f${i}`, at);
      });
      expect(new Map(tippingPoints(d).map((t) => [t.factorId, t.at]))).toEqual(expected);
    }), { numRuns: 3000 }));
  it("has drivers that add up to the gap", () => check((d) => {
    const r = rank(d);
    if (r.gap === null) return;
    expect(drivers(d).reduce((n, x) => n + x.points, 0)).toBeCloseTo(r.gap, 9);
  }));
  it("gives the same scores when all weights are scaled", () => check((d) => {
    const half = { ...d, factors: d.factors.map((f) => ({ ...f, weight: f.weight / 2 })) };
    rank(half).ranked.forEach((r, i) => {
      const s = rank(d).ranked[i]!;
      expect(r.optionId).toBe(s.optionId);
      if (s.score !== null) expect(r.score).toBeCloseTo(s.score, 9);
    });
  }));
  it("always produces readable text without placeholders", () => check((d) => {
    const v = verdict(rank(d));
    const all = [v.headline, v.detail, ...tippingPoints(d).map(tippingText)].join(" ");
    expect(all).not.toMatch(/undefined|null|NaN/);
    expect(v.headline).not.toBe("");
  }));
});

describe("sample", () => {
  it("has a usable result and valid evidence", () => {
    const r = rank(sampleDecision);
    expect(r.ranked).toHaveLength(3);
    for (const x of [...sampleDecision.options, ...sampleDecision.factors, ...sampleDecision.scores])
      for (const n of x.evidence) expect(sampleDecision.sentences[n]).toBeTruthy();
  });
});
