import { useState } from "react";
import type { Edit } from "../../shared/edits.ts";
import { scoreWord } from "../../shared/explain.ts";
import { suggestWeights, swings, type Pick, type Swing } from "../../shared/tradeoffs.ts";
import type { Decision, ScoreValue } from "../../shared/types.ts";

/** Either/or questions that suggest weights. Nothing changes until you accept. */
export function Tradeoffs({ decision: d, onEdit }: { decision: Decision; onEdit: (e: Edit) => void }) {
  const [chain, setChain] = useState<Swing[] | null>(null);
  const [picks, setPicks] = useState<(Pick | null)[]>([]);
  const close = () => { setChain(null); setPicks([]); };
  const available = swings(d);

  let body: React.ReactNode;
  if (!chain) {
    if (available.length < 2) return null;
    body = (
      <>
        <p className="mt-1 max-w-prose text-soft">It’s hard to say what “7 out of 10” means. Answer a few either/or questions about your real options and get weights that match.</p>
        <button className="btn mt-4" onClick={() => setChain(available)}>Ask me {available.length - 1 === 1 ? "a question" : `${available.length - 1} questions`}</button>
      </>
    );
  } else if (picks.length < chain.length - 1) {
    const [a, b] = [chain[picks.length]!, chain[picks.length + 1]!];
    const pick = (p: Pick | null) => setPicks([...picks, p]);
    body = (
      <>
        <p className="mt-1 text-soft" role="status">Question {picks.length + 1} of {chain.length - 1}. If everything else were the same, which would you take?</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Bundle label="A" good={a} poor={b} onPick={() => pick("first")} />
          <Bundle label="B" good={b} poor={a} onPick={() => pick("second")} />
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <button className="btn" onClick={() => pick("same")}>No preference</button>
          <button className="quiet" onClick={() => pick(null)}>Skip</button>
          <button className="quiet" onClick={close}>Stop</button>
        </div>
      </>
    );
  } else {
    const { weights, exact } = suggestWeights(chain, picks);
    const changed = weights.filter((w) => w.from !== w.to);
    body = (
      <div role="status">
        {!picks.some(Boolean) ? <p className="mt-1">You skipped every question, so there’s nothing to suggest.</p>
          : !changed.length ? <p className="mt-1">Your weights already match your answers.</p>
          : (
            <>
              <p className="mt-1">{exact ? "These weights match your answers:" : "No weights from 1 to 10 fit every answer. These come closest:"}</p>
              <ul className="mt-3 grid max-w-xs gap-1">
                {changed.map((w) => <li key={w.factorId} className="flex justify-between gap-4 font-display text-lg"><span>{w.name}</span><span className="tabular-nums"><span className="text-soft">{w.from} to</span> <strong>{w.to}</strong></span></li>)}
              </ul>
            </>
          )}
        <div className="mt-4 flex flex-wrap gap-3">
          {changed.length > 0 && <button className="btn-main" onClick={() => { for (const w of changed) onEdit({ type: "weight", factorId: w.factorId, weight: w.to }); close(); }}>Use these weights</button>}
          <button className="btn" onClick={close}>{changed.length ? "Keep mine" : "Done"}</button>
        </div>
      </div>
    );
  }
  return (
    <section aria-label="Check your weights" className="border-t border-ink pt-8">
      <h2 className="head">Check your weights</h2>
      {body}
    </section>
  );
}

function Bundle({ label, good, poor, onPick }: { label: string; good: Swing; poor: Swing; onPick: () => void }) {
  const line = (s: Swing, end: Swing["best"]) => (
    <span className="block"><span className="font-display text-xl font-semibold">{s.name}: {scoreWord(end.value as ScoreValue)}</span> <span className="block text-sm text-soft">like “{end.option}”</span></span>
  );
  return (
    <button className="grid cursor-pointer gap-3 rounded-[3px] border border-ink p-5 text-left hover:bg-wash" onClick={onPick}>
      <span className="sr-only">Take {label}. </span>
      {line(good, good.best)}
      {line(poor, poor.worst)}
    </button>
  );
}
