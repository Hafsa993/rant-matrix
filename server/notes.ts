import type { Watch } from "./ollama.ts";

/** Longest note kept with one score or weight. */
export const MAX_NOTE = 600;

/** Keeps the model's notes for the answer that was accepted, not for one it had to redo. */
export function listen(): { watch: Watch; heard: () => string } {
  let text = "";
  return { watch: { onThinking: (soFar) => { text = soFar; }, onRetry: () => { text = ""; } }, heard: () => text };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Words before the subject of a line, as in "So for Pay: bad". */
const LEAD = /^(?:(?:so|for|now|next|then|also|and|but|thus|factors?|ratings?)\b[\s:,-]*)+/i;
/** Lines about the form of the answer, which say nothing about the person. */
const FORM = /\b(?:json|provide|output|return|citations?|cite|\d+ words|sentence numbers?|we need|need to)\b|<=|\bfrom\s+(?:sentences?\s*)?\[|\]\s*(?:maybe\s+)?support|^(?:so )?(?:assign|all (?:high|medium|low|critical|factors)|others?|use|reasons?|let['’]s)\b/i;
/** The model often copies out the rant first. Those words are shown already. */
const COPIED = /^(?:sentences?:?\s*)?\[\d+\]/i;
const CITE = /,?\s*\bcite\s+(?:sentences?\s*)?\[\d+\](?:\s*(?:,|and|&)\s*\[\d+\])*/gi;
const CITATION = /\(?(?:\b(?:sentences?|from)\s*)?\[\d+\](?:\s*(?:,|and|&|-)?\s*\[\d+\])*\)?|\(sentences? \d+\)/gi;

/**
 * Hands each line of the model's notes to the factor it is about. A line belongs to the factor it starts with,
 * or else the one being discussed, or else those it names. Returns one note per factor, empty where nothing was said.
 */
export function splitNotes(text: string, names: string[]): string[] {
  const words = names.flatMap((n) => n.toLowerCase().split(/\s+/));
  const parts = names.map((name, i) => {
    const full = `F${i + 1}\\b(?:\\s*[:(-]?\\s*${escape(name)}(?!\\w)\\)?)?|${escape(name)}(?!\\w)(?:\\s*\\(F${i + 1}\\))?`;
    // "Installation:" is enough for "Installation time", when no other name has that word.
    const short = name.toLowerCase().split(/\s+/)[0]!;
    const only = short.length > 3 && words.filter((w) => w === short).length === 1;
    return {
      anywhere: new RegExp(`(?<!\\w)(?:${full})`, "i"),
      start: new RegExp(`^(?:${full}${only ? `|${escape(short)}(?=\\s*:)` : ""})\\s*(?:[:=-]+\\s*)?`, "i"),
      doubled: new RegExp(`\\bF${i + 1}\\b[\\s:]*(?=${escape(name)}(?!\\w))`, "gi"),
    };
  });
  /** The factor a line starts with. The longest match, so "Work from home" isn't taken for "Work". */
  const headOf = (line: string) => parts.map((p, i) => ({ i, head: p.start.exec(line)?.[0] ?? "" })).filter((x) => x.head).sort((a, b) => b.head.length - a.head.length)[0];
  const tidy = (line: string) => parts.reduce((t, p) => t.replace(p.doubled, ""), line.replace(CITATION, " "))
    .replace(/\bF(\d+)\b/g, (all, n) => names[n - 1] ?? all).replace(/\s+([.,;?])/g, "$1").replace(/\s+/g, " ").trim();
  const out = names.map(() => [] as string[]);
  let now: number[] = names.length === 1 ? [0] : [];
  const named = (line: string) => parts.flatMap((p, i) => (p.anywhere.test(line) ? [i] : []));
  /** More than two at once is an overview, and about none of them. */
  const few = (hits: number[]) => (hits.length > 2 ? [] : hits);
  const take = (line: string) => {
    let bare = line.replace(LEAD, "");
    let found = headOf(bare);
    if (!found) {
      // "For the bakery: Pay: good" is about Pay.
      const rest = bare.replace(/^[^:]{1,40}:\s*/, "").replace(LEAD, "");
      if ((found = headOf(rest))) bare = rest;
    }
    const hits = named(line);
    if (found) now = [found.i];
    else if (hits.length > 2 || (hits.length && !hits.some((i) => now.includes(i)))) now = few(hits);
    // "Commute: too long" loses its label, but "Commute is too long" needs it.
    const said = tidy(found ? (/[:=-]\s*$/.test(found.head) ? bare.slice(found.head.length) : bare) : line);
    for (const i of now) if (/\p{L}{2}/u.test(said) && said.replace(/\W+$/, "").toLowerCase() !== names[i]!.toLowerCase() && !out[i]!.includes(said)) out[i]!.push(said[0]!.toUpperCase() + said.slice(1));
  };
  for (const raw of text.split(/(?<=[.!?;]["”]?)\s+|\n+/)) {
    const line = raw.replace(CITE, "").trim();
    if (!line || COPIED.test(line)) continue;
    if (FORM.test(line)) {
      const head = headOf(line.replace(LEAD, "")), hits = named(line);
      if (head) now = [head.i];
      else if (hits.length) now = few(hits);
      continue;
    }
    // "Pay good, rent bad" is one line about each.
    const pieces: string[] = [];
    let last = headOf(line.replace(LEAD, ""))?.i;
    for (const p of line.split(/,\s+/)) {
      const i = headOf(p)?.i;
      if (!pieces.length || (last !== undefined && i !== undefined && i !== last)) pieces.push(p);
      else pieces[pieces.length - 1] += `, ${p}`;
      last = last === undefined ? last : i ?? last;
    }
    pieces.forEach((p) => take(/[.!?;]["”]?$/.test(p) ? p : `${p}.`));
    if (pieces.length > 2) now = [];
  }
  return out.map((lines) => {
    let note = "";
    for (const l of lines) { if (note.length + l.length >= MAX_NOTE) break; note += (note && " ") + l; }
    return note;
  });
}
