import type { Decision, Outcome, ScoreValue } from "../shared/types.ts";

/** Compact builder: weights per factor, then one row of scores per option. */
export function make(weights: number[], rows: (ScoreValue | null)[][], musts: number[] = []): Decision {
  return {
    id: "t", title: "t", sentences: ["one", "two", "three"], removed: [], warnings: [], reviewed: true,
    options: rows.map((_, i) => ({ id: `o${i}`, name: `O${i}`, aliases: [], origin: "ai", evidence: [i % 3] })),
    factors: weights.map((weight, i) => ({
      id: `f${i}`, name: `F${i}`, aliases: [], weight, weightOrigin: "ai", reason: "", dealbreaker: musts.includes(i), dealbreakerOrigin: "ai", origin: "ai", evidence: [],
    })),
    scores: rows.flatMap((r, i) => r.map((value, j) => ({ optionId: `o${i}`, factorId: `f${j}`, value, origin: "ai" as const, evidence: [] }))),
  };
}

/** Splits an option: each outcome is [chance, scores that differ by factor number]. */
export function split(d: Decision, option: number, outcomes: [number | null, Record<number, ScoreValue | null>][], origin: "ai" | "user" = "user"): Decision {
  const made = outcomes.map(([chance, own], i): Outcome => ({
    id: `o${option}x${i}`, name: `X${i}`, chance, origin, evidence: [], scores: Object.fromEntries(Object.entries(own).map(([f, v]) => [`f${f}`, v])),
  }));
  return { ...d, options: d.options.map((o, i) => (i === option ? { ...o, outcomes: made } : o)) };
}
