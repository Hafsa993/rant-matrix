import { useMemo, useRef, useState } from "react";
import { MAX_NAME_CHARS, type Edit } from "../../shared/edits.ts";
import { aiSide, tippingText, verdict } from "../../shared/explain.ts";
import { chanceText, chanceTippingPoints, countedTwice, gutText } from "../../shared/insight.ts";
import { isSplit, outcomesOf } from "../../shared/outcomes.ts";
import { drivers, parts, rank, tippingPoints, type Part, type RankedOption } from "../../shared/scoring.ts";
import type { Decision, Origin } from "../../shared/types.ts";
import { Chat, RECOMMEND, type ChatControls } from "./Chat.tsx";
import { EditableText } from "./EditableText.tsx";
import { Insights } from "./Insights.tsx";
import { Outcomes, ScoreSelect, SplitScores, WaysButton } from "./Outcomes.tsx";
import { Tradeoffs } from "./Tradeoffs.tsx";

export interface Source { label: string; evidence: number[]; origin: Origin; /** Set when this is about a factor, or with an option, about a score. */ factorId?: string; optionId?: string }
interface Props { decision: Decision; onEdit: (e: Edit) => void; chat?: ChatControls }

export function Matrix({ decision: d, onEdit, chat }: Props) {
  const [source, setSource] = useState<Source | null>(null);
  const words = useRef<HTMLElement>(null);
  const asked = useRef<Element | null>(null);
  const ranking = useMemo(() => rank(d), [d]);
  const tips = useMemo(() => tippingPoints(d), [d]);
  const chanceTips = useMemo(() => chanceTippingPoints(d), [d]);
  const why = useMemo(() => drivers(d), [d]);
  const { headline, detail } = verdict(ranking);
  const gut = useMemo(() => gutText(d), [d]);
  const twice = useMemo(() => countedTwice(d)[0], [d]);
  // Looked up again each time, because you may change the score while it is open.
  const ai = source?.factorId ? aiSide(d, source.factorId, source.optionId) : null;
  const shown = source && source.optionId ? d.scores.find((x) => x.optionId === source.optionId && x.factorId === source.factorId) : undefined;
  const talk = () => {
    if (!chat!.view.messages.length && !chat!.busy) void chat!.send(RECOMMEND);
    requestAnimationFrame(() => document.getElementById("talk")?.scrollIntoView());
  };

  const show = (s: Source) => {
    setSource(s);
    asked.current = document.activeElement;
    // On narrow screens your words are further down the page.
    requestAnimationFrame(() => (words.current?.querySelector("mark") ?? words.current)?.scrollIntoView?.({ block: "nearest" }));
  };
  const most = Math.max(...why.map((x) => Math.abs(x.points)));

  return (
    <main className="page grid gap-12 pt-6 pb-16">
      <section aria-label="Result">
        <EditableText value={d.title} label="Decision title" onSave={(title) => onEdit({ type: "title", title })} className="text-lg text-soft" />
        <div aria-live="polite">
          <h1 className="title mt-1 sm:text-6xl!">{headline}</h1>
          <p className="mt-3 text-lg text-soft">{detail}</p>
          {gut && <p className="mt-3 text-lg">{gut.text}</p>}
        </div>
        {gut?.missing && <div className="mt-3 max-w-md"><AddItem label="Add what’s missing" onAdd={(name) => onEdit({ type: "add-factor", id: crypto.randomUUID(), name })} /></div>}
        <ol className="mt-8 grid gap-4" aria-label="Ranking">
          {ranking.ranked.map((r) => <RankRow key={r.optionId} row={r} made={parts(d, r.optionId)} lead={r === ranking.leader} />)}
        </ol>
        {twice && (
          <section aria-label="Counted twice?" className="mt-8 max-w-prose">
            <h2 className="head">Counted twice?</h2>
            <p className="mt-1">“{twice.into.name}” and “{twice.from.name}” rest on the same words. If they’re one thing, the result becomes: {twice.headline}.</p>
            <div className="mt-3 flex flex-wrap gap-3">
              <button className="btn" onClick={() => onEdit({ type: "merge-factors", from: twice.from.id, into: twice.into.id })}>Join them</button>
              <button className="btn" onClick={() => onEdit({ type: "keep-apart", a: twice.into.id, b: twice.from.id })}>They’re different</button>
            </div>
          </section>
        )}
        {chat && d.options.length > 1 && (chat.model === "ready" || chat.view.messages.length > 0) && (
          <button className="btn-main mt-8" onClick={talk}>{chat.view.messages.length ? "Back to your conversation" : "Get the AI’s recommendation"}</button>
        )}
      </section>

      <div className="grid items-start gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-label="Decision matrix">
          <div className="overflow-x-auto">
            <table className="grid-table w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-ink align-bottom">
                  <th scope="col" className="w-64 pr-6 pb-3 text-sm font-normal text-soft">What matters, and how much</th>
                  {d.options.map((o) => (
                    <th key={o.id} scope="col" className="min-w-32 px-1 pb-3 font-normal">
                      <EditableText value={o.name} label={`Option name: ${o.name}`} onSave={(name) => onEdit({ type: "rename-option", id: o.id, name })} className="font-display text-lg leading-tight font-semibold" />
                      <span className="flex gap-3">
                        <Why item={{ label: o.name, ...o }} onShow={show} />
                        <button className="quiet on-row" aria-label={`Remove option ${o.name}`} onClick={() => onEdit({ type: "remove-option", id: o.id })}>Remove</button>
                      </span>
                      <WaysButton option={o} onEdit={onEdit} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.factors.map((f) => (
                  <tr key={f.id} className="border-b border-line align-top">
                    <th scope="row" className="py-4 pr-6 font-normal">
                      <EditableText
                        value={f.name} label={`Factor name: ${f.name}`} onSave={(name) => onEdit({ type: "rename-factor", id: f.id, name })}
                        className="heft font-display leading-tight" style={{ fontSize: `${1 + f.weight * 0.075}rem`, fontWeight: 300 + f.weight * 40 }}
                      />
                      <span className="mt-1 flex items-center gap-3">
                        <input
                          type="range" min={0} max={10} step={1} value={f.weight} className="weight min-w-0 flex-1" style={{ "--at": `${f.weight * 10}%` } as React.CSSProperties}
                          aria-label={`Weight of ${f.name}`}
                          onChange={(e) => onEdit({ type: "weight", factorId: f.id, weight: Number(e.target.value) })}
                        />
                        <output className="w-6 text-right font-display text-lg font-semibold tabular-nums">{f.weight}</output>
                      </span>
                      <span className="mt-1 flex flex-wrap items-center gap-x-4 text-sm">
                        <label className="flex cursor-pointer items-center gap-1.5">
                          <input type="checkbox" checked={f.dealbreaker} aria-label={`${f.name} is a must-have`} onChange={(e) => onEdit({ type: "dealbreaker", factorId: f.id, on: e.target.checked })} />
                          Must-have
                        </label>
                        <Why item={{ label: f.name, factorId: f.id, ...f }} onShow={show} />
                        <button className="quiet on-row" aria-label={`Remove factor ${f.name}`} onClick={() => onEdit({ type: "remove-factor", id: f.id })}>Remove</button>
                      </span>
                    </th>
                    {d.options.map((o) => {
                      const s = d.scores.find((x) => x.optionId === o.id && x.factorId === f.id);
                      const v = s?.value ?? null;
                      const ways = outcomesOf(o);
                      if (isSplit(o, f.id)) return <td key={o.id} className="split px-1 py-1 md:py-4" data-option={o.name}><SplitScores option={o} factor={f} shared={v} onEdit={onEdit} /></td>;
                      return (
                        <td key={o.id} className="px-1 py-1 md:py-4" data-option={o.name}>
                          <ScoreSelect label={`${o.name}: ${f.name}`} value={v} onPick={(value) => onEdit({ type: "score", optionId: o.id, factorId: f.id, value })} />
                          <span className="flex flex-col items-start md:mt-1 md:flex-row md:gap-3">
                            {s && (v !== null || aiSide(d, f.id, o.id)) && <Why item={{ label: `${o.name}, ${f.name}`, ...s }} unknown={v === null} onShow={show} />}
                            {ways.length > 0 && <button className="quiet" aria-label={`${f.name} depends on how ${o.name} goes`} onClick={() => onEdit({ type: "outcome-score", optionId: o.id, outcomeId: ways[0]!.id, factorId: f.id, value: v })}>depends</button>}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-6 grid gap-x-10 gap-y-3 sm:grid-cols-2">
            <AddItem label="Add a factor" onAdd={(name) => onEdit({ type: "add-factor", id: crypto.randomUUID(), name })} />
            <AddItem label="Add an option" onAdd={(name) => onEdit({ type: "add-option", id: crypto.randomUUID(), name })} />
          </div>
          <Outcomes decision={d} ranked={ranking.ranked} onEdit={onEdit} onShow={show} />
        </section>

        <section ref={words} className="lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto" aria-label="Your words">
          <h2 className="head">Your words</h2>
          <p className="mt-1 text-sm text-soft" aria-live="polite">{sourceText(source && { ...source, ...(shown && { origin: shown.origin }) }, shown?.value === null)}</p>
          {source && <button className="link mt-2 lg:hidden" onClick={() => asked.current?.scrollIntoView({ block: "center" })}>Back to the matrix</button>}
          <p className="mt-4 leading-relaxed whitespace-pre-wrap">
            {d.sentences.map((s, i) => <span key={i}>{source?.evidence.includes(i) ? <mark className={ai ? "scroll-mt-28 scroll-mb-[45vh]" : "scroll-my-28"}>{s}</mark> : s} </span>)}
          </p>
          {/* Stays in view however long the rant is. */}
          {ai && (
            <section aria-label="How the AI got here" className="sticky bottom-0 mt-6 max-h-[40vh] overflow-y-auto border-t border-line bg-bg pt-4 pb-3">
              <h3 className="font-display font-semibold">How the AI got here</h3>
              {ai.reason && <p className="mt-2">Its reason for the weight: {ai.reason}</p>}
              {ai.unbacked && <p className="mt-2">It had no sentence of yours to back a score up, so this was left unknown.</p>}
              {ai.notes && <>
                <blockquote className="mt-2 border-l-2 border-line pl-3 break-words">{ai.notes}</blockquote>
                <p className="mt-2 text-sm text-soft">These are the AI’s own notes. They don’t always show everything behind its answer.</p>
              </>}
            </section>
          )}
        </section>
      </div>

      <Insights decision={d} ranking={ranking} onEdit={onEdit} />

      <div className="grid items-start gap-x-16 gap-y-10 border-t border-ink pt-8 md:grid-cols-2">
        <section aria-label="What would change it">
          <h2 className="head">What would change it</h2>
          {tips.length + chanceTips.length ? (
            <ul className="mt-3 grid gap-2">
              {tips.map((t) => <li key={t.factorId + t.direction}>{tippingText(t)} <span className="text-soft">(now {t.from})</span></li>)}
              {chanceTips.map((t) => <li key={t.outcomeId}>{chanceText(t)} <span className="text-soft">({t.now === null ? "you haven’t said" : `now ${t.now}%`})</span></li>)}
            </ul>
          ) : (
            <p className="mt-3 text-soft">{ranking.gap ? "No single slider changes the winner." : "Nothing to show until one option is ahead."}</p>
          )}
        </section>
        {why.length > 0 && ranking.gap! > 0 && (
          <section aria-label="Head to head">
            <h2 className="head">{ranking.leader!.name} against {ranking.runnerUp!.name}</h2>
            <ul className="mt-3 grid gap-2" aria-label="Drivers">
              {why.map((x) => (
                <li key={x.factorId} className="grid grid-cols-[8rem_minmax(0,1fr)] items-center gap-4">
                  <span>{x.factorName}</span>
                  <span className="flex items-center gap-3 text-sm">
                    <span aria-hidden className={`grow-bar h-4 shrink-0 ${x.points > 0 ? "bg-mark" : "bg-bar"}`} style={{ width: `${(45 * Math.abs(x.points)) / most}%` }} />
                    <span className="tabular-nums">{x.points > 0 ? ranking.leader!.name : ranking.runnerUp!.name} +{Math.abs(x.points).toFixed(2)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <Tradeoffs decision={d} onEdit={onEdit} />
      {chat && <Chat chat={chat} decision={d} onEdit={onEdit} />}
    </main>
  );
}

function sourceText(s: Source | null, unknown: boolean) {
  if (!s) return "Choose “why” on anything to see what it came from.";
  if (s.evidence.length) return `Behind “${s.label}”:`;
  if (unknown) return s.origin === "user" ? `You set “${s.label}” to unknown.` : `“${s.label}” is unknown. You didn’t say it clearly.`;
  return s.origin === "user" ? `You set “${s.label}” yourself.` : `“${s.label}” is a guess. You didn’t say it directly.`;
}

export function Why({ item, unknown = false, onShow }: { item: Source; unknown?: boolean; onShow: (s: Source) => void }) {
  const guess = !unknown && item.origin === "ai" && item.evidence.length === 0;
  return (
    <button className="quiet" aria-label={`Why: ${item.label}`} onClick={() => onShow({ label: item.label, evidence: item.evidence, origin: item.origin, ...(item.factorId && { factorId: item.factorId }), ...(item.optionId && { optionId: item.optionId }) })}>
      {guess ? "guess" : "why"}
    </button>
  );
}

function RankRow({ row, made, lead }: { row: RankedOption; made: Part[]; lead: boolean }) {
  const out = row.failed.length > 0;
  const range = row.score !== null && row.high! - row.low! > 0.01;
  const ways = row.outcomes ?? [];
  const ends = row.score === null ? [] : ways.map((x) => x.score!);
  // Nothing else is missing when the range is exactly the outcomes themselves.
  const luck = ends.length > 0 && Math.abs(row.low! - Math.min(...ends)) < 0.01 && Math.abs(row.high! - Math.max(...ends)) < 0.01;
  const spot = (score: number) => ((score - 1) / 4) * 100;
  return (
    <li className="grid items-center gap-x-6 gap-y-1 grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[13rem_minmax(0,1fr)_3.5rem]">
      <span className={`font-display text-xl leading-tight ${out ? "text-soft line-through" : lead ? "font-bold" : ""}`}>{row.name}</span>
      <span className="relative col-span-full row-start-2 flex h-10 bg-wash md:col-span-1 md:row-start-auto" aria-hidden>
        {row.score !== null && made.map((p) => (
          <span
            key={p.factorId} title={p.known ? p.name : `${p.name}: unknown, counted as 3`} style={{ width: `${p.size}%` }}
            className={`grow-bar flex min-w-0 items-center overflow-hidden border-r border-bg ${out ? "opacity-50" : ""} ${lead ? "lead" : ""} ${!p.known ? "unknown" : lead ? "bg-mark text-on-mark" : "bg-bar"}`}
          >
            {p.known && p.size >= 9 && <span className="hidden truncate px-2 text-sm md:block">{p.name}</span>}
          </span>
        ))}
        {ends.length > 0 && <span className="absolute bottom-0 h-1.5 border-x-2 border-b-2 border-ink" style={{ left: `${spot(Math.min(...ends))}%`, width: `${spot(Math.max(...ends)) - spot(Math.min(...ends))}%` }} />}
      </span>
      <span className="col-start-2 row-start-1 text-right font-display text-2xl font-semibold tabular-nums md:col-start-auto md:row-start-auto">{row.score === null ? "–" : row.score.toFixed(1)}</span>
      {ends.length > 0 && (
        <span className="col-span-full text-sm md:col-start-2 md:col-end-3">
          {ways.map((x, i) => <span key={x.id}>{i > 0 && ", "}{x.name}: <strong className="font-semibold tabular-nums">{x.score!.toFixed(1)}</strong>{x.chance !== null && <span className="text-soft"> ({x.chance}%)</span>}</span>)}
        </span>
      )}
      {(out || range) && (
        <span className="col-span-full text-sm text-soft md:col-start-2 md:col-end-3">
          {out ? <span className="text-bad">Ruled out: {row.failed.join(", ")}</span> : `Could be ${row.low!.toFixed(1)} to ${row.high!.toFixed(1)}${luck ? ", depending on how it goes" : " once unknowns are filled in"}`}
        </span>
      )}
    </li>
  );
}

export function AddItem({ label, hint, onAdd }: { label: string; hint?: string; onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  return (
    <form className="flex items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onAdd(name); setName(""); } }}>
      <input className="field" maxLength={MAX_NAME_CHARS} aria-label={label} placeholder={hint ?? label} value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn" disabled={!name.trim()}>Add</button>
    </form>
  );
}
