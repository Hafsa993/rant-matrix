import type { Ranking, TippingPoint } from "./scoring.ts";
import type { Decision } from "./types.ts";

export const SCORE_WORDS = ["very bad", "bad", "okay", "good", "very good"] as const;
export const scoreWord = (v: number | null) => (v === null ? "unknown" : SCORE_WORDS[v - 1]!);

const list = (names: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(names);

/** The headline and the sentences under it, with a warning when the leader could still fail a must-have. */
export function verdict(r: Ranking): { headline: string; detail: string } {
  const { headline, detail } = basic(r);
  const risks = r.leader?.outcomes?.filter((x) => x.failed.length) ?? [];
  return { headline, detail: [detail, ...risks.map((x) => `But if “${x.name}” happens${x.chance === null ? "" : ` (${x.chance}% likely)`}, it fails a must-have: ${list(x.failed)}.`)].join(" ") };
}

function basic(r: Ranking): { headline: string; detail: string } {
  const a = r.leader?.name ?? "";
  const b = r.runnerUp?.name ?? "";
  switch (r.status) {
    case "needs-options":
      return { headline: "Add another option", detail: "A comparison needs at least two. “Do nothing” counts." };
    case "needs-factors":
      return { headline: "Add something that matters", detail: "Without factors there is nothing to compare on." };
    case "no-weights":
      return { headline: "Nothing matters yet", detail: "Every weight is 0. Raise at least one slider." };
    case "all-ruled-out":
      return { headline: "Every option fails a must-have", detail: "Relax a must-have or add another option." };
    case "one-left":
      return {
        headline: `${a} is the only one left`,
        detail: r.leader!.unconfirmed.length
          ? `The others fail a must-have. Check ${list(r.leader!.unconfirmed)} for ${a} first.`
          : "Every other option fails a must-have.",
      };
    case "tie":
      return { headline: "It’s a tie", detail: `${a} and ${b} score the same.` };
    case "too-close":
      return { headline: "Too close to call", detail: `${a} is barely ahead of ${b}. Treat them as equal.` };
    case "unsettled":
      return {
        headline: `${a} leads, but it isn’t settled`,
        detail: r.leader!.unconfirmed.length
          ? `You haven’t said whether ${a} meets a must-have: ${list(r.leader!.unconfirmed)}.`
          : r.ranked.some((x) => !x.failed.length && x.outcomes?.some((o) => o.chance === null))
            ? "You haven’t said how likely each outcome is, and that could change the winner."
            : "Filling in the unknowns could change the winner.",
      };
    case "clear":
      return { headline: `${a} comes out ahead`, detail: `It leads ${b} by ${r.gap!.toFixed(1)} points out of 5.` };
  }
}

export interface AiSide { reason?: string; notes?: string; unbacked?: true }
/** What the AI said about a weight, or about a score when there is an option too. Nothing once you have set it yourself, because it no longer explains it. */
export function aiSide(d: Decision, factorId: string, optionId?: string): AiSide | null {
  if (optionId) {
    const s = d.scores.find((x) => x.optionId === optionId && x.factorId === factorId);
    return s?.origin === "ai" && (s.notes || s.unbacked) ? { ...(s.notes && { notes: s.notes }), ...(s.unbacked && { unbacked: true }) } : null;
  }
  const f = d.factors.find((x) => x.id === factorId);
  return f?.weightOrigin === "ai" && (f.reason || f.notes) ? { ...(f.reason && { reason: f.reason }), ...(f.notes && { notes: f.notes }) } : null;
}

export const tippingText = (t: TippingPoint) =>
  `${t.newLeaderName} wins if ${t.factorName} ${t.direction === "down" ? "drops" : "rises"} to ${t.at}`;
