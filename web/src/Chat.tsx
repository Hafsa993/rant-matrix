import { useCallback, useEffect, useRef, useState } from "react";
import type { Status } from "../../shared/api.ts";
import { fingerprint, MAX_MESSAGE_CHARS, suggestions, type ChatMessage, type ChatPhase, type ChatProgress, type ChatView } from "../../shared/chat.ts";
import type { Edit } from "../../shared/edits.ts";
import type { Decision } from "../../shared/types.ts";
import { api } from "./api.ts";
import { usePoll } from "./Home.tsx";
import { clock } from "./VoiceInput.tsx";

export const RECOMMEND = "What would you recommend?";
const STARTERS = [RECOMMEND, "Argue against the leading option", "What am I missing?"];

export interface ChatControls {
  view: ChatView;
  error: string | null;
  model: Status["model"];
  busy: boolean;
  /** Sends a message, or tries the last one again when left out. */
  send: (text?: string) => Promise<boolean>;
  stop: () => void;
  clear: () => void;
}

/** `ready` runs first, so the AI sees your latest changes. */
export function useChat(id: string, ready: () => Promise<void>): ChatControls {
  const [view, setView] = useState<ChatView>({ messages: [], job: null, progress: null });
  const [error, setError] = useState<string | null>(null);
  const [model, setModel] = useState<Status["model"]>("ready");
  const [sending, setSending] = useState(false);
  const [restarts, setRestarts] = useState(0);
  const load = useCallback(async () => {
    const [next] = await Promise.all([api.chat(id), api.status().then((s) => setModel(s.model), () => {})]);
    setView(next);
    return open(next);
  }, [id]);
  usePoll(load, restarts);
  useEffect(() => api.wake(id), [id]);
  const act = async (what: () => Promise<unknown>) => {
    setError(null);
    setSending(true);
    try { await what(); return true; } catch (e) { setError((e as Error).message); return false; } finally { setSending(false); setRestarts((n) => n + 1); }
  };
  return {
    view, error, model, busy: sending || open(view),
    send: (text) => act(async () => { await ready(); setView(await api.say(id, text)); }),
    stop: () => void act(async () => { if (view.job) await api.cancel(view.job.id); }),
    clear: () => void act(async () => setView(await api.clearChat(id))),
  };
}
const open = (v: ChatView) => v.job?.state === "queued" || v.job?.state === "running";

export function Chat({ chat, decision: d, onEdit }: { chat: ChatControls; decision: Decision; onEdit: (e: Edit) => void }) {
  const [text, setText] = useState("");
  const { view: { messages, job, progress }, busy, model } = chat;
  const send = async (what: string) => { if (what.trim() && !busy && (await chat.send(what.trim())) && what === text) setText(""); };
  const waiting = messages.at(-1)?.role === "user";
  const now = fingerprint(d);
  const last = messages.findLast((m) => m.role === "assistant");
  return (
    <section id="talk" aria-label="Talk it through" className="scroll-mt-32">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <h2 className="head">Talk it through</h2>
        {messages.length > 0 && <button className="quiet" onClick={() => confirm("Delete this conversation? Your matrix stays as it is.") && chat.clear()}>Start over</button>}
      </div>
      <p className="mt-1 max-w-prose text-sm text-soft">Ask the AI on this computer for a recommendation, push back, or tell it something new. It only knows your rant and this matrix, and it can be wrong.</p>
      <div className="mt-5 grid gap-5">
        {messages.length > 0 && (
          <ol className="grid gap-5" aria-label="Conversation">
            {messages.map((m) => <Message key={m.id} m={m} d={d} onEdit={onEdit} stale={m === last && m.basis !== now} />)}
          </ol>
        )}
        {busy && (
          <div>
            <Who name="AI" />
            <Progress queued={job?.state === "queued"} progress={progress} />
            {open(chat.view) && <button className="btn mt-3" onClick={chat.stop}>Stop</button>}
          </div>
        )}
        {!busy && waiting && (
          <p className="note" role="alert">{job?.state === "failed" ? <span className="text-bad">{job.error}</span> : "Stopped before it answered."} <button className="link" onClick={() => void chat.send()}>Try again</button></p>
        )}
        {chat.error && <p className="note text-bad" role="alert">{chat.error}</p>}
        {model !== "ready" && <p className="text-sm text-bad" role="status">{model === "offline" ? "The local AI isn’t running, so it can’t answer right now." : "The AI model hasn’t been downloaded yet."}</p>}
        {!messages.length && (
          <div className="flex flex-wrap gap-3">{STARTERS.map((s) => <button key={s} className="btn" disabled={busy || model !== "ready"} onClick={() => void send(s)}>{s}</button>)}</div>
        )}
        <form className="flex items-end gap-3" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
          <textarea
            className="field max-h-48 resize-none [field-sizing:content]" rows={1} maxLength={MAX_MESSAGE_CHARS} aria-label="Your message" placeholder={messages.length ? "Reply" : "Or ask your own question"} value={text}
            onFocus={() => api.wake(d.id)} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(text); } }}
          />
          <button className="btn-main" disabled={busy || !text.trim() || model !== "ready"}>Send</button>
        </form>
      </div>
    </section>
  );
}

