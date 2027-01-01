import { useMemo, useRef, useState } from "react";
import { MAX_NAME_CHARS, type Edit } from "../../shared/edits.ts";
import { aiSide, tippingText, verdict } from "../../shared/explain.ts";
import { chanceText, chanceTippingPoints, countedTwice, gutText } from "../../shared/insight.ts";
import { isSplit, outcomesOf } from "../../shared/outcomes.ts";
import { drivers, parts, rank, tippingPoints, type Part, type RankedOption } from "../../shared/scoring.ts";
import type { Decision, Option, Origin } from "../../shared/types.ts";
import { Chat, RECOMMEND, type ChatControls } from "./Chat.tsx";
import { EditableText } from "./EditableText.tsx";
import { Insights } from "./Insights.tsx";
import { Outcomes, ScoreSelect, SplitScores, WaysButton } from "./Outcomes.tsx";
import { Tower } from "./Towers.tsx";
import { Tradeoffs } from "./Tradeoffs.tsx";

export interface Source { label: string; evidence: number[]; origin: Origin; /** Set when this is about a factor, or with an option, about a score. */ factorId?: string; optionId?: string }
interface Props { decision: Decision; onEdit: (e: Edit) => void; chat?: ChatControls; /** Shown above the result. */ bar?: React.ReactNode }

