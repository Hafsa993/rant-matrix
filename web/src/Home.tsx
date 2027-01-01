import { useCallback, useEffect, useState } from "react";
import type { RantView, Status } from "../../shared/api.ts";
import { api } from "./api.ts";
import { go } from "./App.tsx";
import { DropArea } from "./DropArea.tsx";
import { Tower } from "./Towers.tsx";
import { useResults, type Result } from "./useResults.ts";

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
  if (r.outcome === "crisis") return "Support lines are inside";
  if (r.decisionId) return "Decision ready";
  if (r.outcome === "no-decision") return "No decision found";
  if (r.source !== "typed" && r.text) return "Transcribed. Check it, then build the matrix";
  return "Not analysed yet";
}

/** Only these show how they came out. Someone at risk gets support first, even if there is a matrix from before. */
const settled = (r: RantView) => !active(r) && r.job?.state !== "failed" && r.outcome !== "crisis";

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
  const results = useResults(rants);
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
          <ul className={shown.length ? "grid gap-x-6 gap-y-8 sm:grid-cols-2 lg:grid-cols-3" : ""} aria-label="Your rants" hidden={!shown.length}>
            {shown.map((r) => (
              <li key={r.id}>
                <a className="group grid gap-1" href={r.decisionId && !active(r) && r.outcome !== "crisis" ? `#/decision/${r.decisionId}` : `#/rant/${r.id}`}>
                  <Scene result={settled(r) ? results[r.decisionId ?? ""] : undefined} />
                  <span className="mt-2 line-clamp-2 decoration-2 underline-offset-4 group-hover:underline font-display text-2xl leading-tight font-bold">{r.title ?? (r.text.slice(0, 140) || "Voice memo")}</span>
                  <span>{(settled(r) && results[r.decisionId ?? ""]?.text) || rantState(r)}</span>
                  <time className="text-sm text-soft" dateTime={new Date(r.createdAt).toISOString()}>{new Date(r.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</time>
                </a>
              </li>
            ))}
          </ul>
          <p className="mt-10"><a className="link" href="/api/backup" download>Save a backup</a></p>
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

/** A decision seen from far away. Empty until there is a result to show. */
function Scene({ result }: { result: Result | undefined }) {
  return (
    <span aria-hidden className="flex h-32 items-end justify-center gap-4 border-b-2 border-ink bg-sky px-6 pt-5">
      {result?.towers.slice(0, 6).map((t) => <Tower key={t.id} made={t.made} index={(id) => result.factors.indexOf(id)} className={`w-10 ${t.out ? "opacity-35" : ""}`} />)}
    </span>
  );
}

/** What the app does: the words that count, and what they build. */
function Picture() {
  const made = (sizes: number[]) => sizes.map((size, i) => ({ factorId: String(i), name: ["Pay", "Commute", "Team"][i]!, known: true, size }));
  return (
    <div aria-hidden className="bg-sky px-6 pt-6 select-none sm:px-10 sm:pt-10">
      <p className="text-lg leading-relaxed">
        ok so the offer. <mark data-f="0">the money is way better</mark>, like honestly it would change things for us. but <mark data-f="1">the commute is over an hour</mark> each way. and my team is great, <mark data-f="2">I’d miss them</mark>
      </p>
      <div className="mt-8 flex h-64 items-end justify-center gap-6 border-b-2 border-ink">
        {[[46, 12, 14], [14, 30, 34]].map((x, i) => <Tower key={i} made={made(x)} index={Number} labels className="w-28" />)}
      </div>
      <div className="flex justify-center gap-6 py-3 font-display text-xl font-bold"><span className="w-28 text-center">New job</span><span className="w-28 text-center">Stay</span></div>
    </div>
  );
}
