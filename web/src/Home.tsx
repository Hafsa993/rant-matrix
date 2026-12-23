import { useCallback, useEffect, useState } from "react";
import type { RantView, Status } from "../../shared/api.ts";
import { api } from "./api.ts";
import { go } from "./App.tsx";
import { DropArea } from "./DropArea.tsx";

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
  const [refused, setRefused] = useState<string[]>([]);
  const [restarts, setRestarts] = useState(0);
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
  usePoll(load, restarts);
  /** Each recording becomes its own rant. One on its own is opened; several stay in the list. */
  const drop = async (files: File[]) => {
    setRefused([]);
    const problems: string[] = [];
    let last = "";
    for (const f of files) {
      try { last = (await api.addAudio(f, f.name, false)).id; } catch (e) { problems.push(`${f.name}: ${(e as Error).message}`); }
    }
    if (files.length === 1 && last) return go(`/rant/${last}`);
    setRefused(problems);
    setRestarts((n) => n + 1);
  };
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (rants ?? []).filter((r) => { const all = `${r.title ?? ""} ${r.text}`.toLowerCase(); return words.every((w) => all.includes(w)); });

  return (
    <DropArea className="page min-h-[80vh] pt-4 pb-16 sm:pt-8" onFiles={(files) => void drop(files)}>
      {error && <p role="alert" className="note mb-5 text-bad">{error}</p>}
      {refused.map((r) => <p key={r} role="alert" className="note mb-5 text-bad">{r}</p>)}
      {rants?.length === 0 && (
        <section className="grid items-center gap-x-16 gap-y-12 py-4 lg:grid-cols-[5fr_6fr] lg:py-12">
          <div>
          <h1 className="title sm:text-6xl!">Stuck on something? Rant about it.</h1>
          <p className="mt-5 max-w-[34rem] text-lg text-soft">Say everything, in any order. You’ll get back your options, what matters to you, and sliders to weigh it up. Nothing leaves this computer.</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href="#/new" className="btn-main">Start a rant</a>
            <button className="btn" onClick={() => api.example().then((r) => go(`/decision/${r.decisionId}`), (e: Error) => setError(e.message))}>See an example</button>
          </div>
          </div>
          <Picture />
        </section>
      )}
      {!!rants?.length && (
        <>
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <h1 className="title">Your rants</h1>
            {rants.length > 1 && <input type="search" className="field max-w-64" aria-label="Search your rants" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />}
          </div>
          {!shown.length && <p className="text-soft" role="status">Nothing mentions “{query.trim()}”.</p>}
          <ul className="border-y border-ink divide-y divide-line" aria-label="Your rants" hidden={!shown.length}>
            {shown.map((r) => (
              <li key={r.id}>
                <a className="group grid gap-x-8 gap-y-1 py-4 sm:grid-cols-[minmax(0,1fr)_14rem_7rem] sm:items-baseline" href={r.decisionId && !active(r) ? `#/decision/${r.decisionId}` : `#/rant/${r.id}`}>
                  <span className="line-clamp-2 decoration-2 underline-offset-4 group-hover:underline font-display text-xl font-semibold">{r.title ?? (r.text.slice(0, 140) || "Voice memo")}</span>
                    <span className="text-sm">{rantState(r)}</span>
                    <time className="text-sm text-soft sm:text-right" dateTime={new Date(r.createdAt).toISOString()}>{new Date(r.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</time>
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-4"><a className="link" href="/api/backup" download>Save a backup</a></p>
        </>
      )}
      {status?.inbox && status.voice && (
        <section className="mt-14 max-w-prose text-sm text-soft" aria-label="Phone recordings">
          <h2 className="head text-ink">Voice memos</h2>
          <p className="mt-1 [@media(hover:none)]:hidden">Drop recordings anywhere on this page. Each one becomes its own rant.</p>
          <p className="mt-1">From your phone, send them to this folder and they show up here:</p>
          <p className="mt-1 break-all select-all">{status.inbox.path}</p>
          {status.inbox.problems.map((p) => <p key={p.name} role="alert" className="mt-2 text-bad">{p.name}: {p.reason}</p>)}
        </section>
      )}
    </DropArea>
  );
}

/** What the app does, in its own terms: a rant with the parts that count marked, then those parts by weight. */
function Picture() {
  return (
    <div aria-hidden className="select-none">
      <p className="text-lg leading-relaxed text-soft sm:text-xl">
        ok so the offer. <mark>the money is way better</mark>, like honestly it would change things for us. but the commute is over an hour each way and <mark>I hate that</mark>. and my team is great, <mark>I’d miss them</mark>, but it’s been two years of the same stuff
      </p>
      <div className="mt-6 flex flex-wrap items-baseline gap-x-6 gap-y-3 border-t border-ink pt-4 font-display leading-none">
        <span className="text-7xl font-bold sm:text-8xl">Pay</span><span className="text-4xl font-semibold sm:text-5xl">Commute</span><span className="text-3xl font-normal">Team</span><span className="text-xl font-light">Learning</span>
      </div>
    </div>
  );
}
