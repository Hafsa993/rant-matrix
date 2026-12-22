import { useCallback, useEffect, useState } from "react";
import type { RantView, Status } from "../../shared/api.ts";
import { api } from "./api.ts";
import { go } from "./App.tsx";

export const active = (r: RantView | null) => r?.job?.state === "queued" || r?.job?.state === "running";

/** Reloads often while something is in progress, and at once when `restart` changes. */
export function usePoll(load: () => Promise<boolean>, restart = 0) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tick = async () => {
      const more = await load().catch(() => true);
      if (!stopped) timer = setTimeout(tick, more ? 1_000 : 5_000);
    };
    void tick();
    return () => { stopped = true; clearTimeout(timer); };
  }, [load, restart]);
}

export function rantState(r: RantView): string {
  if (r.job?.state === "queued") return "Waiting its turn";
  if (r.job?.state === "running") return r.job.label;
  if (r.job?.state === "failed") return `Stopped: ${r.job.error}`;
  if (r.decisionId) return "Decision ready";
  if (r.outcome === "no-decision") return "No decision found";
  if (r.source !== "typed" && r.text) return "Transcribed. Check it, then build the matrix";
  return "Not analysed yet";
}

export function Home() {
  const [rants, setRants] = useState<RantView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [query, setQuery] = useState("");
  const load = useCallback(async () => {
    try {
      const next = await api.rants();
      setRants(next);
      setError(null);
      void api.status().then(setStatus, () => {});
      return next.some(active);
    } catch (e) {
      setError((e as Error).message);
      return true;
    }
  }, []);
  usePoll(load);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (rants ?? []).filter((r) => { const all = `${r.title ?? ""} ${r.text}`.toLowerCase(); return words.every((w) => all.includes(w)); });

  return (
    <main className="mx-auto max-w-3xl p-4 sm:p-8">
      {error && <p role="alert" className="panel mb-5 text-bad">{error}</p>}
      {rants?.length === 0 && (
        <section className="py-10">
          <h1 className="text-3xl font-bold text-balance">Stuck on something? Rant about it.</h1>
          <p className="mt-3 max-w-prose text-soft">Say everything, in any order. You’ll get back your options, what matters to you, and sliders to weigh it up. Nothing leaves this computer.</p>
          <div className="mt-6 flex flex-wrap gap-3">
            <a href="#/new" className="btn-main">Start a rant</a>
            <button className="btn" onClick={() => api.example().then((r) => go(`/decision/${r.decisionId}`), (e: Error) => setError(e.message))}>See an example</button>
          </div>
        </section>
      )}
      {!!rants?.length && (
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-xl font-bold">Your rants</h1>
            {rants.length > 1 && <input type="search" className="field max-w-64" aria-label="Search your rants" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />}
          </div>
          {!shown.length && <p className="text-soft" role="status">Nothing mentions “{query.trim()}”.</p>}
          <ul className="panel divide-y divide-line p-0!" aria-label="Your rants" hidden={!shown.length}>
            {shown.map((r) => (
              <li key={r.id}>
                <a className="block px-5 py-4 hover:bg-bg" href={r.decisionId && !active(r) ? `#/decision/${r.decisionId}` : `#/rant/${r.id}`}>
                  <span className="line-clamp-2 font-semibold">{r.title ?? (r.text.slice(0, 140) || "Voice memo")}</span>
                  <span className="mt-1 flex flex-wrap justify-between gap-x-4 text-sm text-soft">
                    <span>{rantState(r)}</span>
                    <time dateTime={new Date(r.createdAt).toISOString()}>{new Date(r.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</time>
                  </span>
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-right"><a className="link" href="/api/backup" download>Save a backup</a></p>
        </>
      )}
      {status?.inbox && status.voice && (
        <section className="mt-8 text-sm text-soft" aria-label="Phone recordings">
          <h2 className="font-semibold text-ink">Voice memos from your phone</h2>
          <p className="mt-1">Send them to this folder and they show up here:</p>
          <p className="mt-1 break-all select-all">{status.inbox.path}</p>
          {status.inbox.problems.map((p) => <p key={p.name} role="alert" className="mt-2 text-bad">{p.name}: {p.reason}</p>)}
        </section>
      )}
    </main>
  );
}
