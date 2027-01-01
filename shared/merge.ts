import { behindWeight, withoutGut } from "./edits.ts";
import type { Decision, Factor, Option, Outcome, Score } from "./types.ts";

const key = (s: string) => s.trim().toLowerCase();
const names = (x: { name: string; aliases: string[] }) => [x.name, ...x.aliases].map(key);
const unique = (ns: number[]) => [...new Set(ns)].sort((a, b) => a - b);

/**
 * Combines a fresh AI result with the decision you already have. Anything you added,
 * renamed, set or removed is kept; everything else is replaced by the new result.
 */
export function mergeRerun(old: Decision, fresh: Decision): Decision {
  // The rant may have changed, so old sentence numbers are looked up again by their text.
  const remap = (evidence: number[]) =>
    unique(evidence.map((n) => fresh.sentences.indexOf(old.sentences[n] ?? "")).filter((n) => n >= 0));
  /** After a join, several new items can belong to one of yours. */
  const evidenceOf = (o: Option | Factor, ns: (Option | Factor)[]) => (ns.length ? unique(ns.flatMap((n) => n.evidence)) : remap(o.evidence));
  const removed = new Set(old.removed.map(key));
  const idMap = new Map<string, string>();

  function combine<T extends Option | Factor>(olds: T[], news: T[], keepFrom: (o: T, ns: T[]) => T, isYours: (o: T) => boolean): T[] {
    const left = [...news];
    const out: T[] = [];
    for (const o of olds) {
      const matches = left.filter((n) => names(o).includes(key(n.name)));
      for (const m of matches) { idMap.set(m.id, o.id); left.splice(left.indexOf(m), 1); }
      if (matches.length || isYours(o)) out.push(keepFrom(o, matches));
    }
    // Only now, so something you removed and added back is still recognised.
    return [...out, ...left.filter((n) => !removed.has(key(n.name)))];
  }
  const yourScore = (s: Score) => s.origin === "user";
  /** You changed how it could turn out, or said it can only go one way. */
  const yourSplit = (o: Option) => !!o.outcomes && (!o.outcomes.length || o.outcomes.some((x) => x.origin === "user"));

  const options = combine<Option>(
    old.options, fresh.options,
    (o, ns) => {
      const { outcomes: before, ...rest } = o;
      const n = ns.find((x) => x.outcomes) ?? ns[0];
      // As when you join them: a score known for an earlier one wins over these outcomes.
      const earlier = ns.slice(0, n && ns.indexOf(n)).map((x) => x.id);
      const known = (id: string) => fresh.scores.some((s) => s.factorId === id && s.value !== null && earlier.includes(s.optionId));
      const kept = yourSplit(o) || !n ? before?.map((x) => ({ ...x, evidence: remap(x.evidence) })) : n.outcomes?.map((x) => ({ ...x, scores: Object.fromEntries(Object.entries(x.scores).filter(([id]) => !known(id))) }));
      return { ...rest, evidence: evidenceOf(o, ns), ...(kept && { outcomes: kept }) };
    },
    (o) => o.origin === "user" || yourSplit(o) || old.scores.some((s) => yourScore(s) && s.optionId === o.id),
  );
  const factors = combine<Factor>(
    old.factors, fresh.factors,
    // The heaviest one gives the weight, so it gives the reason and notes too.
    (o, ns, n = ns.toSorted((a, b) => b.weight - a.weight)[0]) => ({
      ...o,
      evidence: evidenceOf(o, ns),
      ...behindWeight(n ?? o),
      weight: o.weightOrigin === "user" || !n ? o.weight : n.weight,
      dealbreaker: o.dealbreakerOrigin === "user" || !n ? o.dealbreaker : ns.some((x) => x.dealbreaker),
    }),
    (o) => o.origin === "user" || o.weightOrigin === "user" || o.dealbreakerOrigin === "user" || old.scores.some((s) => yourScore(s) && s.factorId === o.id)
      || old.options.some((x) => yourSplit(x) && x.outcomes!.some((y) => Object.hasOwn(y.scores, o.id))),
  );

  const cells = new Map<string, Score>();
  const put = (s: Score) => cells.set(`${s.optionId}|${s.factorId}`, s);
  // First match wins when two new items map onto one of yours, unless the first was unknown.
  for (const s of fresh.scores) {
    const moved = { ...s, optionId: idMap.get(s.optionId) ?? s.optionId, factorId: idMap.get(s.factorId) ?? s.factorId };
    const there = cells.get(`${moved.optionId}|${moved.factorId}`);
    if (!there || there.value === null) put(moved);
  }
  for (const s of old.scores) if (yourScore(s)) put({ ...s, evidence: remap(s.evidence) });
  const has = (xs: { id: string }[], id: string) => xs.some((x) => x.id === id);

  // Outcomes follow their factors to the ids you already have. A score you set for the whole option beats a new split.
  const set = new Set(old.scores.filter(yourScore).map((s) => `${s.optionId}|${s.factorId}`));
  const moved = options.map((o): Option => {
    if (!o.outcomes?.length) return o;
    const mine = yourSplit(o);
    return { ...o, outcomes: o.outcomes.map((x) => ({
      ...x,
      // When two factors became one, the first known score counts, as above.
      scores: Object.entries(x.scores)
        .map(([id, v]) => [idMap.get(id) ?? id, v] as const)
        .filter(([id]) => has(factors, id) && (mine || !set.has(`${o.id}|${id}`)))
        .reduce<Outcome["scores"]>((all, [id, v]) => ((all[id] ?? null) === null ? { ...all, [id]: v } : all), {}),
    })) };
  });

  const kept = old.gut && !has(options, old.gut) ? withoutGut(old, old.gut) : old;
  return {
    ...kept,
    ...(old.titleOrigin === "ai" && { title: fresh.title }),
    sentences: fresh.sentences,
    warnings: fresh.warnings,
    reviewed: false,
    options: moved,
    factors,
    scores: [...cells.values()].filter((s) => has(options, s.optionId) && has(factors, s.factorId)),
  };
}
