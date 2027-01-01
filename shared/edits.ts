import { MAX_WEIGHT } from "./scoring.ts";
import { MAX_OUTCOMES, outcomesOf, scoreIn, withChance } from "./outcomes.ts";
import type { Decision, Factor, Option, Origin, Outcome, Score, ScoreValue } from "./types.ts";

export type Edit =
  | { type: "title"; title: string }
  | { type: "reviewed" }
  | { type: "gut"; optionId: string | null }
  | { type: "weight"; factorId: string; weight: number }
  | { type: "dealbreaker"; factorId: string; on: boolean }
  /** The same however the option turns out. */
  | { type: "score"; optionId: string; factorId: string; value: ScoreValue | null }
  | { type: "split-option"; id: string; outcomes: { id: string; name: string }[] }
  | { type: "add-outcome"; optionId: string; id: string; name: string }
  | { type: "rename-outcome"; optionId: string; id: string; name: string }
  | { type: "remove-outcome"; optionId: string; id: string }
  | { type: "chance"; optionId: string; outcomeId: string; chance: number | null }
  | { type: "outcome-score"; optionId: string; outcomeId: string; factorId: string; value: ScoreValue | null }
  | { type: "rename-option"; id: string; name: string }
  | { type: "rename-factor"; id: string; name: string }
  | { type: "add-option"; id: string; name: string }
  | { type: "add-factor"; id: string; name: string }
  | { type: "remove-option"; id: string }
  | { type: "remove-factor"; id: string }
  | { type: "merge-options"; from: string; into: string }
  | { type: "merge-factors"; from: string; into: string }
  /** Two factors that rest on the same words are different things after all. */
  | { type: "keep-apart"; a: string; b: string };

/** Longest title or name that can be saved. */
export const MAX_NAME_CHARS = 200;

export const clampWeight = (n: number) =>
  Number.isFinite(n) ? Math.min(MAX_WEIGHT, Math.max(0, Math.round(n))) : 0;

const names = (x: { name: string; aliases: string[] }) => [x.name, ...x.aliases];
const union = (a: number[], b: number[]) => [...new Set([...a, ...b])].sort((x, y) => x - y);
/** Joining something of yours with something from the AI makes it yours. */
const either = (a: Origin, b: Origin): Origin => (a === "user" ? a : b);

/** Moves scores from one row/column to another. A known target score wins over the moved one. */
function moveScores(scores: Score[], key: "optionId" | "factorId", from: string, into: string): Score[] {
  const other = key === "optionId" ? "factorId" : "optionId";
  const kept = scores.filter((s) => s[key] !== from);
  for (const moved of scores.filter((s) => s[key] === from)) {
    const at = kept.findIndex((s) => s[key] === into && s[other] === moved[other]);
    if (at < 0) kept.push({ ...moved, [key]: into });
    else if (kept[at]!.value === null && moved.value !== null) kept[at] = { ...moved, [key]: into };
  }
  return kept;
}

const omit = (scores: Outcome["scores"], factorId: string): Outcome["scores"] => Object.fromEntries(Object.entries(scores).filter(([id]) => id !== factorId));
const sharedScore = (d: Decision, optionId: string, factorId: string) => d.scores.find((s) => s.optionId === optionId && s.factorId === factorId)?.value ?? null;
const newOutcome = (id: string, name: string): Outcome => ({ id, name: name.trim(), chance: null, scores: {}, origin: "user", evidence: [] });
/** Anything you touch in a split makes the whole split yours. */
const yours = (outcomes: Outcome[]): Outcome[] => outcomes.map((x) => (x.origin === "user" ? x : { ...x, origin: "user" }));
const setShared = (scores: Score[], next: Score): Score[] => {
  const at = scores.findIndex((s) => s.optionId === next.optionId && s.factorId === next.factorId);
  return at < 0 ? [...scores, next] : scores.with(at, { ...next, evidence: scores[at]!.evidence });
};

/** The AI’s reason and notes go with the weight they explain. */
export const behindWeight = (f: Factor): Pick<Factor, "reason" | "notes"> => ({ reason: f.reason, notes: f.notes });

export const areApart = (d: Decision, a: string, b: string) => !!d.apart?.some((p) => p.includes(a) && p.includes(b));

/** Forgets the gut answer if it was about an option that is going away. */
export function withoutGut(d: Decision, optionId: string): Decision {
  if (d.gut !== optionId) return d;
  const { gut: _, ...rest } = d;
  return rest;
}

