import { useState } from "react";
import type { Edit } from "../../shared/edits.ts";
import type { Decision, Factor, Option } from "../../shared/types.ts";
import { EditableText } from "./EditableText.tsx";
import { GutCheck } from "./GutCheck.tsx";
import { AddItem } from "./Matrix.tsx";

interface Props { decision: Decision; onEdit: (e: Edit) => void }

/** Lets you correct what the AI heard before it affects the result. */
export function Review({ decision: d, onEdit }: Props) {
  const [gut, setGut] = useState(false);
  // After re-reading a rant the first answer still stands, so it isn't asked twice.
  const askGut = d.options.length > 1 && d.factors.length > 0 && d.gut === undefined;
  if (gut && askGut) return <GutCheck decision={d} onEdit={onEdit} />;
  return (
    <main className="page grid gap-8 pt-6 pb-16">
      <div>
        <h1 className="title">Did I hear that right?</h1>
        <p className="mt-3 text-lg text-soft">Rename, join or remove anything that’s off.</p>
      </div>
      {d.warnings.map((w) => <p key={w} className="note text-bad" role="status">{w}</p>)}
      <EditableText value={d.title} label="Decision title" onSave={(title) => onEdit({ type: "title", title })} className="head" />
      <div className="grid items-start gap-x-16 gap-y-10 lg:grid-cols-2">
        <Items kind="option" title="You’re choosing between" items={d.options} d={d} onEdit={onEdit} />
        <Items kind="factor" title="What matters to you" items={d.factors} d={d} onEdit={onEdit} />
      </div>
      <button className="btn-main justify-self-start" onClick={() => (askGut ? setGut(true) : onEdit({ type: "reviewed" }))}>Looks right, {askGut ? "carry on" : "show the matrix"}</button>
    </main>
  );
}

function Items({ kind, title, items, d, onEdit }: { kind: "option" | "factor"; title: string; items: (Option | Factor)[]; d: Decision; onEdit: Props["onEdit"] }) {
  const plural = kind === "option" ? "options" : "factors";
  return (
    <section aria-label={title}>
      <h2 className="head mb-3">{title}</h2>
      <ul className="divide-y divide-line border-t-2 border-ink">
        {items.map((x, i) => (
          <li key={x.id} data-f={kind === "factor" ? i : undefined} className={`line py-4 ${kind === "factor" ? "border-l-8 border-l-f pl-4" : ""}`}>
            <EditableText value={x.name} label={`${kind === "option" ? "Option" : "Factor"} name: ${x.name}`} onSave={(name) => onEdit({ type: `rename-${kind}`, id: x.id, name })} className="font-display text-2xl font-bold" />
            <p className="mt-1 text-soft">
              {x.evidence.length ? <mark>{`“${x.evidence.map((n) => d.sentences[n]).join(" … ")}”`}</mark> : x.origin === "user" ? "Added by you" : "A guess. You didn’t say this directly."}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              {"dealbreaker" in x && (
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={x.dealbreaker} aria-label={`${x.name} is a must-have`} onChange={(e) => onEdit({ type: "dealbreaker", factorId: x.id, on: e.target.checked })} />
                  Must-have: rule out options that fail this
                </label>
              )}
              {items.length > 1 && (
                <select className="-ml-1 min-h-8 cursor-pointer bg-transparent text-soft hover:text-ink [&>option]:bg-bg [&>option]:text-ink" aria-label={`Same thing as ${x.name}`} value="" onChange={(e) => onEdit({ type: `merge-${plural}`, from: x.id, into: e.target.value })}>
                  <option value="">Same as…</option>
                  {items.filter((y) => y !== x).map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
                </select>
              )}
              <button className="quiet" aria-label={`Remove ${kind} ${x.name}`} onClick={() => onEdit({ type: `remove-${kind}`, id: x.id })}>Remove</button>
            </div>
          </li>
        ))}
        {!items.length && <li className="py-4 text-soft">Nothing here yet.</li>}
      </ul>
      <div className="mt-3"><AddItem label={`Add ${kind === "option" ? "an option" : "a factor"}`} onAdd={(name) => onEdit({ type: `add-${kind}`, id: crypto.randomUUID(), name })} /></div>
    </section>
  );
}
