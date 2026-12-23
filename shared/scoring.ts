import { chances, expected, outcomesOf, scoreIn } from "./outcomes.ts";
import type { Decision, Factor, Option, ScoreValue } from "./types.ts";

/** Unknown cells count as the middle score for ranking. */
export const NEUTRAL = 3;
/** Leads smaller than this are "too close to call". */
export const CLOSE_GAP = 0.25;
export const MAX_WEIGHT = 10;
/** A must-have scoring this or less rules an option out. */
export const FAIL_AT = 2;
export const EPS = 1e-9;

export interface RankedOption {
  optionId: string;
  name: string;
  /** Weighted average from 1 to 5, or null when every weight is 0. */
  score: number | null;
  /** Score if every unknown turned out as bad / as good as possible. */
  low: number | null;
  high: number | null;
  /** Names of must-haves this option fails, however it turns out. */
  failed: string[];
  /** Names of must-haves we know nothing about for this option. */
  unconfirmed: string[];
  /** Only for options that could turn out several ways. The score above is their average. */
  outcomes?: RankedOutcome[];
}

export interface RankedOutcome {
  id: string;
  name: string;
  /** Percent, or null when nobody has said. */
  chance: number | null;
  score: number | null;
  /** Must-haves this outcome fails. An option is only ruled out when every possible outcome fails one. */
  failed: string[];
}

export type Status =
  | "needs-options"
  | "needs-factors"
  | "no-weights"
  | "all-ruled-out"
  | "one-left"
  | "tie"
  | "too-close"
  | "unsettled"
  | "clear";

export interface Ranking {
  status: Status;
  /** Eligible options by score, then ruled-out options by score. */
  ranked: RankedOption[];
  leader: RankedOption | null;
  runnerUp: RankedOption | null;
  gap: number | null;
}

export interface TippingPoint {
  factorId: string;
  factorName: string;
  direction: "down" | "up";
  from: number;
  /** First slider position at which the lead actually changes. */
  at: number;
  newLeaderId: string;
  newLeaderName: string;
}

export interface Driver {
  factorId: string;
  factorName: string;
  /** Points this factor adds to the leader's lead; negative favours the runner-up. */
  points: number;
}

type Weights = Map<string, number>;

const weightsOf = (d: Decision): Weights => new Map(d.factors.map((f) => [f.id, f.weight]));

function scoreLookup(d: Decision) {
  const map = new Map(d.scores.map((s) => [`${s.optionId}\u0000${s.factorId}`, s.value]));
  return (optionId: string, factorId: string) => map.get(`${optionId}\u0000${factorId}`) ?? null;
}

function average(factors: Factor[], weights: Weights, value: (f: Factor) => number): number | null {
  let total = 0;
  let sum = 0;
  for (const f of factors) {
    const w = weights.get(f.id) ?? 0;
    total += w;
    sum += w * value(f);
  }
  return total > 0 ? sum / total : null;
}

/** What an option is worth on a factor, averaged over its outcomes. */
function worth(o: Option, f: Factor, shared: ScoreValue | null): { value: number; known: boolean } {
  const outs = outcomesOf(o);
  if (!outs.length) return { value: shared ?? NEUTRAL, known: shared !== null };
  const c = chances(outs);
  const each = outs.map((x) => scoreIn(x, f.id, shared));
  return { value: each.reduce<number>((n, v, i) => n + (v ?? NEUTRAL) * c.share[i]!, 0), known: each.every((v, i) => v !== null || !c.possible[i]) };
}

function rankOutcomes(o: Option, factors: Factor[], weights: Weights, get: (optionId: string, factorId: string) => ScoreValue | null): RankedOption {
  const outs = outcomesOf(o);
  const c = chances(outs);
  const musts = factors.filter((f) => f.dealbreaker);
  const value = (i: number, f: Factor) => scoreIn(outs[i]!, f.id, get(o.id, f.id));
  const avg = (fill: number) => outs.map((_, i) => average(factors, weights, (f) => value(i, f) ?? fill));
  const [mid, low, high] = [avg(NEUTRAL), avg(1), avg(5)];
  const all = mid.some((x) => x === null) ? null : expected(outs, c, { mid: mid as number[], low: low as number[], high: high as number[] });
  const failed = outs.map((_, i) => musts.filter((f) => (value(i, f) ?? 5) <= FAIL_AT).map((f) => f.name));
  const out = failed.every((names, i) => names.length > 0 || !c.possible[i]);
  return {
    optionId: o.id,
    name: o.name,
    score: all && all.mid,
    low: all && all.low,
    high: all && all.high,
    failed: out ? [...new Set(failed.filter((_, i) => c.possible[i]).flat())] : [],
    unconfirmed: musts.filter((f) => outs.some((_, i) => c.possible[i] && value(i, f) === null)).map((f) => f.name),
    outcomes: outs.map((x, i) => ({ id: x.id, name: x.name, chance: x.chance, score: mid[i]!, failed: c.possible[i] ? failed[i]! : [] })),
  };
}

