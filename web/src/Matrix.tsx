import { useMemo, useState } from "react";
import type { Edit } from "../../shared/edits.ts";
import { tippingText, verdict } from "../../shared/explain.ts";
import { drivers, rank, tippingPoints } from "../../shared/scoring.ts";
import type { Decision, Origin, ScoreValue } from "../../shared/types.ts";
import { EditableText } from "./EditableText.tsx";

const SCORE_WORDS = ["very bad", "bad", "okay", "good", "very good"];

interface Source { label: string; evidence: number[]; origin: Origin }
interface Props { decision: Decision; onEdit: (e: Edit) => void }

export function Matrix({ decision: d, onEdit }: Props) {
  const [source, setSource] = useState<Source | null>(null);
  const ranking = useMemo(() => rank(d), [d]);
  const tips = useMemo(() => tippingPoints(d), [d]);
  const why = useMemo(() => drivers(d), [d]);
  const { headline, detail } = verdict(ranking);

  return (
    <main className="mx-auto grid max-w-6xl gap-5 p-4 sm:p-8">
      <EditableText value={d.title} label="Decision title" onSave={(title) => onEdit({ type: "title", title })} className="text-lg font-semibold" />

      <section className="panel grid gap-6 md:grid-cols-2" aria-label="Result">
        <div aria-live="polite">
          <h1 className="text-3xl leading-tight font-bold text-balance">{headline}</h1>
          <p className="mt-2 text-soft">{detail}</p>
        </div>
        <ol className="grid content-start gap-3" aria-label="Ranking">
          {ranking.ranked.map((r) => <RankRow key={r.optionId} row={r} />)}
        </ol>
      </section>

      <section className="panel overflow-x-auto p-0!" aria-label="Decision matrix">
        <table className="w-full min-w-[640px] border-collapse text-left">
          <thead>
            <tr className="border-b border-line align-bottom">
              <th scope="col" className="w-72 p-3 text-sm font-medium text-soft">What matters, and how much</th>
              {d.options.map((o) => (
                <th key={o.id} scope="col" className="min-w-36 p-3">
                  <EditableText value={o.name} label={`Option name: ${o.name}`} onSave={(name) => onEdit({ type: "rename-option", id: o.id, name })} className="font-semibold" />
                  <span className="flex gap-3 px-1 font-normal">
                    <Why item={{ label: o.name, ...o }} onShow={setSource} />
                    <button className="link" aria-label={`Remove option ${o.name}`} onClick={() => onEdit({ type: "remove-option", id: o.id })}>Remove</button>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {d.factors.map((f) => (
              <tr key={f.id} className="border-b border-line align-top last:border-0">
                <th scope="row" className="p-3 font-normal">
                  <EditableText value={f.name} label={`Factor name: ${f.name}`} onSave={(name) => onEdit({ type: "rename-factor", id: f.id, name })} className="font-semibold" />
                  <span className="mt-1 flex items-center gap-2 px-1">
                    <input
                      type="range" min={0} max={10} step={1} value={f.weight} className="min-w-0 flex-1"
                      aria-label={`Weight of ${f.name}`}
                      onChange={(e) => onEdit({ type: "weight", factorId: f.id, weight: Number(e.target.value) })}
                    />
                    <output className="w-6 text-right font-semibold tabular-nums">{f.weight}</output>
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-3 px-1 text-sm">
                    <label className="flex cursor-pointer items-center gap-1.5">
                      <input type="checkbox" checked={f.dealbreaker} aria-label={`${f.name} is a must-have`} onChange={(e) => onEdit({ type: "dealbreaker", factorId: f.id, on: e.target.checked })} />
                      Must-have
                    </label>
                    <Why item={{ label: f.name, ...f }} onShow={setSource} />
                    <button className="link" aria-label={`Remove factor ${f.name}`} onClick={() => onEdit({ type: "remove-factor", id: f.id })}>Remove</button>
                  </span>
                </th>
                {d.options.map((o) => {
                  const s = d.scores.find((x) => x.optionId === o.id && x.factorId === f.id);
                  const v = s?.value ?? null;
                  return (
                    <td key={o.id} className="p-3">
                      <select
                        className="score w-full cursor-pointer rounded-md px-2 py-2 font-medium" data-v={v ?? "?"}
                        aria-label={`${o.name}: ${f.name}`} value={v ?? ""}
                        onChange={(e) => onEdit({ type: "score", optionId: o.id, factorId: f.id, value: e.target.value ? (Number(e.target.value) as ScoreValue) : null })}
                      >
                        <option value="">Unknown</option>
                        {SCORE_WORDS.map((w, i) => <option key={w} value={i + 1}>{i + 1}, {w}</option>)}
                      </select>
                      {s && v !== null && <span className="mt-1 block px-1"><Why item={{ label: `${o.name}, ${f.name}`, ...s }} onShow={setSource} /></span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="grid gap-3 sm:grid-cols-2">
        <AddItem label="Add an option" onAdd={(name) => onEdit({ type: "add-option", id: crypto.randomUUID(), name })} />
        <AddItem label="Add a factor" onAdd={(name) => onEdit({ type: "add-factor", id: crypto.randomUUID(), name })} />
      </div>

      <div className="grid items-start gap-5 md:grid-cols-2">
        <section className="panel" aria-label="What would change it">
          <h2 className="font-semibold">What would change it</h2>
          {tips.length ? (
            <ul className="mt-2 grid gap-1.5">
              {tips.map((t) => <li key={t.factorId + t.direction}>{tippingText(t)} <span className="text-soft">(now {t.from})</span></li>)}
            </ul>
          ) : (
            <p className="mt-2 text-soft">{ranking.gap ? "No single slider changes the winner." : "Nothing to show until one option is ahead."}</p>
          )}
          {why.length > 0 && ranking.gap! > 0 && (
            <>
              <h2 className="mt-5 font-semibold">{ranking.leader!.name} against {ranking.runnerUp!.name}</h2>
              <ul className="mt-2 grid gap-1.5" aria-label="Drivers">
                {why.map((x) => (
                  <li key={x.factorId} className="flex justify-between gap-4">
                    <span>{x.factorName}</span>
                    <span className="tabular-nums text-soft">{x.points > 0 ? ranking.leader!.name : ranking.runnerUp!.name} +{Math.abs(x.points).toFixed(2)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <section className="panel" aria-label="Your words">
          <h2 className="font-semibold">Your words</h2>
          <p className="mt-1 text-sm text-soft" aria-live="polite">{sourceText(source)}</p>
          <p className="mt-3 leading-relaxed whitespace-pre-wrap">
            {d.sentences.map((s, i) => <span key={i}>{source?.evidence.includes(i) ? <mark>{s}</mark> : s} </span>)}
          </p>
        </section>
      </div>
    </main>
  );
}

function sourceText(s: Source | null) {
  if (!s) return "Choose “why” on anything to see what it came from.";
  if (s.evidence.length) return `Behind “${s.label}”:`;
  return s.origin === "user" ? `You set “${s.label}” yourself.` : `“${s.label}” is a guess. You didn’t say it directly.`;
}

function Why({ item, onShow }: { item: Source; onShow: (s: Source) => void }) {
  const guess = item.origin === "ai" && item.evidence.length === 0;
  return (
    <button className="link" aria-label={`Why: ${item.label}`} onClick={() => onShow({ label: item.label, evidence: item.evidence, origin: item.origin })}>
      {guess ? "guess" : "why"}
    </button>
  );
}

function RankRow({ row }: { row: ReturnType<typeof rank>["ranked"][number] }) {
  const out = row.failed.length > 0;
  const pct = (n: number) => `${((n - 1) / 4) * 100}%`;
  return (
    <li className={out ? "opacity-70" : ""}>
      <span className="flex justify-between gap-3">
        <span className={out ? "line-through" : "font-semibold"}>{row.name}</span>
        <span className="tabular-nums">{row.score === null ? "–" : row.score.toFixed(1)}</span>
      </span>
      {row.score !== null && (
        <span className="relative mt-1 block h-2 rounded-full bg-bg" aria-hidden>
          <span className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: pct(row.score) }} />
          {row.high! - row.low! > 0.01 && (
            <span className="absolute -inset-y-1 rounded border border-ink/60" style={{ left: pct(row.low!), width: `${((row.high! - row.low!) / 4) * 100}%` }} />
          )}
        </span>
      )}
      <span className="mt-1 block text-sm text-soft">
        {out ? <span className="text-bad">Ruled out: {row.failed.join(", ")}</span>
          : row.score !== null && row.high! - row.low! > 0.01 ? `Could be ${row.low!.toFixed(1)} to ${row.high!.toFixed(1)} once unknowns are filled in` : null}
      </span>
    </li>
  );
}

export function AddItem({ label, onAdd }: { label: string; onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onAdd(name); setName(""); } }}>
      <input className="field" aria-label={label} placeholder={label} value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn" disabled={!name.trim()}>Add</button>
    </form>
  );
}
