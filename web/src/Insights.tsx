import type { Edit } from "../../shared/edits.ts";
import { SCORE_WORDS } from "../../shared/explain.ts";
import { chanceText, chanceTippingPoints, howSolid, openQuestions, questionText, sameForAll, shareText } from "../../shared/insight.ts";
import type { Ranking } from "../../shared/scoring.ts";
import type { Decision, ScoreValue } from "../../shared/types.ts";
import { useMemo } from "react";

const list = (names: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(names);

/** Which gaps matter, and how easily the result would change. */
export function Insights({ decision: d, ranking, onEdit }: { decision: Decision; ranking: Ranking; onEdit: (e: Edit) => void }) {
  const questions = useMemo(() => openQuestions(d), [d]);
  const solid = useMemo(() => (ranking.leader && ranking.status !== "one-left" ? howSolid(d) : []), [d, ranking]);
  const same = useMemo(() => sameForAll(d), [d]);
  const chances = useMemo(() => chanceTippingPoints(d).filter((p) => p.now === null), [d]);
  const asked = questions.slice(0, 3);
  if (!asked.length && !chances.length && !solid.length) return null;
  return (
    <div className="grid items-start gap-x-16 gap-y-10 border-t border-ink pt-8 md:grid-cols-2">
      {asked.length + chances.length > 0 && (
        <section aria-label="Worth finding out">
          <h2 className="head">Worth finding out</h2>
          <p className="mt-1 text-sm text-soft">These gaps could change the winner. Fill one in when you know.</p>
          <ul className="mt-3 divide-y divide-line">
            {chances.map((p) => (
              <li key={p.outcomeId} className="grid grid-cols-[minmax(0,1fr)_9rem] items-center gap-4 py-3">
                <span><strong className="font-semibold">{p.option}: how likely is “{p.outcome}”?</strong><span className="block text-soft">{chanceText(p)}.</span></span>
                <select
                  className="score h-11 w-full cursor-pointer rounded-[2px] px-3" data-v="?" aria-label={`Answer: how likely is ${p.outcome}, ${p.option}`} value=""
                  onChange={(e) => onEdit({ type: "chance", optionId: p.optionId, outcomeId: p.outcomeId, chance: Number(e.target.value) })}
                >
                  <option value="">Not said</option>
                  {[10, 20, 30, 40, 50, 60, 70, 80, 90].map((c) => <option key={c} value={c}>{c}%</option>)}
                </select>
              </li>
            ))}
            {asked.map((q) => (
              <li key={`${q.optionId}|${q.outcome?.id}|${q.factorId}`} className="grid grid-cols-[minmax(0,1fr)_9rem] items-center gap-4 py-3">
                <span><strong className="font-semibold">{q.option}{q.outcome && `, ${q.outcome.name}`}: {q.factor}</strong><span className="block text-soft">{questionText(q)}</span></span>
                <select
                  className="score h-11 w-full cursor-pointer rounded-[2px] px-3" data-v="?" aria-label={`Answer: ${q.option}, ${q.outcome ? `${q.outcome.name}, ` : ""}${q.factor}`} value=""
                  onChange={(e) => {
                    const value = Number(e.target.value) as ScoreValue;
                    onEdit(q.outcome ? { type: "outcome-score", optionId: q.optionId, outcomeId: q.outcome.id, factorId: q.factorId, value } : { type: "score", optionId: q.optionId, factorId: q.factorId, value });
                  }}
                >
                  <option value="">Unknown</option>
                  {SCORE_WORDS.map((w, i) => <option key={w} value={i + 1}>{i + 1}, {w}</option>)}
                </select>
              </li>
            ))}
          </ul>
        </section>
      )}
      {solid.length > 0 && (
        <section aria-label="How solid is this">
          <h2 className="head">How solid is this?</h2>
          <p className="mt-1 text-sm text-soft">Who wins when your weights and scores are nudged a little and the unknowns are filled in at random. It shows how easily the result changes, not how happy you’d be.</p>
          <ul className="mt-3 grid gap-2">
            {solid.map((s) => (
              <li key={s.optionId} className="grid grid-cols-[9rem_minmax(0,1fr)] items-center gap-4">
                <span>{s.name}</span>
                <span className="flex items-center gap-3 text-sm">
                  <span aria-hidden className={`grow-bar h-4 shrink-0 ${s.optionId === ranking.leader?.optionId ? "bg-mark" : "bg-bar"}`} style={{ width: `${45 * s.share}%` }} />
                  <span>{shareText(s.share)}</span>
                </span>
              </li>
            ))}
          </ul>
          {same.length > 0 && <p className="mt-4 text-sm text-soft">{list(same)} {same.length > 1 ? "score" : "scores"} the same for every option, so {same.length > 1 ? "they don’t" : "it doesn’t"} affect who’s ahead.</p>}
        </section>
      )}
    </div>
  );
}