/** Applies one user edit. Returns the same object when the edit changes nothing. */
export function applyEdit(d: Decision, e: Edit): Decision {
  const option = (id: string) => d.options.find((o) => o.id === id);
  const factor = (id: string) => d.factors.find((f) => f.id === id);
  const patchOption = (id: string, p: Partial<Option>) => ({
    ...d,
    options: d.options.map((o) => (o.id === id ? { ...o, ...p } : o)),
  });
  const patchFactor = (id: string, p: Partial<Factor>) => ({
    ...d,
    factors: d.factors.map((f) => (f.id === id ? { ...f, ...p } : f)),
  });

  switch (e.type) {
    case "title": {
      const title = e.title.trim();
      return title && title !== d.title ? { ...d, title, titleOrigin: "user" } : d;
    }
    case "reviewed":
      return d.reviewed ? d : { ...d, reviewed: true };
    case "gut":
      return e.optionId === d.gut || (e.optionId !== null && !option(e.optionId)) ? d : { ...d, gut: e.optionId };
    case "weight":
      return factor(e.factorId)
        ? patchFactor(e.factorId, { weight: clampWeight(e.weight), weightOrigin: "user" })
        : d;
    case "dealbreaker":
      return factor(e.factorId) ? patchFactor(e.factorId, { dealbreaker: e.on, dealbreakerOrigin: "user" }) : d;
    case "score": {
      if (!option(e.optionId) || !factor(e.factorId)) return d;
      const o = option(e.optionId)!;
      const plain = o.outcomes?.some((x) => Object.hasOwn(x.scores, e.factorId)) ? patchOption(o.id, { outcomes: yours(o.outcomes).map((x) => ({ ...x, scores: omit(x.scores, e.factorId) })) }) : d;
      return { ...plain, scores: setShared(d.scores, { optionId: e.optionId, factorId: e.factorId, value: e.value, origin: "user", evidence: [] }) };
    }
    case "split-option": {
      const o = option(e.id);
      const named = e.outcomes.filter((x) => x.name.trim()).slice(0, MAX_OUTCOMES);
      return o && !outcomesOf(o).length && named.length > 1 ? patchOption(e.id, { outcomes: named.map((x) => newOutcome(x.id, x.name)) }) : d;
    }
    case "add-outcome": {
      const outs = option(e.optionId) ? outcomesOf(option(e.optionId)!) : [];
      if (!outs.length || outs.length >= MAX_OUTCOMES || !e.name.trim() || outs.some((x) => x.id === e.id)) return d;
      // Chances that added up to 100 leave no room for a new one, so it starts at 0 until you change it.
      const full = outs.every((x) => x.chance !== null);
      return patchOption(e.optionId, { outcomes: [...yours(outs), { ...newOutcome(e.id, e.name), chance: full ? 0 : null }] });
    }
    case "rename-outcome": {
      const outs = option(e.optionId) ? outcomesOf(option(e.optionId)!) : [];
      const name = e.name.trim();
      return name && outs.some((x) => x.id === e.id && x.name !== name) ? patchOption(e.optionId, { outcomes: yours(outs).map((x) => (x.id === e.id ? { ...x, name } : x)) }) : d;
    }
    case "remove-outcome": {
      const outs = option(e.optionId) ? outcomesOf(option(e.optionId)!) : [];
      const left = outs.filter((x) => x.id !== e.id);
      if (left.length === outs.length) return d;
      if (left.length > 1) {
        // The others take over its chance in proportion.
        const full = outs.every((x) => x.chance !== null);
        const first = left[0]!;
        const sum = left.reduce((n, x) => n + (x.chance ?? 0), 0);
        return patchOption(e.optionId, { outcomes: yours(full ? withChance(left, first.id, sum ? (100 * first.chance!) / sum : 100 / left.length) : left) });
      }
      // Only one way left, so its scores become the option's own.
      const only = left[0]!;
      const scores = Object.entries(only.scores).reduce((all, [factorId, value]) => setShared(all, { optionId: e.optionId, factorId, value, origin: "user", evidence: [] }), d.scores);
      return { ...patchOption(e.optionId, { outcomes: [] }), scores };
    }
    case "chance": {
      const outs = option(e.optionId) ? outcomesOf(option(e.optionId)!) : [];
      const valid = e.chance === null || Number.isFinite(e.chance);
      return valid && outs.some((x) => x.id === e.outcomeId) ? patchOption(e.optionId, { outcomes: yours(withChance(outs, e.outcomeId, e.chance)) }) : d;
    }
    case "outcome-score": {
      const outs = option(e.optionId) ? outcomesOf(option(e.optionId)!) : [];
      if (!factor(e.factorId) || !outs.some((x) => x.id === e.outcomeId)) return d;
      return patchOption(e.optionId, { outcomes: yours(outs).map((x) => (x.id === e.outcomeId ? { ...x, scores: { ...x.scores, [e.factorId]: e.value } } : x)) });
    }
    case "rename-option": {
      const name = e.name.trim();
      return name && option(e.id) && option(e.id)!.name !== name ? patchOption(e.id, { name, origin: "user", aliases: [...option(e.id)!.aliases, option(e.id)!.name] }) : d;
    }
    case "rename-factor": {
      const name = e.name.trim();
      return name && factor(e.id) && factor(e.id)!.name !== name ? patchFactor(e.id, { name, origin: "user", aliases: [...factor(e.id)!.aliases, factor(e.id)!.name] }) : d;
    }
    case "add-option": {
      const name = e.name.trim();
      if (!name || option(e.id)) return d;
      return { ...d, options: [...d.options, { id: e.id, name, aliases: [], origin: "user", evidence: [] }] };
    }
    case "add-factor": {
      const name = e.name.trim();
      if (!name || factor(e.id)) return d;
      const added: Factor = {
        id: e.id, name, aliases: [], weight: 5, weightOrigin: "user", reason: "", dealbreaker: false, dealbreakerOrigin: "user", origin: "user", evidence: [],
      };
      return { ...d, factors: [...d.factors, added] };
    }
    case "remove-option":
      return option(e.id)
        ? { ...withoutGut(d, e.id), removed: [...d.removed, ...names(option(e.id)!)], options: d.options.filter((o) => o.id !== e.id), scores: d.scores.filter((s) => s.optionId !== e.id) }
        : d;
    case "remove-factor":
      return factor(e.id)
        ? { ...d, removed: [...d.removed, ...names(factor(e.id)!)], options: d.options.map((o) => (o.outcomes?.length ? { ...o, outcomes: o.outcomes.map((x) => ({ ...x, scores: omit(x.scores, e.id) })) } : o)), factors: d.factors.filter((f) => f.id !== e.id), scores: d.scores.filter((s) => s.factorId !== e.id) }
        : d;
    case "merge-options": {
      const from = option(e.from);
      const into = option(e.into);
      if (!from || !into || from === into) return d;
      // Its outcomes come along unless the target has its own. A known target score still wins.
      const outcomes = outcomesOf(into).length || !outcomesOf(from).length ? into.outcomes
        : outcomesOf(from).map((x) => ({ ...x, scores: Object.fromEntries(Object.entries(x.scores).filter(([id]) => sharedScore(d, into.id, id) === null)) }));
      return {
        ...d,
        ...(d.gut === from.id ? { gut: into.id } : {}),
        options: d.options
          .filter((o) => o !== from)
          .map((o) => (o === into ? { ...o, origin: either(o.origin, from.origin), aliases: [...o.aliases, ...names(from)], evidence: union(o.evidence, from.evidence), ...(outcomes && { outcomes }) } : o)),
        scores: moveScores(d.scores, "optionId", from.id, into.id),
      };
    }
    case "merge-factors": {
      const from = factor(e.from);
      const into = factor(e.into);
      if (!from || !into || from === into) return d;
      return {
        ...d,
        options: d.options.map((o) => {
          if (!outcomesOf(o).some((x) => Object.hasOwn(x.scores, from.id) || Object.hasOwn(x.scores, into.id))) return o;
          const value = (x: Outcome) => scoreIn(x, into.id, sharedScore(d, o.id, into.id)) ?? scoreIn(x, from.id, sharedScore(d, o.id, from.id));
          return { ...o, outcomes: outcomesOf(o).map((x) => ({ ...x, scores: { ...omit(x.scores, from.id), [into.id]: value(x) } })) };
        }),
        factors: d.factors
          .filter((f) => f !== from)
          .map((f) =>
            f === into
              ? {
                  ...f,
                  origin: either(f.origin, from.origin),
                  aliases: [...f.aliases, ...names(from)],
                  weight: Math.max(f.weight, from.weight),
                  weightOrigin: either(f.weightOrigin, from.weightOrigin),
                  // The reason belongs to the weight that is kept.
                  ...behindWeight(from.weight > f.weight ? from : f),
                  dealbreaker: f.dealbreaker || from.dealbreaker,
                  dealbreakerOrigin: either(f.dealbreakerOrigin, from.dealbreakerOrigin),
                  evidence: union(f.evidence, from.evidence),
                }
              : f,
          ),
        scores: moveScores(d.scores, "factorId", from.id, into.id),
      };
    }
    case "keep-apart":
      return e.a !== e.b && factor(e.a) && factor(e.b) && !areApart(d, e.a, e.b) ? { ...d, apart: [...(d.apart ?? []), [e.a, e.b]] } : d;
  }
}
