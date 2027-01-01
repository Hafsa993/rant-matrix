import { applyEdit, areApart } from "./edits.ts";
import { scoreWord, verdict } from "./explain.ts";
import { answers, chances, isSplit, outcomesOf } from "./outcomes.ts";
import { EPS, FAIL_AT, MAX_WEIGHT, rank } from "./scoring.ts";
import type { Decision, Factor, ScoreValue } from "./types.ts";

/** An unknown whose answer could change the winner. */
export interface OpenQuestion {
  optionId: string;
  option: string;
  /** Set when the gap is in only one of the ways the option could turn out. */
  outcome?: { id: string; name: string };
  factorId: string;
  factor: string;
  /** Whether a bad answer rules the option out. */
  mustHave: boolean;
  /** Answers that change the winner. `winner` is null when nothing would be left. */
  flips: { value: ScoreValue; winner: string | null }[];
}

const VALUES: ScoreValue[] = [1, 2, 3, 4, 5];

function winnerOf(d: Decision): { id: string; name: string } | "tie" | "nothing" {
  const { status, leader } = rank(d);
  if (status === "all-ruled-out") return "nothing";
  return leader && status !== "tie" ? { id: leader.optionId, name: leader.name } : "tie";
}

/** Tries every answer to every unknown, and keeps those where some answer changes the winner. Most useful first. */
export function openQuestions(d: Decision): OpenQuestion[] {
  const now = winnerOf(d);
  if (d.options.length < 2 || now === "nothing") return [];
  const found: (OpenQuestion & { weight: number })[] = [];
  for (const o of d.options)
    for (const f of d.factors) for (const { outcome, value: known } of answers(d, o, f.id)) {
      if (known !== null) continue;
      const answered = (value: ScoreValue) => applyEdit(d, outcome ? { type: "outcome-score", optionId: o.id, outcomeId: outcome.id, factorId: f.id, value } : { type: "score", optionId: o.id, factorId: f.id, value });
      const flips: OpenQuestion["flips"] = [];
      for (const value of VALUES) {
        const then = winnerOf(answered(value));
        if (then === "nothing") flips.push({ value, winner: null });
        else if (then !== "tie" && (now === "tie" || then.id !== now.id)) flips.push({ value, winner: then.name });
      }
      if (!flips.length) continue;
      const mustHave = f.dealbreaker && rank(answered(1)).ranked.find((r) => r.optionId === o.id)!.failed.length > 0;
      found.push({ optionId: o.id, option: o.name, ...(outcome && { outcome: { id: outcome.id, name: outcome.name } }), factorId: f.id, factor: f.name, mustHave, flips, weight: f.weight });
    }
  return found
    .sort((a, b) => b.flips.length - a.flips.length || b.weight - a.weight)
    .map(({ weight: _, ...q }) => q);
}

/** Two factors that may be one thing counted twice. */
export interface Twice { from: { id: string; name: string }; into: { id: string; name: string }; /** The headline if they were one. */ headline: string }

/**
 * Factors that rest on the same words and point the same way for every option, when joining them would change the result.
 * One sentence can hold two separate things, so this is only ever a question. Heaviest pair first.
 */
export function countedTwice(d: Decision): Twice[] {
  const now = verdict(rank(d)).headline;
  const known = (o: string, f: string) => d.scores.find((s) => s.optionId === o && s.factorId === f && s.value !== null && s.evidence.length);
  const within = (a: number[], b: number[]) => a.every((n) => b.includes(n));
  const alike = (a: Factor, b: Factor) => {
    if (d.options.some((o) => isSplit(o, a.id) || isSplit(o, b.id))) return false;
    const both = d.options.flatMap((o) => { const x = known(o.id, a.id); const y = known(o.id, b.id); return x && y ? [{ x, y }] : []; });
    return both.length > 0 && both.every(({ x, y }) => Math.sign(x.value! - 3) === Math.sign(y.value! - 3) && (within(x.evidence, y.evidence) || within(y.evidence, x.evidence)));
  };
  return d.factors
    .flatMap((a, i) => d.factors.slice(i + 1).map((b) => (b.weight > a.weight ? { from: a, into: b } : { from: b, into: a })))
    .filter(({ from, into }) => !areApart(d, from.id, into.id) && alike(from, into))
    .sort((p, q) => q.from.weight + q.into.weight - p.from.weight - p.into.weight)
    .map(({ from, into }) => ({ from: { id: from.id, name: from.name }, into: { id: into.id, name: into.name }, headline: verdict(rank(applyEdit(d, { type: "merge-factors", from: from.id, into: into.id }))).headline }))
    .filter((t) => t.headline !== now);
}

