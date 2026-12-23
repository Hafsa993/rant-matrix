import type { JobView } from "./api.ts";
import { applyEdit, type Edit } from "./edits.ts";
import { scoreWord } from "./explain.ts";
import { outcomesOf, scoreIn } from "./outcomes.ts";
import type { Decision } from "./types.ts";

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  text: string;
  /** The reply is support information, not advice. */
  crisis: boolean;
  /** Changes the AI suggests. Nothing happens until you apply one. */
  changes: Edit[];
  /** The matrix as it was when this was written; see `fingerprint`. */
  basis: string;
}
/** What the AI is doing right now, in the order it happens. */
export type ChatPhase = "loading" | "reading" | "thinking" | "writing" | "rewriting";
export interface ChatProgress {
  phase: ChatPhase;
  /** When it started, in milliseconds since 1970. */
  since: number;
  /** Its notes while thinking, or the reply while writing. */
  text: string;
}
export interface ChatView { messages: ChatMessage[]; job: JobView | null; progress: ChatProgress | null }
export const MAX_MESSAGE_CHARS = 4_000;

/** Changes whenever something that affects the result changes. */
export function fingerprint(d: Decision): string {
  const text = JSON.stringify([
    d.options.map((o) => [o.id, o.name]),
    d.factors.map((f) => [f.id, f.name, f.weight, f.dealbreaker]),
    d.scores.filter((s) => s.value !== null).map((s) => `${s.optionId}|${s.factorId}|${s.value}`).sort(),
    ...d.options.filter((o) => outcomesOf(o).length).map((o) => [o.id, outcomesOf(o).map((x) => [x.id, x.name, x.chance, Object.entries(x.scores).sort()])]),
  ]);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 33) ^ text.charCodeAt(i)) >>> 0;
  return `${h.toString(36)}-${text.length}`;
}

/** Already there, either from this suggestion or under the same name from another. */
const has = (xs: { id: string; name: string }[], e: { id: string; name: string }) => xs.some((x) => x.id === e.id || x.name.toLowerCase() === e.name.toLowerCase());

/** A suggested change in words, or null if it no longer makes sense for this matrix. */
export function describeChange(d: Decision, e: Edit): { text: string; done: boolean } | null {
  switch (e.type) {
    case "weight": {
      const f = d.factors.find((x) => x.id === e.factorId);
      if (!f) return null;
      const done = f.weight === e.weight;
      return { done, text: `Weight of ${f.name}: ${done ? "" : `${f.weight} to `}${e.weight}` };
    }
    case "dealbreaker": {
      const f = d.factors.find((x) => x.id === e.factorId);
      return f ? { done: f.dealbreaker === e.on, text: e.on ? `${f.name} is a must-have` : `${f.name} is not a must-have` } : null;
    }
    case "score": {
      const f = d.factors.find((x) => x.id === e.factorId);
      const o = d.options.find((x) => x.id === e.optionId);
      if (!f || !o) return null;
      const now = d.scores.find((s) => s.optionId === o.id && s.factorId === f.id)?.value ?? null;
      const done = now === e.value;
      return { done, text: `${o.name}, ${f.name}: ${done ? "" : `${scoreWord(now)} to `}${scoreWord(e.value)}` };
    }
    case "split-option": {
      const o = d.options.find((x) => x.id === e.id);
      if (!o) return null;
      const outs = outcomesOf(o);
      const done = e.outcomes.every((x) => has(outs, x));
      return outs.length && !done ? null : { done, text: `${o.name} could go ${e.outcomes.length} ways: ${e.outcomes.map((x) => x.name).join(", ")}` };
    }
    case "add-outcome": {
      const o = d.options.find((x) => x.id === e.optionId);
      return o && outcomesOf(o).length ? { done: has(outcomesOf(o), e), text: `Another way ${o.name} could go: ${e.name}` } : null;
    }
    case "outcome-score": {
      const f = d.factors.find((x) => x.id === e.factorId);
      const o = d.options.find((x) => x.id === e.optionId);
      const x = o && outcomesOf(o).find((y) => y.id === e.outcomeId);
      if (!f || !x) return null;
      const now = scoreIn(x, f.id, d.scores.find((s) => s.optionId === o.id && s.factorId === f.id)?.value ?? null);
      const done = now === e.value;
      return { done, text: `${o.name}, ${x.name}, ${f.name}: ${done ? "" : `${scoreWord(now)} to `}${scoreWord(e.value)}` };
    }
    case "add-factor": return { done: has(d.factors, e), text: `Add what matters: ${e.name}` };
    case "add-option": return { done: has(d.options, e), text: `Add an option: ${e.name}` };
    default: return null;
  }
}

/** One suggestion as you see it: something new comes together with its weight and scores. */
export interface Suggestion { text: string; detail: string; edits: Edit[]; done: boolean; ready: boolean }
export function suggestions(d: Decision, changes: Edit[]): Suggestion[] {
  const out: (Suggestion & { id?: string; ways?: string[] })[] = [];
  // Each is described as if those before it were applied, because a new factor's scores only make sense once it exists.
  let then = d;
  for (const e of changes) {
    const what = describeChange(then, e);
    if (!what) continue;
    const parents = out.filter((s) => (s.id && (("factorId" in e && e.factorId === s.id) || ("optionId" in e && e.optionId === s.id))) || (e.type === "outcome-score" && s.ways?.includes(e.outcomeId)));
    if (parents.length === 1) {
      const p = parents[0]!;
      const f = "factorId" in e ? then.factors.find((x) => x.id === e.factorId) : undefined;
      const o = "optionId" in e ? then.options.find((x) => x.id === e.optionId) : undefined;
      const way = e.type === "outcome-score" ? o && outcomesOf(o).find((x) => x.id === e.outcomeId)?.name : undefined;
      const part = e.type === "outcome-score" ? `${p.id === e.factorId ? `${o?.name}, ${way}` : `${way}, ${f?.name}`}: ${scoreWord(e.value)}` : e.type === "add-outcome" ? e.name : e.type === "split-option" ? what.text : e.type === "weight" ? `weight ${e.weight}` : e.type === "score" ? `${(e.factorId === p.id ? o : f)?.name}: ${scoreWord(e.value)}` : "must-have";
      p.edits.push(e);
      p.detail = p.detail ? `${p.detail}, ${part}` : part;
    } else {
      const adds = e.type === "add-factor" || e.type === "add-option";
      out.push({ text: what.text, detail: "", edits: [e], done: what.done, ready: describeChange(d, e) !== null, ...(adds && { id: e.id }), ...(e.type === "split-option" && { ways: e.outcomes.map((x) => x.id) }), ...(e.type === "add-outcome" && { ways: [e.id] }) });
    }
    if (!what.done) then = applyEdit(then, e);
  }
  return out.map(({ id: _, ways: __, ...s }) => s);
}
