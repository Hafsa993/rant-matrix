const MAX_WORDS = 32;
const MIN_WORDS = 8;
const JOINERS = new Set(["but", "and", "so", "because", "then", "also", "plus", "or", "although", "anyway"]);

/** Speech often has no punctuation, so very long runs are broken at joining words. */
function breakLongRun(sentence: string): string[] {
  const words = sentence.split(/\s+/).filter(Boolean);
  const parts: string[] = [];
  let start = 0;
  while (words.length - start > MAX_WORDS) {
    let cut = start + MAX_WORDS;
    for (let i = start + MAX_WORDS; i >= start + MIN_WORDS; i--) {
      const word = words[i]!.toLowerCase().replace(/[^\p{L}]/gu, "");
      if (JOINERS.has(word) || words[i - 1]!.endsWith(",")) { cut = i; break; }
    }
    parts.push(words.slice(start, cut).join(" "));
    start = cut;
  }
  parts.push(words.slice(start).join(" "));
  return parts;
}

/** Splits a rant into numbered pieces. Every word is kept, in order. */
export function splitSentences(text: string): string[] {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });
  return text
    .split(/\r?\n+/)
    .flatMap((line) => [...segmenter.segment(line)].map((s) => s.segment.trim()))
    .filter(Boolean)
    .flatMap(breakLongRun);
}