/** What each answer would mean, in words. */
export function questionText(q: OpenQuestion): string {
  const up = q.flips.filter((f) => f.value > 3);
  const down = q.flips.filter((f) => f.value < 3);
  const parts: string[] = [];
  if (up.length) parts.push(`If it’s ${scoreWord(up[0]!.value)}${up[0]!.value < 5 ? " or better" : ""}, ${up[0]!.winner} wins.`);
  const last = down.at(-1);
  const out = q.mustHave ? "it’s ruled out" : "";
  if (last) {
    const then = last.winner === null ? "nothing is left" : `${last.winner} wins`;
    parts.push(`If it’s ${scoreWord(last.value)}${last.value > 1 ? " or worse" : ""}, ${out ? `${out} and ` : ""}${then}.`);
  } else if (out) parts.push(`If it’s ${scoreWord(FAIL_AT)} or worse, ${out}.`);
  return parts.join(" ");
}

/** How likely an outcome has to be for its option to win. */
export interface ChancePoint {
  optionId: string;
  option: string;
  outcomeId: string;
  outcome: string;
  /** The option wins when the chance is at least / at most this. */
  side: "least" | "most";
  at: number;
  now: number | null;
}

/** Tries every chance from 5% to 95%. With two outcomes, one answer covers both, so only the better one is listed. */
export function chanceTippingPoints(d: Decision): ChancePoint[] {
  const { ranked } = rank(d);
  return d.options.flatMap((o) => {
    const outs = outcomesOf(o);
    const rows = ranked.find((r) => r.optionId === o.id)!.outcomes ?? [];
    // With more than two, moving one only means something once the others are known.
    if (!outs.length || (outs.length > 2 && outs.some((x) => x.chance === null))) return [];
    const tried = outs.length > 2 ? outs : [outs[(rows[1]!.score ?? 0) > (rows[0]!.score ?? 0) ? 1 : 0]!];
    return tried.flatMap((x): ChancePoint[] => {
      const steps = Array.from({ length: 19 }, (_, i) => 5 * (i + 1));
      const wins = steps.filter((chance) => {
        const w = winnerOf(applyEdit(d, { type: "chance", optionId: o.id, outcomeId: x.id, chance }));
        return typeof w === "object" && w.id === o.id;
      });
      const side = wins.at(-1) === 95 ? "least" : "most";
      const inward = side === "least" ? steps.toReversed() : steps;
      // Whole percents can make the winner flicker right at the edge, so only the unbroken stretch counts.
      const stop = inward.findIndex((c) => !wins.includes(c));
      if (stop < 1) return [];
      return [{ optionId: o.id, option: o.name, outcomeId: x.id, outcome: x.name, side, at: inward[stop - 1]!, now: x.chance }];
    });
  });
}
export const chanceText = (p: ChancePoint) => `${p.option} wins if “${p.outcome}” is at ${p.side} ${p.at}% likely`;

/** How the result compares with what you hoped for, or null if there is nothing to say. */
export function gutText(d: Decision): { text: string; missing: boolean } | null {
  const hoped = d.options.find((o) => o.id === d.gut);
  const { status, leader, runnerUp, ranked } = rank(d);
  if (!hoped || !leader) return null;
  const failed = ranked.find((r) => r.optionId === hoped.id)!.failed;
  if (failed.length) return { text: `You were hoping for ${hoped.name}, but it fails a must-have: ${failed.join(", ")}. Is that really a must?`, missing: false };
  if ((status === "tie" || status === "too-close") && (leader.optionId === hoped.id || runnerUp?.optionId === hoped.id))
    return { text: `It’s this close, and you were hoping for ${hoped.name}. That counts for something.`, missing: false };
  if (leader.optionId === hoped.id) return { text: "It’s also what you hoped for. Check you didn’t lean the scores its way.", missing: false };
  return { text: `You were hoping for ${hoped.name}. What does it have going for it that isn’t in here?`, missing: true };
}

