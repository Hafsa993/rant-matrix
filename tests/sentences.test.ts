import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { splitSentences } from "../shared/sentences.ts";

const words = (s: string) => s.split(/\s+/).filter(Boolean);

describe("splitting a rant", () => {
  it("splits on punctuation and new lines", () => {
    expect(splitSentences("I hate it. Do I go? Yes!\nMaybe\n\nnot")).toEqual(["I hate it.", "Do I go?", "Yes!", "Maybe", "not"]);
  });
  it("handles empty input", () => expect(splitSentences(" \n\t ")).toEqual([]));
  it("breaks unpunctuated speech at joining words", () => {
    const parts = splitSentences("so um I got this offer and the money is really good like way better than now but the commute is terrible it is over an hour and I would never see my kids so I do not know what to do anymore honestly");
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => words(p).length <= 32)).toBe(true);
    expect(parts.slice(1).every((p) => /^(and|but|so)\b/.test(p))).toBe(true);
  });
  it("allows exactly 32 words but not 33", () => {
    const run = (n: number) => splitSentences(Array(n).fill("word").join(" ")).map((p) => words(p).length);
    expect(run(32)).toEqual([32]);
    expect(run(33)).toEqual([32, 1]);
  });
  it("copes with other scripts", () => {
    expect(splitSentences("نوکری اچھی ہے۔ مگر سفر لمبا ہے۔").length).toBeGreaterThanOrEqual(1);
    expect(splitSentences("去还是留？我不知道。")).toEqual(["去还是留？", "我不知道。"]);
  });
  it("keeps every word in order, in pieces of at most 32 words", () => fc.assert(fc.property(
    fc.array(fc.constantFrom("a", "but", "and", "ok,", "end.", "why?", "I", "\n", "so", "don't", "3.5", "é"), { maxLength: 300 }),
    (ws) => {
      const parts = splitSentences(ws.join(" "));
      expect(words(parts.join(" "))).toEqual(words(ws.join(" ")));
      expect(parts.every((p) => p && words(p).length <= 32)).toBe(true);
    })));
});