const PHASES: Record<ChatPhase, string> = {
  loading: "Starting the AI. This takes up to a minute if it hasn’t been used for a while",
  reading: "Reading your message, rant and matrix",
  thinking: "Thinking",
  writing: "Writing",
  rewriting: "Its answer didn’t pass the checks, so it’s having another go",
};

/** What the AI is doing, for how long, and its notes or reply so far. */
function Progress({ queued, progress }: { queued: boolean; progress: ChatProgress | null }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const notes = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (notes.current) notes.current.scrollTop = notes.current.scrollHeight; }, [progress?.text]);
  const writing = progress?.phase === "writing";
  return (
    <>
      <p className="flex items-baseline gap-3">
        <span className="working" role="status">{progress ? PHASES[progress.phase] : queued ? "Waiting for other work to finish" : "Sending"}…</span>
        {progress && <span className="text-sm text-soft tabular-nums" aria-label="Time so far">{clock(Math.max(0, Math.floor((now - progress.since) / 1000)))}</span>}
      </p>
      {writing && <p className="mt-2 leading-relaxed whitespace-pre-wrap">{progress.text}</p>}
      {progress?.text && !writing && (
        <>
          <p className="mt-3 text-sm text-soft">Rough notes, not its answer:</p>
          <p ref={notes} aria-label="The AI’s notes" className="mt-1 max-h-40 overflow-y-auto border-l border-line pl-4 text-sm leading-relaxed whitespace-pre-wrap text-soft">{progress.text}</p>
        </>
      )}
    </>
  );
}

const Who = ({ name }: { name: string }) => <p className="text-sm text-soft">{name}</p>;

function Message({ m, d, onEdit, stale }: { m: ChatMessage; d: Decision; onEdit: (e: Edit) => void; stale: boolean }) {
  if (m.role === "user") return <li className="ml-auto max-w-[85%] rounded-[1.25rem] bg-sky px-5 py-3"><Who name="You" /><p className="whitespace-pre-wrap">{m.text}</p></li>;
  if (m.crisis) return <li><Who name="AI" /><p>I shared some support lines here. They’re free: 988 in the US and Canada, 116 123 in the UK and Ireland, or findahelpline.com.</p></li>;
  const list = suggestions(d, m.changes);
  const left = list.filter((c) => !c.done);
  return (
    <li>
      <Who name="AI" />
      <p className="leading-relaxed whitespace-pre-wrap">{m.text}</p>
      {list.length > 0 && (
        <ul className="mt-3 divide-y divide-line border-y border-line" aria-label="Suggested changes">
          {list.map((c) => (
            <li key={JSON.stringify(c.edits[0])} className="flex items-center justify-between gap-4 py-2">
              <span>{c.text}{c.detail && <span className="block text-sm text-soft">{c.detail}</span>}</span>
              {c.done ? <span className="shrink-0 text-sm text-soft">In your matrix</span> : c.ready && <button className="btn shrink-0" aria-label={`Apply: ${c.text}`} onClick={() => c.edits.forEach(onEdit)}>Apply</button>}
            </li>
          ))}
        </ul>
      )}
      {left.length > 1 && <button className="btn mt-3" onClick={() => left.forEach((c) => c.edits.forEach(onEdit))}>Apply all {left.length}</button>}
      {stale && <p className="mt-2 text-sm text-soft">Your matrix has changed since this answer.</p>}
    </li>
  );
}
