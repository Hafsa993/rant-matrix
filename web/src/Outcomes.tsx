import type { Edit } from "../../shared/edits.ts";
import { SCORE_WORDS } from "../../shared/explain.ts";
import { isSplit, MAX_OUTCOMES, outcomesOf, scoreIn } from "../../shared/outcomes.ts";
import type { RankedOption } from "../../shared/scoring.ts";
import type { Decision, Option, ScoreValue } from "../../shared/types.ts";
import { EditableText } from "./EditableText.tsx";
import { AddItem, Why, type Source } from "./Matrix.tsx";

type OnEdit = (e: Edit) => void;
const panel = (id: string) => `ways-${id}`;

/** Under an option's name: splits it, or jumps to where its outcomes are set. */
export function WaysButton({ option: o, onEdit }: { option: Option; onEdit: OnEdit }) {
  const n = outcomesOf(o).length;
  const go = () => requestAnimationFrame(() => document.getElementById(panel(o.id))?.scrollIntoView?.({ block: "center" }));
  return (
    <button className="quiet" aria-label={n ? `${n} ways ${o.name} could go` : `${o.name} could go different ways`} onClick={() => {
      if (!n) onEdit({ type: "split-option", id: o.id, outcomes: ["Goes well", "Goes badly"].map((name) => ({ id: crypto.randomUUID(), name })) });
      go();
    }}>{n ? <>{n} ways<span className="max-sm:hidden"> it could go</span></> : <>Could <span className="sm:hidden">vary?</span><span className="max-sm:hidden">go different ways?</span></>}</button>
  );
}

export function ScoreSelect({ label, value, onPick }: { label: string; value: ScoreValue | null; onPick: (v: ScoreValue | null) => void }) {
  return (
    <span className="grid grid-cols-[minmax(0,1fr)_7rem] items-center gap-3">
      {/* A shortcut for mouse and touch. Keyboards and screen readers use the list beside it, which does the same. */}
      <span aria-hidden className="pips flex gap-1" data-v={value ?? "?"}>
        {SCORE_WORDS.map((w, i) => <button key={w} type="button" tabIndex={-1} title={`${i + 1}, ${w}`} className="pip" data-on={value !== null && i < value} onClick={() => onPick((i + 1) as ScoreValue)} />)}
      </span>
      <select className="score h-8 cursor-pointer text-sm font-medium" data-v={value ?? "?"} aria-label={label} value={value ?? ""} onChange={(e) => onPick(e.target.value ? (Number(e.target.value) as ScoreValue) : null)}>
        <option value="">Unknown</option>
        {SCORE_WORDS.map((w, i) => <option key={w} value={i + 1}>{i + 1}, {w}</option>)}
      </select>
    </span>
  );
}

/** A score that depends on how the option turns out: one answer for each way. */
export function SplitScores({ option: o, factor: f, shared, onEdit }: { option: Option; factor: { id: string; name: string }; shared: ScoreValue | null; onEdit: OnEdit }) {
  return (
    <>
      {outcomesOf(o).map((x) => (
        <span key={x.id} className="mb-1 grid grid-cols-[minmax(0,5rem)_minmax(0,1fr)] items-center gap-3">
          <span className="text-sm break-words text-soft">{x.name}</span>
          <ScoreSelect label={`${o.name}, ${x.name}: ${f.name}`} value={scoreIn(x, f.id, shared)} onPick={(value) => onEdit({ type: "outcome-score", optionId: o.id, outcomeId: x.id, factorId: f.id, value })} />
        </span>
      ))}
      <button className="quiet" aria-label={`${f.name} is the same however ${o.name} goes`} onClick={() => onEdit({ type: "score", optionId: o.id, factorId: f.id, value: shared })}>same either way</button>
    </>
  );
}

