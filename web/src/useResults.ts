import { useEffect, useRef, useState } from "react";
import type { RantView } from "../../shared/api.ts";
import { verdict } from "../../shared/explain.ts";
import { parts, rank, type Part } from "../../shared/scoring.ts";
import { api } from "./api.ts";

/** `towers` is empty until you have checked what the AI heard, so home never gives the result away early. */
export interface Result { text: string; factors: string[]; towers: { id: string; out: boolean; made: Part[] }[] }

/** How each decision came out, for the list of rants. Only the newest are looked up, once per visit. */
export function useResults(rants: RantView[] | null, newest = 40): Record<string, Result> {
  const [results, setResults] = useState<Record<string, Result>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const id of (rants ?? []).slice(0, newest).flatMap((r) => r.decisionId ?? [])) {
      if (asked.current.has(id)) continue;
      asked.current.add(id);
      api.decision(id).then(({ decision: d }) => {
        const r = rank(d);
        const made: Result = d.reviewed ? { text: verdict(r).headline, factors: d.factors.map((f) => f.id), towers: d.options.map((o) => ({ id: o.id, out: !!r.ranked.find((x) => x.optionId === o.id)?.failed.length, made: parts(d, o.id) })) } : { text: "Ready for you to check", factors: [], towers: [] };
        setResults((all) => ({ ...all, [id]: made }));
      }, () => {}); // without it the list still says "Decision ready"
    }
  }, [rants, newest]);
  return results;
}
