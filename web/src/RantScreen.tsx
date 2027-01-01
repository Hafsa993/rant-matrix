import { useCallback, useEffect, useRef, useState } from "react";
import type { RantView, Status } from "../../shared/api.ts";
import { api } from "./api.ts";
import { go } from "./App.tsx";
import { Crisis } from "./Crisis.tsx";
import { DropArea } from "./DropArea.tsx";
import { active, usePoll } from "./Home.tsx";
import { mayDrop, VoiceInput, type Held } from "./VoiceInput.tsx";

const DRAFT = "rant-draft";
/** A new rant you just asked to have read. It moves to its own page, and the work may be done before that page has loaded. */
let started = "";

export function RantScreen({ id }: { id?: string }) {
  const [rant, setRant] = useState<RantView | null>(null);
  const [text, setText] = useState(() => (id ? "" : localStorage.getItem(DRAFT) ?? ""));
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [restarts, setRestarts] = useState(0);
  const [held, setHeld] = useState<Held>(null);
  const holding = useRef<Held>(null);
  holding.current = held;
  /** What is in the box now, and the saved text it started from. */
  const typed = useRef(text);
  typed.current = text;
  const base = useRef("");
  const saves = useRef(0);
  const loaded = useRef(false);
  const working = useRef(!!id && id === started);
  /** What a reload did to your unsaved typing, to say again once the progress screen is gone. */
  const told = useRef<string | null>(null);

  const load = useCallback(async () => {
    void api.status().then(setStatus, () => {});
    if (!id) return false;
    const before = saves.current;
    try {
      const r = await api.rant(id);
      if (saves.current !== before) return true; // this may be from before your text was saved
      started = "";
      setRant(r);
      const unsaved = !!typed.current.trim() && typed.current !== base.current && typed.current !== r.text;
      if (!unsaved) told.current = null;
      // New words arrive when a recording has been transcribed, here or in another tab. Typing that isn't saved yet stays, with the new words after it.
      const was = base.current;
      if (!loaded.current || r.text !== was) {
        const mine = typed.current;
        if (!loaded.current || !mine.trim() || mine === was || mine === r.text) setText(r.text);
        else {
          const added = r.text.startsWith(was);
          setText(`${mine}\n${(added ? r.text.slice(was.length) : r.text).trimStart()}`);
          told.current = added ? "New words were added to this rant. They’re below what you typed." : "This rant was changed somewhere else. That version is below yours; keep the words you want.";
          setError(told.current);
        }
        loaded.current = true;
        base.current = r.text;
      }
      if (working.current && !active(r)) {
        const ready = r.job?.state === "done" && r.job.type === "analyze" && r.outcome === "decision";
        setError([told.current, unsaved && ready && "The matrix is ready, but without what you typed here. Choose “Read it again” to add it."].filter(Boolean).join(" ") || null);
        // Go to the result only when it finishes while this page is open, and no recording or typing would be lost.
        if (ready && !unsaved && !holding.current) go(`/decision/${r.decisionId}`);
      }
      working.current = active(r);
      return active(r);
    } catch (e) {
      setError((e as Error).message);
      return false;
    }
  }, [id]);
  usePoll(load, restarts);
  useEffect(() => { if (!id) localStorage.setItem(DRAFT, text); }, [id, text]);

  const save = async () => {
    if (!id) {
      const r = await api.addRant(text, "typed");
      localStorage.removeItem(DRAFT);
      return r;
    }
    if (text === base.current || !text.trim()) return rant!;
    try {
      const r = await api.setText(id, text, base.current);
      base.current = r.text;
      saves.current++;
      return r;
    } catch (e) {
      await load(); // brings in what changed
      throw e;
    }
  };
  /** Whether it's fine to go on: a recording is never dropped without asking. */
  const free = () => {
    if (held === "recording") setError("Finish your recording first.");
    if (held === "sending") setError("Your recording is still being added.");
    return !held || (held === "kept" && mayDrop());
  };
  const act = async (what: (r: RantView) => Promise<RantView>) => {
    if (!free()) return;
    setBusy(true);
    setError(null);
    try {
      const r = await what(await save());
      if (r.decisionId && !active(r)) return go(`/decision/${r.decisionId}`);
      working.current = active(r);
      if (active(r) && holding.current === "kept") setHeld(null); // you agreed to go on without it
      setRant(r);
      setRestarts((n) => n + 1);
      if (!id) {
        if (active(r)) started = r.id;
        go(`/rant/${r.id}`);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const addAudio = async (audio: Blob, name: string, spoken: boolean) => {
    const target = text.trim() ? await save() : rant;
    const r = await api.addAudio(audio, name, spoken, target?.id);
    localStorage.removeItem(DRAFT);
    working.current = active(r);
    setRant(r);
    setRestarts((n) => n + 1);
    if (!id) go(`/rant/${r.id}`);
  };
  const drop = ([file, ...more]: File[]) => {
    if (more.length) return setError("One at a time here. To add several, drop them on the home page.");
    if (!free()) return;
    setError(null);
    setBusy(true);
    addAudio(file!, file!.name, false).then(() => { if (holding.current === "kept") setHeld(null); }, (x: Error) => setError(x.message)).finally(() => setBusy(false));
  };
  // The same for links in the app, and for closing the page.
  useEffect(() => {
    if (!held) return;
    const click = (e: MouseEvent) => { if (!e.ctrlKey && !e.shiftKey && (e.target as Element).closest('a[href^="#"]') && !mayDrop()) e.preventDefault(); };
    const close = (e: BeforeUnloadEvent) => e.preventDefault();
    document.addEventListener("click", click, true);
    addEventListener("beforeunload", close);
    return () => { document.removeEventListener("click", click, true); removeEventListener("beforeunload", close); };
  }, [held]);
  const model = status?.model ?? "ready";
  const crisis = rant?.outcome === "crisis";
  const waiting = busy || held === "recording" || held === "sending";

  if (id && !rant) return <main className="page py-8">{error ? <p role="alert">{error}</p> : <p className="text-soft">Opening…</p>}</main>;
  // Not while there is a recording that isn’t saved: it would be lost with this page.
  if (active(rant) && !held) return <Working rant={rant!} onCancel={() => api.cancel(rant!.job!.id).then(load, load)} />;

  return (
    <DropArea className="page pt-4 pb-16 sm:pt-8" onFiles={drop}>
      <div className="mx-auto grid max-w-[56rem] gap-5">
        {crisis && <Crisis />}
        {rant?.outcome === "no-decision" && (
          <p className="note" role="status">This sounds more like letting off steam than a choice, and that’s fine. If there is a decision in here, add a line about what you’re choosing between.</p>
        )}
        {rant?.job?.state === "failed" && <p className="note text-bad" role="alert">{rant.job.error} {rant.hasAudio
          ? <button className="link" onClick={() => act((r) => api.transcribe(r.id))}>Try the recording again</button>
          : "Your rant is saved."}</p>}
        {rant?.hasAudio && !active(rant) && rant.job?.state !== "failed" && (
          <p className="note" role="status">Your recording is saved, but hasn’t been written out. <button className="link" disabled={busy} onClick={() => act((r) => api.transcribe(r.id))}>Write it out</button></p>
        )}
        {error && <p className="note text-bad" role="alert">{error}</p>}
        <label className={crisis ? "mt-6 text-soft" : "title"} htmlFor="rant">{crisis ? "What you wrote" : "What’s going round in your head?"}</label>
        <textarea
          id="rant" className={`writing w-full ${crisis ? "min-h-32" : "mt-1 min-h-[44vh]"} resize-y border-b-2 border-ink bg-sky p-5 text-xl leading-relaxed sm:p-8 placeholder:text-soft`} value={text} autoFocus={!id}
          placeholder="Just start. Order doesn’t matter, and you can change your mind halfway."
          onChange={(e) => setText(e.target.value)}
        />
        {status?.voice !== false ? <VoiceInput disabled={busy || !!rant?.hasAudio} onAudio={addAudio} onHold={setHeld} />
          : <p className="text-sm text-soft">Voice isn’t set up on this computer yet, so typing only for now.</p>}
        {rant && rant.source !== "typed" && rant.text && !rant.decisionId && <p className="text-sm text-soft">Check for misheard words, especially “can” and “can’t”, before building the matrix.</p>}
        {model !== "ready" && (
          <p className="text-sm text-bad" role="status">
            {model === "offline" ? "The local AI isn’t running, so it can’t read your rant yet." : "The AI model hasn’t been downloaded yet."} You can still fill in a matrix by hand.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button className={crisis ? "btn" : "btn-main"} disabled={waiting || !text.trim()} onClick={() => act((r) => api.analyze(r.id))}>{rant?.decisionId ? "Read it again" : "Build my matrix"}</button>
          {rant?.decisionId ? <a className={crisis ? "quiet" : "btn"} href={`#/decision/${rant.decisionId}`}>Back to the matrix</a>
            : <button className={crisis ? "quiet" : "btn"} disabled={waiting || !text.trim()} onClick={() => act((r) => api.blank(r.id))}>Fill it in by hand</button>}
          {id && <button className="quiet ml-auto" onClick={() => confirm(held ? "Delete this rant, its matrix and your recording? This can’t be undone." : "Delete this rant and its matrix? This can’t be undone.") && api.deleteRant(id).then(() => go("/"), (e: Error) => setError(e.message))}>Delete</button>}
        </div>
        {held === "recording" && <p className="text-sm text-soft">Finish your recording first.</p>}
        {rant?.decisionId && <p className="text-sm text-soft">Reading it again keeps everything you changed yourself.</p>}
      </div>
    </DropArea>
  );
}

function Working({ rant, onCancel }: { rant: RantView; onCancel: () => void }) {
  const job = rant.job!;
  return (
    <main className="page max-w-[82rem] pt-4 pb-16 sm:pt-8">
      <section className="mx-auto max-w-[56rem]" aria-label="Progress">
        <h1 className="title" aria-live="polite">{job.state === "queued" ? "Waiting for the one before it" : `${job.label}…`}</h1>
        <progress className="bar mt-8 h-3 w-full" aria-label="Progress" max={job.total || 1} {...(job.total ? { value: job.done } : {})} />
        <p className="mt-4 text-soft">This runs on your computer and can take a few minutes. You can leave this page; it carries on.</p>
        <button className="btn mt-4" onClick={onCancel}>Cancel</button>
      </section>
      <p className="mx-auto mt-12 max-w-[56rem] text-xl leading-relaxed whitespace-pre-wrap">{rant.text}</p>
    </main>
  );
}
