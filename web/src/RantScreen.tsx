import { useCallback, useEffect, useRef, useState } from "react";
import type { RantView } from "../../shared/api.ts";
import { api } from "./api.ts";
import { go } from "./App.tsx";
import { active, usePoll } from "./Home.tsx";

const DRAFT = "rant-draft";

export function RantScreen({ id }: { id?: string }) {
  const [rant, setRant] = useState<RantView | null>(null);
  const [text, setText] = useState(() => (id ? "" : localStorage.getItem(DRAFT) ?? ""));
  const [model, setModel] = useState<string>("ready");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [restarts, setRestarts] = useState(0);
  const loaded = useRef(false);
  const working = useRef(false);

  const load = useCallback(async () => {
    void api.status().then((s) => setModel(s.model), () => {});
    if (!id) return false;
    try {
      const r = await api.rant(id);
      setRant(r);
      if (!loaded.current) { loaded.current = true; setText(r.text); }
      // Go to the result only when it finishes while this page is open.
      if (working.current && !active(r) && r.job?.state === "done" && r.outcome === "decision") go(`/decision/${r.decisionId}`);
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
    return text === rant?.text ? rant : api.setText(id, text);
  };
  const act = async (what: (r: RantView) => Promise<RantView>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await what(await save());
      if (r.decisionId && !active(r)) return go(`/decision/${r.decisionId}`);
      working.current = active(r);
      setRant(r);
      setRestarts((n) => n + 1);
      if (!id) go(`/rant/${r.id}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (id && !rant) return <main className="mx-auto max-w-3xl p-8">{error ? <p role="alert">{error}</p> : <p className="text-soft">Opening…</p>}</main>;
  if (active(rant)) return <Working rant={rant!} onCancel={() => api.cancel(rant!.job!.id).then(load, load)} />;

  return (
    <main className="mx-auto grid max-w-3xl gap-4 p-4 sm:p-8">
      {rant?.outcome === "crisis" && <Crisis />}
      {rant?.outcome === "no-decision" && (
        <p className="panel" role="status">This sounds more like letting off steam than a choice, and that’s fine. If there is a decision in here, add a line about what you’re choosing between.</p>
      )}
      {rant?.job?.state === "failed" && <p className="panel text-bad" role="alert">{rant.job.error} Your rant is saved.</p>}
      {error && <p className="panel text-bad" role="alert">{error}</p>}
      <label className="text-xl font-bold" htmlFor="rant">What’s going round in your head?</label>
      <textarea
        id="rant" className="field min-h-72 p-4! text-lg leading-relaxed" value={text} autoFocus={!id}
        placeholder="Just start. Order doesn’t matter, and you can change your mind halfway."
        onChange={(e) => setText(e.target.value)}
      />
      {model !== "ready" && (
        <p className="text-sm text-bad" role="status">
          {model === "offline" ? "The local AI isn’t running, so it can’t read your rant yet." : "The AI model hasn’t been downloaded yet."} You can still fill in a matrix by hand.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-main" disabled={busy || !text.trim()} onClick={() => act((r) => api.analyze(r.id))}>{rant?.decisionId ? "Read it again" : "Build my matrix"}</button>
        {rant?.decisionId ? <a className="btn" href={`#/decision/${rant.decisionId}`}>Back to the matrix</a>
          : <button className="btn" disabled={busy || !text.trim()} onClick={() => act((r) => api.blank(r.id))}>Fill it in by hand</button>}
        {id && <button className="link ml-auto" onClick={() => confirm("Delete this rant and its matrix? This can’t be undone.") && api.deleteRant(id).then(() => go("/"), (e: Error) => setError(e.message))}>Delete</button>}
      </div>
      {rant?.decisionId && <p className="text-sm text-soft">Reading it again keeps everything you changed yourself.</p>}
    </main>
  );
}

function Working({ rant, onCancel }: { rant: RantView; onCancel: () => void }) {
  const job = rant.job!;
  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      <section className="panel" aria-label="Progress">
        <h1 className="text-2xl font-bold" aria-live="polite">{job.state === "queued" ? "Waiting for the one before it" : `${job.label}…`}</h1>
        <progress className="mt-4 h-2 w-full accent-accent" aria-label="Progress" max={job.total || 1} {...(job.total ? { value: job.done } : {})} />
        <p className="mt-3 text-soft">This runs on your computer and can take a few minutes. You can leave this page; it carries on.</p>
        <button className="btn mt-4" onClick={onCancel}>Cancel</button>
      </section>
      <p className="mt-5 whitespace-pre-wrap text-soft">{rant.text}</p>
    </main>
  );
}

function Crisis() {
  return (
    <section className="panel border-accent! text-lg" role="alert">
      <h1 className="text-2xl font-bold">This sounds really heavy. A matrix isn’t what you need right now.</h1>
      <p className="mt-3">If you might hurt yourself or you’re in danger, call your local emergency number now.</p>
      <p className="mt-3">You can talk to someone for free. In the US and Canada, call or text <strong>988</strong>. In the UK and Ireland, call Samaritans on <strong>116 123</strong>. Anywhere else, <strong>findahelpline.com</strong> lists local lines.</p>
      <p className="mt-3">If there’s someone you trust, telling them how you feel today can help too.</p>
    </section>
  );
}