function rankOptions(d: Decision, weights: Weights): RankedOption[] {
  const get = scoreLookup(d);
  const rows = d.options.map((o, index) => {
    if (outcomesOf(o).length) return { index, row: rankOutcomes(o, d.factors, weights, get) };
    const avg = (fill: number) => average(d.factors, weights, (f) => get(o.id, f.id) ?? fill);
    const musts = d.factors.filter((f) => f.dealbreaker);
    return {
      index,
      row: {
        optionId: o.id,
        name: o.name,
        score: avg(NEUTRAL),
        low: avg(1),
        high: avg(5),
        failed: musts.filter((f) => (get(o.id, f.id) ?? 5) <= FAIL_AT).map((f) => f.name),
        unconfirmed: musts.filter((f) => get(o.id, f.id) === null).map((f) => f.name),
      } satisfies RankedOption,
    };
  });
  rows.sort((a, b) => {
    const out = Number(a.row.failed.length > 0) - Number(b.row.failed.length > 0);
    if (out) return out;
    const diff = (b.row.score ?? 0) - (a.row.score ?? 0);
    return Math.abs(diff) > EPS ? diff : a.index - b.index;
  });
  return rows.map((r) => r.row);
}

export function rank(d: Decision): Ranking {
  const ranked = rankOptions(d, weightsOf(d));
  const eligible = ranked.filter((r) => r.failed.length === 0);
  const done = (status: Status, leader: RankedOption | null = null, runnerUp: RankedOption | null = null): Ranking => ({
    status,
    ranked,
    leader,
    runnerUp,
    gap: leader && runnerUp ? leader.score! - runnerUp.score! : null,
  });

  if (d.options.length < 2) return done("needs-options");
  if (d.factors.length === 0) return done("needs-factors");
  if (eligible.length === 0) return done("all-ruled-out");
  if (eligible.length === 1) return done("one-left", eligible[0]);
  if (eligible[0]!.score === null) return done("no-weights");

  const [first, second] = eligible as [RankedOption, RankedOption];
  const gap = first.score! - second.score!;
  if (gap <= EPS) return done("tie", first, second);
  if (gap < CLOSE_GAP - EPS) return done("too-close", first, second);
  const overlaps = eligible.slice(1).some((r) => r.high! >= first.low! - EPS);
  // Someone who hasn't said how likely a failing outcome is may yet find it certain.
  const gamble = first.outcomes?.some((x) => x.chance === null && x.failed.length > 0);
  if (overlaps || gamble || first.unconfirmed.length > 0) return done("unsettled", first, second);
  return done("clear", first, second);
}

/**
 * For each factor, the nearest slider position (down and up) where a different
 * option takes a strict lead. Tries every position, so it always agrees with rank().
 */
export function tippingPoints(d: Decision): TippingPoint[] {
  const { status, leader } = rank(d);
  if (!leader || status === "tie" || status === "one-left") return [];
  const found: TippingPoint[] = [];
  for (const f of d.factors) {
    for (const direction of ["down", "up"] as const) {
      const step = direction === "down" ? -1 : 1;
      for (let at = f.weight + step; at >= 0 && at <= MAX_WEIGHT; at += step) {
        const top = rankOptions(d, weightsOf(d).set(f.id, at)); // ruled-out options sort last
        const best = top[0]!;
        const old = top.find((r) => r.optionId === leader.optionId)!;
        if (best.score === null || best.score - old.score! <= EPS) continue;
        found.push({
          factorId: f.id,
          factorName: f.name,
          direction,
          from: f.weight,
          at,
          newLeaderId: best.optionId,
          newLeaderName: best.name,
        });
        break;
      }
    }
  }
  return found.sort((a, b) => Math.abs(a.at - a.from) - Math.abs(b.at - b.from));
}

export interface Part { factorId: string; name: string; known: boolean; /** Percent of a perfect bar. */ size: number }

/** What an option's bar is made of. The sizes add up to the bar: 0 at a score of 1, 100 at a score of 5. */
export function parts(d: Decision, optionId: string): Part[] {
  const get = scoreLookup(d);
  const total = d.factors.reduce((n, f) => n + f.weight, 0);
  const option = d.options.find((o) => o.id === optionId);
  if (!option) return [];
  return d.factors.flatMap((f) => {
    const { value, known } = worth(option, f, get(optionId, f.id));
    const size = total ? (100 * f.weight * (value - 1)) / 4 / total : 0;
    return size > 0 ? [{ factorId: f.id, name: f.name, known, size }] : [];
  });
}

/** What separates the leader from the runner-up. The points add up to the gap. */
export function drivers(d: Decision): Driver[] {
  const { leader, runnerUp } = rank(d);
  if (!leader || !runnerUp) return [];
  const get = scoreLookup(d);
  const total = d.factors.reduce((n, f) => n + f.weight, 0);
  const at = (id: string, f: Factor) => worth(d.options.find((o) => o.id === id)!, f, get(id, f.id)).value;
  return d.factors
    .map((f) => ({
      factorId: f.id,
      factorName: f.name,
      points:
        (f.weight * (at(leader.optionId, f) - at(runnerUp.optionId, f))) / total,
    }))
    .filter((x) => Math.abs(x.points) > EPS)
    .sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
}
