import { useEffect } from "react";
import type { Edit } from "../../shared/edits.ts";
import type { Decision } from "../../shared/types.ts";

/** Asked before the result is shown, because afterwards it's hard to be honest about it. */
export function GutCheck({ decision: d, onEdit }: { decision: Decision; onEdit: (e: Edit) => void }) {
  useEffect(() => { window.scrollTo?.(0, 0); }, []);
  const answer = (optionId: string | null) => { onEdit({ type: "gut", optionId }); onEdit({ type: "reviewed" }); };
  return (
    <main className="page pt-6 pb-16">
      <h1 className="title">Before you see the result: which one are you hoping for?</h1>
      <p className="mt-3 max-w-[40rem] text-lg text-soft">Go with your first instinct. If the matrix disagrees, that’s a clue something is missing.</p>
      <ul className="mt-10 flex flex-wrap items-stretch gap-4 border-b-2 border-ink">
        {d.options.map((o) => (
          <li key={o.id} className="min-w-40 flex-1"><button className="flex h-full min-h-56 w-full cursor-pointer items-end justify-center rounded-t-[4px] bg-sky p-5 text-center font-display text-2xl leading-tight font-bold hover:bg-ink hover:text-bg" onClick={() => answer(o.id)}>{o.name}</button></li>
        ))}
      </ul>
      <button className="btn mt-6" onClick={() => answer(null)}>I don’t know</button>
    </main>
  );
}
