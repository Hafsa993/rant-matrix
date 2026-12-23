import { MAX_WEIGHT } from "./scoring.ts";
import { answers } from "./outcomes.ts";
import type { Decision } from "./types.ts";

/** A factor your options really differ on, with its two ends. */
export interface Swing {
  factorId: string;
  name: string;
  weight: number;
  best: { value: number; option: string };
  worst: { value: number; option: string };
}
/** Which end you'd keep: the best of the first factor, the best of the second, or no preference. */
export type Pick = "first" | "second" | "same";

const MAX_QUESTIONS = 5;
const spread = (s: Swing) => s.best.value - s.worst.value;

/**
 * Factors worth trading against each other, strongest pull first. Each question compares
 * one with the next, because those are the closest calls. Must-haves aren't for trading.
 */
export function swings(d: Decision): Swing[] {
  return d.factors
    .filter((f) => !f.dealbreaker && f.weight > 0)
    .flatMap((f): Swing[] => {
      const known = d.options.flatMap((o) => answers(d, o, f.id).flatMap(({ outcome, value }) => (value ? [{ value, option: outcome ? `${o.name}, ${outcome.name}` : o.name }] : []))).sort((a, b) => b.value - a.value);
      const [best, worst] = [known[0], known.at(-1)];
      return best && worst && best.value > worst.value ? [{ factorId: f.id, name: f.name, weight: f.weight, best, worst }] : [];
    })
    .sort((a, b) => b.weight * spread(b) - a.weight * spread(a))
    .slice(0, MAX_QUESTIONS + 1);
}

/** How far two weights are from agreeing with an answer. 0 means they agree. */
function miss(a: Swing, wa: number, b: Swing, wb: number, pick: Pick | null): number {
  const lead = wa * spread(a) - wb * spread(b);
  if (pick === "first") return Math.max(0, 1 - lead);
  if (pick === "second") return Math.max(0, 1 + lead);
  if (pick === "same") return Math.max(0, Math.abs(lead) - Math.max(spread(a), spread(b)) / 2);
  return 0;
}

/**
 * The weights closest to your current ones that agree with your answers. `picks[i]` compares
 * chain[i] with chain[i + 1]; null means skipped. `exact` is false when a 1 to 10 scale can't fit them all.
 */
export function suggestWeights(chain: Swing[], picks: (Pick | null)[]): { weights: { factorId: string; name: string; from: number; to: number }[]; exact: boolean } {
  const scale = Array.from({ length: MAX_WEIGHT }, (_, i) => i + 1);
  // Best total cost of the chain so far, for each weight its last factor could have.
  let costs = scale.map((w) => ({ cost: (w - (chain[0]?.weight ?? 0)) ** 2, missed: 0, path: [w] }));
  for (let i = 1; i < chain.length; i++) {
    costs = scale.map((w) => {
      const options = costs.map((c, k) => {
        const m = miss(chain[i - 1]!, scale[k]!, chain[i]!, w, picks[i - 1] ?? null);
        return { cost: c.cost + 10_000 * m + (w - chain[i]!.weight) ** 2, missed: c.missed + m, path: [...c.path, w] };
      });
      return options.reduce((a, b) => (b.cost < a.cost ? b : a));
    });
  }
  const best = costs.reduce((a, b) => (b.cost < a.cost ? b : a));
  return { weights: chain.map((s, i) => ({ factorId: s.factorId, name: s.name, from: s.weight, to: best.path[i]! })), exact: best.missed === 0 };
}
