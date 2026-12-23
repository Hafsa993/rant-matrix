import type { Extraction } from "../server/extract.ts";
import type { Gold } from "./rants.ts";

export interface Tally { hit: number; total: number }
export interface Grade { kind: boolean; options: Tally; factors: Tally; musts: Tally; heavier: Tally; scores: Tally; ways: Tally; notes: string[] }

/** Compares one result with its answer key. Missing items count against every check that needs them. */
export function grade(gold: Gold, got: Extraction): Grade {
  const zero = () => ({ hit: 0, total: 0 });
  const g: Grade = { kind: got.kind === (gold.kind ?? "decision"), options: zero(), factors: zero(), musts: zero(), heavier: zero(), scores: zero(), ways: zero(), notes: [] };
  if (!g.kind) g.notes.push(`kind: got ${got.kind}`);
  const d = got.kind === "decision" ? got.decision : { options: [], factors: [], scores: [] };
  const mark = (t: Tally, ok: boolean, note: string) => { t.total++; if (ok) t.hit++; else g.notes.push(note); };

  // Each expected option needs its own match, so one option can't satisfy two.
  const used = new Set<string>();
  for (const re of gold.options ?? []) {
    const o = d.options.find((x) => re.test(x.name) && !used.has(x.id));
    if (o) used.add(o.id);
    mark(g.options, !!o, `missing option ${re.source}`);
  }
  for (const re of gold.notOptions ?? []) mark(g.options, !d.options.some((o) => re.test(o.name)), `unwanted option ${re.source}`);
  for (const re of gold.factors ?? []) mark(g.factors, d.factors.some((f) => re.test(f.name)), `missing factor ${re.source}`);
  for (const re of gold.musts ?? []) mark(g.musts, d.factors.some((f) => re.test(f.name) && f.dealbreaker), `not a must-have: ${re.source}`);
  if (got.kind === "decision" && !gold.musts)
    for (const f of d.factors) if (f.dealbreaker) mark(g.musts, false, `wrongly a must-have: ${f.name}`);
  for (const [a, b] of gold.heavier ?? []) {
    const w = (re: RegExp) => d.factors.find((f) => re.test(f.name))?.weight;
    const [x, y] = [w(a), w(b)];
    mark(g.heavier, x !== undefined && y !== undefined && x >= y, `weights: ${a.source.slice(0, 12)}=${x} vs ${b.source.slice(0, 12)}=${y}`);
  }
  for (const [o, f, want] of gold.scores ?? []) {
    const opt = d.options.find((x) => o.test(x.name));
    // Several factors can match a loose pattern; any correct one counts.
    const vals = d.factors.filter((x) => f.test(x.name)).map((x) => d.scores.find((s) => s.optionId === opt?.id && s.factorId === x.id)?.value ?? null);
    const ok = !!opt && vals.some((v) => (want === "unknown" ? v === null : v !== null && (want === "good" ? v >= 4 : v <= 2)));
    mark(g.scores, ok, `${opt?.name ?? o.source} / ${f.source.slice(0, 14)}: wanted ${want}, got ${vals.join(",") || "no such factor"}`);
  }
  for (const re of gold.ways ?? []) mark(g.ways, d.options.some((o) => re.test(o.name) && o.outcomes?.length), `should go several ways: ${re.source}`);
  for (const o of d.options) if (o.outcomes?.length && !gold.ways?.some((re) => re.test(o.name))) mark(g.ways, false, `wrongly goes several ways: ${o.name}`);
  return g;
}