/** How likely each outcome is, and what the option would be worth. */
export function Outcomes({ decision: d, ranked, onEdit, onShow }: { decision: Decision; ranked: RankedOption[]; onEdit: OnEdit; onShow: (s: Source) => void }) {
  const split = d.options.filter((o) => outcomesOf(o).length);
  if (!split.length) return null;
  return (
    <section aria-label="How it could turn out" className="mt-10 grid gap-8">
      <div>
        <h2 className="head">How it could turn out</h2>
        <p className="mt-1 max-w-prose text-sm text-soft">Say how likely each one is. The ranking uses the average, so look at the worst one too: could you live with it?</p>
      </div>
      {split.map((o) => {
        const outs = outcomesOf(o);
        const row = ranked.find((r) => r.optionId === o.id)!;
        const same = !d.factors.some((f) => isSplit(o, f.id));
        return (
          <div key={o.id} id={panel(o.id)} role="group" aria-label={`${o.name}, outcomes`}>
            <h3 className="font-display text-xl font-bold">{o.name}</h3>
            <ul className="mt-2 divide-y divide-line border-y border-line">
              {outs.map((x) => {
                const r = row.outcomes!.find((y) => y.id === x.id)!;
                return (
                  <li key={x.id} className="line grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                    <span>
                      <EditableText value={x.name} label={`Outcome name: ${x.name}`} onSave={(name) => onEdit({ type: "rename-outcome", optionId: o.id, id: x.id, name })} />
                      {(x.origin === "ai" || x.evidence.length > 0) && <span className="mr-3"><Why item={{ label: `${o.name}, ${x.name}`, evidence: x.evidence, origin: x.origin }} onShow={onShow} /></span>}
                      <button className="quiet on-row" aria-label={`Remove outcome ${x.name}`} onClick={() => onEdit({ type: "remove-outcome", optionId: o.id, id: x.id })}>Remove</button>
                    </span>
                    <span className="col-span-full row-start-2 flex items-center gap-3 sm:col-span-1 sm:row-start-auto">
                      <input
                        type="range" min={0} max={100} step={5} value={x.chance ?? 50} className={`weight min-w-0 flex-1 ${x.chance === null ? "opacity-40" : ""}`} style={{ "--at": `${x.chance ?? 50}%` } as React.CSSProperties}
                        aria-label={`Chance of ${x.name}, ${o.name}`} aria-valuetext={x.chance === null ? "not said" : `${x.chance}%`}
                        onChange={(e) => onEdit({ type: "chance", optionId: o.id, outcomeId: x.id, chance: Number(e.target.value) })}
                        // Clicking exactly where the unset slider already is changes nothing for the browser, but it is an answer.
                        onPointerUp={(e) => { if (x.chance === null) onEdit({ type: "chance", optionId: o.id, outcomeId: x.id, chance: Number(e.currentTarget.value) }); }}
                      />
                      <output className="w-20 text-right text-sm tabular-nums">{x.chance === null ? <span className="text-soft">not said</span> : `${x.chance}%`}</output>
                    </span>
                    <span className="text-right">
                      <span className="font-display text-2xl font-bold tabular-nums">{r.score === null ? "–" : r.score.toFixed(1)}</span>
                      {r.failed.length > 0 && <span className="block text-sm text-bad">fails {r.failed.join(", ")}</span>}
                    </span>
                  </li>
                );
              })}
            </ul>
            {same && <p className="mt-3 text-soft">These score the same so far. In the matrix, choose “depends” under a score that changes with how it goes.</p>}
            <div className="mt-3 flex flex-col items-start gap-x-6 gap-y-3 sm:flex-row sm:items-end">
              {outs.length < MAX_OUTCOMES && <div className="w-full max-w-sm"><AddItem label={`Another way ${o.name} could go`} hint="Another way it could go" onAdd={(name) => onEdit({ type: "add-outcome", optionId: o.id, id: crypto.randomUUID(), name })} /></div>}
              {outs.some((x) => x.chance !== null) && <button className="quiet" aria-label={`I don’t know how likely, ${o.name}`} onClick={() => onEdit({ type: "chance", optionId: o.id, outcomeId: outs[0]!.id, chance: null })}>I don’t know how likely</button>}
            </div>
          </div>
        );
      })}
    </section>
  );
}