export interface Solidity { optionId: string; name: string; /** Share of nudged versions this option wins, 0 to 1. */ share: number }
const RUNS = 1000;

/** Small repeatable random numbers, so the same matrix always gives the same answer. */
function dice(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Nudges every weight by up to 2 and some scores by 1, draws unknowns at random,
 * and counts who wins. A weight of 0 and known must-have scores are left alone:
 * those are statements, not estimates. Chances move by up to 10 points, and missing ones are drawn too.
 * `nudge: false` only draws the unknowns.
 */
export function howSolid(d: Decision, nudge = true): Solidity[] {
  const n = d.options.length;
  if (n < 2 || !d.factors.some((f) => f.weight > 0)) return [];
  const roll = dice(7);
  const value = new Map(d.scores.map((s) => [`${s.optionId}|${s.factorId}`, s.value]));
  const splits = d.options.map((o) => ({ outs: outcomesOf(o), open: chances(outcomesOf(o)).open }));
  const table = d.options.map((o) => d.factors.map((f) => value.get(`${o.id}|${f.id}`) ?? 0));
  const wins = new Array<number>(n).fill(0);
  const weights = new Array<number>(d.factors.length).fill(0);
  for (let run = 0; run < RUNS; run++) {
    let total = 0;
    d.factors.forEach((f, j) => {
      const by = Math.floor(roll() * 5) - 2;
      weights[j] = f.weight && nudge ? Math.min(MAX_WEIGHT, Math.max(0, f.weight + by)) : f.weight;
      total += weights[j]!;
    });
    let best = -1;
    let tied: number[] = [];
    /** One version of a score: drawn when unknown, sometimes nudged when known. */
    const version = (v: number, r: number, must: boolean) =>
      !v ? 1 + Math.floor(r * 5) : nudge && !must ? (r < 0.2 ? Math.max(1, v - 1) : r > 0.8 ? Math.min(5, v + 1) : v) : v;
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let out = false;
      const { outs, open } = splits[i]!;
      if (!outs.length) d.factors.forEach((f, j) => {
        const v = version(table[i]![j]!, roll(), f.dealbreaker);
        if (f.dealbreaker && v <= FAIL_AT) out = true;
        sum += v * weights[j]!;
      });
      else {
        const drawn = outs.map((x) => (x.chance === null ? roll() + 1e-6 : 0));
        const parts = drawn.reduce((a, b) => a + b, 0);
        const chance = outs.map((x, k) => (x.chance === null ? (100 * open * drawn[k]!) / parts : x.chance && nudge ? Math.max(1, x.chance + (roll() - 0.5) * 20) : x.chance));
        const whole = chance.reduce((a, b) => a + b, 0);
        const fails = outs.map(() => false);
        d.factors.forEach((f, j) => {
          const shared = roll();
          outs.forEach((x, k) => {
            const own = Object.hasOwn(x.scores, f.id);
            const v = version(own ? (x.scores[f.id] ?? 0) : table[i]![j]!, own ? roll() : shared, f.dealbreaker);
            if (f.dealbreaker && v <= FAIL_AT) fails[k] = true;
            sum += (v * weights[j]! * (whole ? chance[k]! / whole : 1 / outs.length));
          });
        });
        out = fails.every((x, k) => x || (whole > 0 && !chance[k]));
      }
      if (out || !total) continue;
      if (sum > best + EPS) { best = sum; tied = [i]; } else if (sum > best - EPS) tied.push(i);
    }
    for (const i of tied) wins[i]! += 1 / tied.length;
  }
  return d.options.map((o, i) => ({ optionId: o.id, name: o.name, share: wins[i]! / RUNS })).sort((a, b) => b.share - a.share);
}

export const shareText = (share: number) =>
  share > 0.95 ? "almost every version" : share < 0.05 ? "almost no version" : `about ${Math.round(share * 10)} of 10 versions`;

/** Factors on which every option scores the same, so they can't affect who is ahead. */
export function sameForAll(d: Decision): string[] {
  if (d.options.length < 2) return [];
  return d.factors.filter((f) => {
    const values = d.options.flatMap((o) => answers(d, o, f.id).map((x) => x.value));
    return f.weight > 0 && values[0] != null && values.every((v) => v === values[0]) && !(f.dealbreaker && values[0] <= FAIL_AT);
  }).map((f) => f.name);
}
