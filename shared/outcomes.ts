import type { Decision, Option, Outcome, ScoreValue } from "./types.ts";

export const MAX_OUTCOMES = 4;

/** The ways an option could turn out, or none when it can only go one way. */
export const outcomesOf = (o: Option): Outcome[] => (o.outcomes && o.outcomes.length > 1 ? o.outcomes : []);

/** An outcome's own score, or the option's shared one. */
export const scoreIn = (outcome: Outcome | null, factorId: string, shared: ScoreValue | null): ScoreValue | null =>
  outcome && Object.hasOwn(outcome.scores, factorId) ? outcome.scores[factorId]! : shared;

/** Whether an option's score on this factor depends on how it turns out. */
export const isSplit = (o: Option, factorId: string) => outcomesOf(o).some((x) => Object.hasOwn(x.scores, factorId));

/** Every score behind one cell: the shared one, or one for each outcome that could happen. */
export function answers(d: Decision, o: Option, factorId: string): { outcome: Outcome | null; value: ScoreValue | null }[] {
  const shared = d.scores.find((s) => s.optionId === o.id && s.factorId === factorId)?.value ?? null;
  if (!isSplit(o, factorId)) return [{ outcome: null, value: shared }];
  const { possible } = chances(outcomesOf(o));
  return outcomesOf(o).filter((_, i) => possible[i]).map((outcome) => ({ outcome, value: scoreIn(outcome, factorId, shared) }));
}

export interface Chances {
  /** Best guess for each outcome, adding up to 1. Outcomes without a chance share what is left equally. */
  share: number[];
  /** Outcomes that can't be written off: everything except a chance of 0. */
  possible: boolean[];
  /** The part of `share` that nobody has divided up yet. */
  open: number;
}

export function chances(outcomes: Outcome[]): Chances {
  const said = outcomes.reduce((n, o) => n + (o.chance ?? 0), 0);
  const blank = outcomes.filter((o) => o.chance === null).length;
  const rest = blank ? Math.max(0, 100 - said) : 0;
  const total = said + rest;
  if (!total) return { share: outcomes.map(() => 1 / outcomes.length), possible: outcomes.map(() => true), open: 0 };
  const share = outcomes.map((o) => (o.chance ?? rest / blank) / total);
  return { share, possible: share.map((s) => s > 0), open: rest / total };
}

/** The average over the outcomes, and how low and high it could be depending on the chances nobody has given. */
export function expected(outcomes: Outcome[], c: Chances, value: { mid: number[]; low: number[]; high: number[] }) {
  const sum = (xs: number[], use: (i: number) => boolean) => xs.reduce((n, x, i) => (use(i) ? n + x * c.share[i]! : n), 0);
  const fixed = (i: number) => !c.open || outcomes[i]!.chance !== null;
  const loose = (xs: number[]) => xs.filter((_, i) => !fixed(i));
  return {
    mid: sum(value.mid, () => true),
    low: sum(value.low, fixed) + (c.open ? c.open * Math.min(...loose(value.low)) : 0),
    high: sum(value.high, fixed) + (c.open ? c.open * Math.max(...loose(value.high)) : 0),
  };
}

/**
 * Sets one chance and moves the others so they still add up to 100. Outcomes without a chance keep
 * waiting for one, unless only one is left: then it must be the rest. `null` clears them all.
 */
export function withChance(outcomes: Outcome[], id: string, chance: number | null): Outcome[] {
  if (chance === null) return outcomes.map((o) => (o.chance === null ? o : { ...o, chance: null }));
  const set = Math.min(100, Math.max(0, Math.round(chance)));
  const others = outcomes.filter((o) => o.id !== id);
  const blank = others.filter((o) => o.chance === null);
  const said = others.filter((o) => o.chance !== null);
  const sum = said.reduce((n, o) => n + o.chance!, 0);
  const left = 100 - set;
  const next = new Map<string, number | null>(others.map((o) => [o.id, o.chance]));
  /** Shares out whole numbers that add up to exactly `to`, in proportion to what was there. */
  const scale = (to: number) => {
    let given = 0;
    let seen = 0;
    said.forEach((o) => {
      seen += sum ? o.chance! / sum : 1 / said.length;
      const upTo = Math.round(to * seen);
      next.set(o.id, upTo - given);
      given = upTo;
    });
  };
  if (!blank.length) scale(left);
  else {
    if (sum > left) scale(left);
    if (blank.length === 1) next.set(blank[0]!.id, Math.max(0, left - sum));
  }
  return outcomes.map((o) => (o.id === id ? { ...o, chance: set } : { ...o, chance: next.get(o.id)! }));
}
