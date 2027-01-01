import type { Part } from "../../shared/scoring.ts";

/** One option as a stack of floors. A full-height tower is a perfect 5; the sizes come from `parts`. */
export function Tower({ made, index, hot = null, labels = false, onPick, className = "" }: { made: Part[]; /** Where each factor sits in the list, which gives it its colour. */ index: (factorId: string) => number; hot?: string | null; labels?: boolean; onPick?: (factorId: string) => void; className?: string }) {
  return (
    <span aria-hidden className={`flex h-full flex-col-reverse gap-[2px] ${className}`}>
      {made.map((p) => (
        <span
          key={p.factorId} data-f={index(p.factorId)} title={p.known ? p.name : `${p.name}: unknown, counted as 3`} onClick={onPick && (() => onPick(p.factorId))}
          className={`floor flex min-h-0 shrink-0 items-center justify-center overflow-hidden first:rounded-b-none last:rounded-t-[4px] ${p.known ? "" : "unknown"} ${hot && hot !== p.factorId ? "opacity-30" : ""} ${onPick ? "cursor-pointer" : ""}`}
          style={{ height: `calc(${p.size}% - 2px)` }}
        >
          {labels && p.known && p.size >= 7 && <span className="truncate px-1.5 text-sm font-medium">{p.name}</span>}
        </span>
      ))}
    </span>
  );
}
