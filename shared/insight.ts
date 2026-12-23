import { scoreWord } from "./explain.ts";
import { EPS, FAIL_AT, MAX_WEIGHT, rank } from "./scoring.ts";
import type { Decision, ScoreValue } from "./types.ts";

/** An unknown whose answer could change the winner. */
export interface OpenQuestion {
  optionId: string;
  option: string;
  factorId: string;
  factor: string;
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
    for (const f of d.factors) {
      const known = d.scores.filter((s) => !(s.optionId === o.id && s.factorId === f.id));
      if (known.length < d.scores.length && d.scores.some((s) => s.optionId === o.id && s.factorId === f.id && s.value !== null)) continue;
      const flips: OpenQuestion["flips"] = [];
      for (const value of VALUES) {
        const then = winnerOf({ ...d, scores: [...known, { optionId: o.id, factorId: f.id, value, origin: "user", evidence: [] }] });
        if (then === "nothing") flips.push({ value, winner: null });
        else if (then !== "tie" && (now === "tie" || then.id !== now.id)) flips.push({ value, winner: then.name });
      }
      if (flips.length) found.push({ optionId: o.id, option: o.name, factorId: f.id, factor: f.name, mustHave: f.dealbreaker, flips, weight: f.weight });
    }
  return found
    .sort((a, b) => b.flips.length - a.flips.length || b.weight - a.weight)
    .map(({ weight: _, ...q }) => q);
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
 * those are statements, not estimates. `nudge: false` only draws the unknowns.
 */
export function howSolid(d: Decision, nudge = true): Solidity[] {
  const n = d.options.length;
  if (n < 2 || !d.factors.some((f) => f.weight > 0)) return [];
  const roll = dice(7);
  const value = new Map(d.scores.map((s) => [`${s.optionId}|${s.factorId}`, s.value]));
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
    for (let i = 0; i < n; i++) {
      let sum = 0;
      let out = false;
      d.factors.forEach((f, j) => {
        const r = roll();
        let v = table[i]![j]!;
        if (!v) v = 1 + Math.floor(r * 5);
        else if (nudge && !f.dealbreaker) v = r < 0.2 ? Math.max(1, v - 1) : r > 0.8 ? Math.min(5, v + 1) : v;
        if (f.dealbreaker && v <= FAIL_AT) out = true;
        sum += v * weights[j]!;
      });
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
    const values = d.options.map((o) => d.scores.find((s) => s.optionId === o.id && s.factorId === f.id)?.value ?? null);
    return f.weight > 0 && values[0] != null && values.every((v) => v === values[0]) && !(f.dealbreaker && values[0] <= FAIL_AT);
  }).map((f) => f.name);
}