export function Matrix({ decision: d, onEdit, chat, bar }: Props) {
  const [source, setSource] = useState<Source | null>(null);
  /** The factor you're on, lit up in every tower. */
  const [hot, setHot] = useState<string | null>(null);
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
    requestAnimationFrame(() => words.current?.querySelector("mark")?.scrollIntoView?.({ block: "center" }));
  };
  const at = (factorId: string) => d.factors.findIndex((f) => f.id === factorId);
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  const most = Math.max(...why.map((x) => Math.abs(x.points)));

  return (
    <main className="grid items-start lg:grid-cols-[minmax(0,11fr)_minmax(0,12fr)]">
      {/* The picture stays put while everything that shapes it scrolls beside it. */}
      <section aria-label="Result" className="on-sky flex flex-col bg-sky px-4 pt-5 pb-6 sm:px-8 lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] lg:overflow-y-auto">
        {bar}
        <EditableText value={d.title} label="Decision title" onSave={(title) => onEdit({ type: "title", title })} className="mt-2 text-lg text-soft" />
        <div aria-live="polite">
          <h1 className="title mt-1 xl:text-[3.4rem]!">{headline}</h1>
          <p className="mt-2 text-lg text-soft">{detail}</p>
          {gut && <p className="mt-2 text-lg">{gut.text}</p>}
        </div>
        {gut?.missing && <div className="mt-3 max-w-md"><AddItem label="Add what’s missing" onAdd={(name) => onEdit({ type: "add-factor", id: crypto.randomUUID(), name })} /></div>}
        <ol aria-label="Ranking" className="relative mt-6 grid min-h-72 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-x-3 max-sm:min-h-[26rem] sm:gap-x-5" style={{ gridTemplateColumns: `repeat(${Math.max(d.options.length, 1)}, minmax(0, 1fr))` }}>
          {ranking.ranked.map((r) => {
            const i = d.options.findIndex((o) => o.id === r.optionId);
            return <Spot key={r.optionId} row={r} option={d.options[i]!} column={i + 1} made={parts(d, r.optionId)} lead={r === ranking.leader} at={at} hot={hot} onPick={(f) => jump(`factor-${f}`)} onEdit={onEdit} onShow={show} />;
          })}
        </ol>
        {chat && d.options.length > 1 && (chat.model === "ready" || chat.view.messages.length > 0) && (
          <button className="btn-main mt-5 self-start" onClick={talk}>{chat.view.messages.length ? "Back to your conversation" : "Get the AI’s recommendation"}</button>
        )}
      </section>

      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-14 px-4 pb-24 sm:px-8 xl:px-12">
        <div className="sticky top-16 z-10 -mx-4 -mb-10 bg-bg px-4 sm:-mx-8 sm:px-8 xl:-mx-12 xl:px-12">
          {/* On a phone the towers have scrolled away by now, so a small copy follows along. */}
          {ranking.ranked.length > 1 && (
            <div aria-hidden className="flex gap-4 overflow-x-auto border-b border-line py-2 text-sm whitespace-nowrap lg:hidden">
              {d.options.map((o) => { const r = ranking.ranked.find((x) => x.optionId === o.id)!; return (
                <span key={o.id} className="flex h-10 min-w-0 flex-1 items-end gap-2"><Tower made={parts(d, o.id)} index={at} hot={hot} className="w-4 shrink-0" /><span className={`truncate ${r.failed.length ? "line-through opacity-50" : r === ranking.leader ? "font-bold" : ""}`}>{r.score?.toFixed(1) ?? "–"}<br />{o.name}</span></span>
              ); })}
            </div>
          )}
          <nav aria-label="On this page" className="flex gap-6 overflow-x-auto border-b border-line py-3.5 font-display text-lg font-bold whitespace-nowrap max-lg:hidden">
            <button className="cursor-pointer hover:underline" onClick={() => jump("weigh")}>What matters</button>
            <button className="cursor-pointer hover:underline" onClick={() => jump("doubts")}>What could change it</button>
            {chat && <button className="cursor-pointer hover:underline" onClick={() => jump("talk")}>Ask the AI</button>}
          </nav>
        </div>

        <section aria-label="Decision matrix" id="weigh" className="scroll-mt-32 pt-4">
          {twice && (
            <section aria-label="Counted twice?" className="note">
              <h2 className="head">Counted twice?</h2>
              <p className="mt-1">“{twice.into.name}” and “{twice.from.name}” rest on the same words. If they’re one thing, the result becomes: {twice.headline}.</p>
              <div className="mt-3 flex flex-wrap gap-3">
                <button className="btn" onClick={() => onEdit({ type: "merge-factors", from: twice.from.id, into: twice.into.id })}>Join them</button>
                <button className="btn" onClick={() => onEdit({ type: "keep-apart", a: twice.into.id, b: twice.from.id })}>They’re different</button>
              </div>
            </section>
          )}
          <ul aria-label="What matters" className="divide-y divide-line">
            {d.factors.map((f, i) => (
              <li key={f.id} id={`factor-${f.id}`} data-f={i} className="spot scroll-mt-32 py-6 first:pt-2" onMouseEnter={() => setHot(f.id)} onMouseLeave={() => setHot(null)} onFocus={() => setHot(f.id)} onBlur={() => setHot(null)}>
                <div className="flex items-center gap-3">
                  <span aria-hidden className="size-4 shrink-0 rounded-[3px] bg-f" />
                  <EditableText value={f.name} label={`Factor name: ${f.name}`} onSave={(name) => onEdit({ type: "rename-factor", id: f.id, name })} className="font-display text-2xl leading-tight font-bold" />
                  <output className="font-display text-3xl leading-none font-bold tabular-nums">{f.weight}</output>
                </div>
                <input
                  type="range" min={0} max={10} step={1} value={f.weight} className="weight w-full" style={{ "--at": `${f.weight * 10}%` } as React.CSSProperties}
                  aria-label={`Weight of ${f.name}`}
                  onChange={(e) => onEdit({ type: "weight", factorId: f.id, weight: Number(e.target.value) })}
                />
                <span className="flex flex-wrap items-center gap-x-4 text-sm">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input type="checkbox" checked={f.dealbreaker} aria-label={`${f.name} is a must-have`} onChange={(e) => onEdit({ type: "dealbreaker", factorId: f.id, on: e.target.checked })} />
                    Must-have
                  </label>
                  <Why item={{ label: f.name, factorId: f.id, ...f }} onShow={show} />
                  <button className="quiet on-row" aria-label={`Remove factor ${f.name}`} onClick={() => onEdit({ type: "remove-factor", id: f.id })}>Remove</button>
                </span>
                <div className="mt-3 grid gap-1.5">
                  {d.options.map((o) => {
                    const s = d.scores.find((x) => x.optionId === o.id && x.factorId === f.id);
                    const v = s?.value ?? null;
                    const ways = outcomesOf(o);
                    return (
                      <div key={o.id} className="line grid grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-x-4 sm:grid-cols-[8rem_minmax(0,1fr)_3.5rem]">
                        <span className="text-sm leading-tight break-words max-sm:col-span-full max-sm:mt-2">{o.name}</span>
                        {isSplit(o, f.id) ? <div className="min-w-0 max-sm:col-span-full"><SplitScores option={o} factor={f} shared={v} onEdit={onEdit} /></div> : <>
                          <ScoreSelect label={`${o.name}: ${f.name}`} value={v} onPick={(value) => onEdit({ type: "score", optionId: o.id, factorId: f.id, value })} />
                          <span className="flex flex-col items-start leading-tight">
                            {s && (v !== null || aiSide(d, f.id, o.id)) && <Why item={{ label: `${o.name}, ${f.name}`, ...s }} unknown={v === null} onShow={show} />}
                            {ways.length > 0 && <button className="quiet" aria-label={`${f.name} depends on how ${o.name} goes`} onClick={() => onEdit({ type: "outcome-score", optionId: o.id, outcomeId: ways[0]!.id, factorId: f.id, value: v })}>depends</button>}
                          </span>
                        </>}
                      </div>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-6 grid gap-x-6 gap-y-3 xl:grid-cols-2">
            <AddItem label="Add a factor" onAdd={(name) => onEdit({ type: "add-factor", id: crypto.randomUUID(), name })} />
            <AddItem label="Add an option" onAdd={(name) => onEdit({ type: "add-option", id: crypto.randomUUID(), name })} />
          </div>
          <Outcomes decision={d} ranked={ranking.ranked} onEdit={onEdit} onShow={show} />
        </section>

        <div id="doubts" className="grid scroll-mt-32 gap-10 border-t-2 border-ink pt-8">
          <Insights decision={d} ranking={ranking} onEdit={onEdit} />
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
                      <span aria-hidden data-f={at(x.factorId)} className="grow-bar h-4 shrink-0 rounded-r-[3px] bg-f" style={{ width: `${(45 * Math.abs(x.points)) / most}%` }} />
                      <span className="tabular-nums">{x.points > 0 ? ranking.leader!.name : ranking.runnerUp!.name} +{Math.abs(x.points).toFixed(2)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Tradeoffs decision={d} onEdit={onEdit} />
        </div>
        {chat && <div className="border-t-2 border-ink pt-8"><Chat chat={chat} decision={d} onEdit={onEdit} /></div>}
      </div>

      {source && (
        <aside className="sheet fixed right-0 bottom-0 z-30 flex max-h-[72vh] w-full flex-col border-t-2 border-ink bg-bg px-5 pt-5 sm:px-8 lg:w-[52.2%]">
          <section ref={words} className="flex min-h-0 flex-col" aria-label="Your words" data-f={source.factorId ? at(source.factorId) : undefined}>
            <h2 className="head">Your words</h2>
            <p className="mt-1 text-sm text-soft" aria-live="polite">{sourceText({ ...source, ...(shown && { origin: shown.origin }) }, shown?.value === null)}</p>
            <p className="mt-3 min-h-20 overflow-y-auto pb-4 text-lg leading-relaxed whitespace-pre-wrap">
              {d.sentences.map((s, i) => <span key={i}>{source.evidence.includes(i) ? <mark>{s}</mark> : s} </span>)}
            </p>
            {ai && (
              <section aria-label="How the AI got here" className="max-h-[26vh] shrink-0 overflow-y-auto border-t border-line py-3">
                <h3 className="font-display text-lg font-bold">How the AI got here</h3>
                {ai.reason && <p className="mt-2">Its reason for the weight: {ai.reason}</p>}
                {ai.unbacked && <p className="mt-2">It had no sentence of yours to back a score up, so this was left unknown.</p>}
                {ai.notes && <>
                  <blockquote className="mt-2 border-l-2 border-line pl-3 break-words">{ai.notes}</blockquote>
                  <p className="mt-2 text-sm text-soft">These are the AI’s own notes. They don’t always show everything behind its answer.</p>
                </>}
              </section>
            )}
          </section>
          <div className="border-t border-line py-3"><button className="btn" onClick={() => { setSource(null); (asked.current as HTMLElement | null)?.focus?.(); }}>Back to the matrix</button></div>
        </aside>
      )}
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

function Spot({ row, option: o, column, made, lead, at, hot, onPick, onEdit, onShow }: { row: RankedOption; option: Option; /** Towers stay where they are, however the ranking changes. */ column: number; made: Part[]; lead: boolean; at: (factorId: string) => number; hot: string | null; onPick: (factorId: string) => void; onEdit: Props["onEdit"]; onShow: (s: Source) => void }) {
  const out = row.failed.length > 0;
  const range = row.score !== null && row.high! - row.low! > 0.01;
  const ways = row.outcomes ?? [];
  const ends = row.score === null ? [] : ways.map((x) => x.score!);
  // Nothing else is missing when the range is exactly the outcomes themselves.
  const luck = ends.length > 0 && Math.abs(row.low! - Math.min(...ends)) < 0.01 && Math.abs(row.high! - Math.max(...ends)) < 0.01;
  const height = (score: number) => ((score - 1) / 4) * 100;
  return (
    <li className="row-span-2 row-start-1 grid grid-rows-subgrid text-center" style={{ gridColumn: column }}>
      <span className="sr-only">{row.name} </span>
      <span className="relative row-start-1 border-b-2 border-ink">
        {row.score !== null && <span className={`absolute inset-0 ${out ? "opacity-35" : ""}`}><Tower made={made} index={at} hot={hot} labels onPick={onPick} /></span>}
        <span className={`absolute inset-x-0 font-display leading-none font-bold tabular-nums transition-[bottom] duration-200 motion-reduce:transition-none ${lead ? "text-4xl" : "text-2xl text-soft"}`} style={{ bottom: `calc(${row.score === null ? 0 : height(row.score)}% + .4rem)` }}>{row.score === null ? "–" : row.score.toFixed(1)}</span>
        {ends.length > 0 && <span aria-hidden title="From its worst to its best outcome" className="absolute -right-2 w-1.5 border-y-2 border-r-2 border-ink" style={{ bottom: `${height(Math.min(...ends))}%`, height: `${height(Math.max(...ends)) - height(Math.min(...ends))}%` }} />}
      </span>
      <span className="row-start-2 flex flex-col items-center pt-2">
        <EditableText value={o.name} label={`Option name: ${o.name}`} onSave={(name) => onEdit({ type: "rename-option", id: o.id, name })} className={`text-center font-display text-xl leading-tight font-bold ${out ? "text-soft line-through" : ""}`} />
        {ends.length > 0 && (
          <span className="text-sm leading-snug">
            {ways.map((x, i) => <span key={x.id}>{i > 0 && ", "}{x.name}: <strong className="font-semibold tabular-nums">{x.score!.toFixed(1)}</strong>{x.chance !== null && <span className="text-soft"> ({x.chance}%)</span>}</span>)}
          </span>
        )}
        {(out || range) && (
          <span className="text-sm leading-snug text-soft">
            {out ? <span className="text-bad">Ruled out: {row.failed.join(", ")}</span> : <>Could be {row.low!.toFixed(1)} to {row.high!.toFixed(1)}<span className="max-sm:sr-only">{luck ? ", depending on how it goes" : " once unknowns are filled in"}</span></>}
          </span>
        )}
        <span className="mt-1 flex flex-wrap justify-center gap-x-3">
          <Why item={{ label: o.name, ...o }} onShow={onShow} />
          <button className="quiet" aria-label={`Remove option ${o.name}`} onClick={() => onEdit({ type: "remove-option", id: o.id })}>Remove</button>
          <WaysButton option={o} onEdit={onEdit} />
        </span>
      </span>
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
