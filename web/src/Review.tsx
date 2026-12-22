import type { Edit } from "../../shared/edits.ts";
import type { Decision, Factor, Option } from "../../shared/types.ts";
import { EditableText } from "./EditableText.tsx";
import { AddItem } from "./Matrix.tsx";

interface Props { decision: Decision; onEdit: (e: Edit) => void }

/** Lets you correct what the AI heard before it affects the result. */
export function Review({ decision: d, onEdit }: Props) {
  return (
    <main className="mx-auto grid max-w-3xl gap-6 p-4 sm:p-8">
      <div>
        <h1 className="text-2xl font-bold">Did I hear that right?</h1>
        <p className="mt-1 text-soft">Rename, join or remove anything that’s off.</p>
      </div>
      {d.warnings.map((w) => <p key={w} className="panel text-bad" role="status">{w}</p>)}
      <EditableText value={d.title} label="Decision title" onSave={(title) => onEdit({ type: "title", title })} className="text-lg font-semibold" />
      <Items kind="option" title="You’re choosing between" items={d.options} d={d} onEdit={onEdit} />
      <Items kind="factor" title="What matters to you" items={d.factors} d={d} onEdit={onEdit} />
      <button className="btn-main justify-self-start" onClick={() => onEdit({ type: "reviewed" })}>Looks right, show the matrix</button>
    </main>
  );
}

function Items({ kind, title, items, d, onEdit }: { kind: "option" | "factor"; title: string; items: (Option | Factor)[]; d: Decision; onEdit: Props["onEdit"] }) {
  const plural = kind === "option" ? "options" : "factors";
  return (
    <section aria-label={title}>
      <h2 className="mb-2 font-semibold">{title}</h2>
      <ul className="panel divide-y divide-line p-0!">
        {items.map((x) => (
          <li key={x.id} className="px-4 py-3">
            <EditableText value={x.name} label={`${kind === "option" ? "Option" : "Factor"} name: ${x.name}`} onSave={(name) => onEdit({ type: `rename-${kind}`, id: x.id, name })} className="font-semibold" />
            <p className="mt-1 px-1 text-sm text-soft">
              {x.evidence.length ? `“${x.evidence.map((n) => d.sentences[n]).join(" … ")}”` : x.origin === "user" ? "Added by you" : "A guess. You didn’t say this directly."}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 px-1 text-sm">
              {"dealbreaker" in x && (
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input type="checkbox" checked={x.dealbreaker} aria-label={`${x.name} is a must-have`} onChange={(e) => onEdit({ type: "dealbreaker", factorId: x.id, on: e.target.checked })} />
                  Must-have: rule out options that fail this
                </label>
              )}
              {items.length > 1 && (
                <select className="field w-auto! py-0.5!" aria-label={`Same thing as ${x.name}`} value="" onChange={(e) => onEdit({ type: `merge-${plural}`, from: x.id, into: e.target.value })}>
                  <option value="">Same as…</option>
                  {items.filter((y) => y !== x).map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
                </select>
              )}
              <button className="link" aria-label={`Remove ${kind} ${x.name}`} onClick={() => onEdit({ type: `remove-${kind}`, id: x.id })}>Remove</button>
            </div>
          </li>
        ))}
        {!items.length && <li className="px-4 py-3 text-soft">Nothing here yet.</li>}
      </ul>
      <div className="mt-3"><AddItem label={`Add ${kind === "option" ? "an option" : "a factor"}`} onAdd={(name) => onEdit({ type: `add-${kind}`, id: crypto.randomUUID(), name })} /></div>
    </section>
  );
}
