import { MAX_WEIGHT } from "./scoring.ts";
import type { Decision, Factor, Option, Score, ScoreValue } from "./types.ts";

export type Edit =
  | { type: "title"; title: string }
  | { type: "reviewed" }
  | { type: "gut"; optionId: string | null }
  | { type: "weight"; factorId: string; weight: number }
  | { type: "dealbreaker"; factorId: string; on: boolean }
  | { type: "score"; optionId: string; factorId: string; value: ScoreValue | null }
  | { type: "rename-option"; id: string; name: string }
  | { type: "rename-factor"; id: string; name: string }
  | { type: "add-option"; id: string; name: string }
  | { type: "add-factor"; id: string; name: string }
  | { type: "remove-option"; id: string }
  | { type: "remove-factor"; id: string }
  | { type: "merge-options"; from: string; into: string }
  | { type: "merge-factors"; from: string; into: string };

export const clampWeight = (n: number) =>
  Number.isFinite(n) ? Math.min(MAX_WEIGHT, Math.max(0, Math.round(n))) : 0;

const names = (x: { name: string; aliases: string[] }) => [x.name, ...x.aliases];
const union = (a: number[], b: number[]) => [...new Set([...a, ...b])].sort((x, y) => x - y);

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
      return title && title !== d.title ? { ...d, title } : d;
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
      const next: Score = { optionId: e.optionId, factorId: e.factorId, value: e.value, origin: "user", evidence: [] };
      const at = d.scores.findIndex((s) => s.optionId === e.optionId && s.factorId === e.factorId);
      if (at < 0) return { ...d, scores: [...d.scores, next] };
      next.evidence = d.scores[at]!.evidence;
      return { ...d, scores: d.scores.with(at, next) };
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
        ? { ...d, removed: [...d.removed, ...names(factor(e.id)!)], factors: d.factors.filter((f) => f.id !== e.id), scores: d.scores.filter((s) => s.factorId !== e.id) }
        : d;
    case "merge-options": {
      const from = option(e.from);
      const into = option(e.into);
      if (!from || !into || from === into) return d;
      return {
        ...d,
        ...(d.gut === from.id ? { gut: into.id } : {}),
        options: d.options
          .filter((o) => o !== from)
          .map((o) => (o === into ? { ...o, aliases: [...o.aliases, ...names(from)], evidence: union(o.evidence, from.evidence) } : o)),
        scores: moveScores(d.scores, "optionId", from.id, into.id),
      };
    }
    case "merge-factors": {
      const from = factor(e.from);
      const into = factor(e.into);
      if (!from || !into || from === into) return d;
      return {
        ...d,
        factors: d.factors
          .filter((f) => f !== from)
          .map((f) =>
            f === into
              ? {
                  ...f,
                  aliases: [...f.aliases, ...names(from)],
                  weight: Math.max(f.weight, from.weight),
                  dealbreaker: f.dealbreaker || from.dealbreaker,
                  evidence: union(f.evidence, from.evidence),
                }
              : f,
          ),
        scores: moveScores(d.scores, "factorId", from.id, into.id),
      };
    }
  }
}
