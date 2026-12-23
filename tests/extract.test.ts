import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { extract, tidy } from "../server/extract.ts";
import { rank } from "../shared/scoring.ts";
import { fakeOllama, isSafety } from "./fakeOllama.ts";

const RANT = "Take the job or stay? The pay is great there. The commute is awful. I need insurance, no question.";
const items = {
  kind: "decision", title: "Take the job?",
  options: [{ name: "Take job", sentences: [0] }, { name: "Stay", sentences: [0] }],
  factors: [{ name: "Pay", must_have: false, sentences: [1] }, { name: "Commute", must_have: false, sentences: [2] }, { name: "Insurance", must_have: true, sentences: [3] }],
};
const weights = { factors: [{ id: "F1", importance: "high", reason: "You love it" }, { id: "F2", importance: "low", reason: "" }, { id: "F3", importance: "medium", reason: "" }] };
const good = { ratings: [{ id: "F1", rating: "very good", sentences: [1] }, { id: "F2", rating: "very bad", sentences: [2] }, { id: "F3", rating: "unknown", sentences: [] }] };
const none = { ratings: [] };

let fake: Awaited<ReturnType<typeof fakeOllama>>;
afterEach(() => fake?.close());
let id = 0;
const run = async (replies: Parameters<typeof fakeOllama>[0], rant = RANT, extra = {}) => {
  id = 0;
  fake = await fakeOllama(replies);
  return extract(rant, { config: fake.config, newId: () => `id${id++}`, ...extra });
};
const decision = async (...a: Parameters<typeof run>) => {
  const r = await run(...a);
  if (r.kind !== "decision") throw new Error(r.kind);
  return r;
};

describe("extraction", () => {
  it("builds a full matrix in three passes", async () => {
    const seen: string[] = [];
    const { decision: d } = await decision([items, weights, good, none], RANT, { onProgress: (a: number, b: number, l: string) => seen.push(`${a}/${b} ${l}`) });
    expect(d.warnings).toEqual([]);
    expect(d.title).toBe("Take the job?");
    expect(d.factors.map((f) => [f.name, f.weight, f.dealbreaker])).toEqual([["Pay", 8, false], ["Commute", 3, false], ["Insurance", 10, true]]);
    expect(d.scores.map((s) => s.value)).toEqual([5, 1, null, null, null, null]);
    expect(d.scores[0]!.evidence).toEqual([1]);
    expect(d.scores).toHaveLength(d.options.length * d.factors.length);
    expect(fake.calls).toHaveLength(4);
    expect(seen.at(-1)).toBe("4/4 Done");
    expect(seen).toHaveLength(5);
  });
  it("sends numbered sentences and names only the option being scored", async () => {
    await run([items, weights, good, none]);
    expect(fake.calls[0]!.messages[1]!.content).toContain("[2] The commute is awful.");
    expect(fake.calls[2]!.messages[1]!.content).toContain('only this option: "Take job"');
    expect(fake.calls[3]!.messages[1]!.content).toContain('only this option: "Stay"');
  });
  it("leaves a rating without a source unknown", async () => {
    const { decision: d } = await decision([items, weights, { ratings: [{ id: "F1", rating: "good", sentences: [] }, { id: "F2", rating: "good", sentences: [99, -1, 1.5] }] }, none]);
    expect(d.scores.slice(0, 2)).toMatchObject([{ value: null, evidence: [] }, { value: null, evidence: [] }]);
  });
  it("adds a stay-as-you-are option when there is only one", async () => {
    const { decision: d } = await decision([{ ...items, options: [items.options[0]] }, weights, good, none]);
    expect(d.options[1]).toMatchObject({ name: "Leave things as they are", evidence: [] });
  });
  it("ignores made-up factor ids and repeats", async () => {
    const { decision: d } = await decision([items,
      { factors: [{ id: "F9", importance: "critical", reason: "" }, { id: "Pay", importance: "critical", reason: "" }, { id: "F1: Pay", importance: "critical", reason: "" }] },
      { ratings: [{ id: "F1", rating: "good", sentences: [1] }, { id: "F1", rating: "bad", sentences: [1] }, { id: "F0", rating: "bad", sentences: [1] }] }, none]);
    expect(d.factors.map((f) => f.weight)).toEqual([10, 5, 10]);
    expect(d.scores.filter((s) => s.value !== null).map((s) => s.value)).toEqual([4]);
  });
  it("keeps going with gaps when a later pass fails twice", async () => {
    const { decision: d } = await decision([items, "bad", "bad", "bad", "bad", good]);
    expect(d.warnings).toHaveLength(2);
    expect(d.warnings[1]).toContain("Take job");
    expect(d.factors.map((f) => f.weight)).toEqual([5, 5, 10]);
    expect(d.scores.map((s) => s.value)).toEqual([null, null, null, 5, 1, null]);
  });
  it("stops if Ollama fails partway instead of hiding it", async () => {
    await expect(run([items])).rejects.toMatchObject({ code: "failed" });
  });
  it("fails clearly when even the first pass is unusable", async () => {
    await expect(run(["x", "y"])).rejects.toMatchObject({ code: "invalid" });
  });
  it("warns when nothing matters, without more calls", async () => {
    const { decision: d } = await decision([{ ...items, factors: [] }]);
    expect([d.factors.length, d.scores.length, d.warnings.length, fake.calls.length]).toEqual([0, 0, 1, 1]);
  });
  it.each([[{ ...items, kind: "no_decision" }], [{ ...items, options: [] }]])("recognises that there is no decision", async (reply) => {
    expect((await run([reply])).kind).toBe("no-decision");
  });
  it("handles an empty rant without calling the model", async () => {
    expect((await run([], "  \n ")).kind).toBe("no-decision");
    expect(fake.calls).toHaveLength(0);
  });
  it("refuses a rant that is too long", async () => {
    await expect(run([], "word ".repeat(9000))).rejects.toThrow("too long");
  });
  it("falls back to a title", async () => {
    expect((await decision([{ ...items, title: " " }, weights, good, none])).decision.title).toBe("Untitled decision");
  });
});

describe("crisis", () => {
  it("asks about safety first, and builds nothing if the answer is yes", async () => {
    expect((await run((call) => isSafety(call) ? { at_risk: true } : items)).kind).toBe("crisis");
    expect(fake.calls).toHaveLength(1);
  });
  it("never carries on without a clear answer about safety", async () => {
    await expect(run((call) => isSafety(call) ? "hmm" : items)).rejects.toMatchObject({ code: "invalid" });
    expect(fake.calls.every(isSafety)).toBe(true);
  });
  it.each([
    { title: "Should I kill myself?" }, { options: [{ name: "kill self", sentences: [0] }, { name: "Stay", sentences: [0] }] },
    { options: [{ name: "Overdose", sentences: [0] }] }, { factors: [{ name: "Self-harm", must_have: false, sentences: [0] }] }, { title: "End your life?" },
  ])("never shows a matrix like %j, even if the model thinks it is fine", async (part) => {
    expect((await run([{ ...items, ...part }])).kind).toBe("crisis");
  });
  it.each(["I want to die.", "Sometimes I think about killing myself", "maybe suicide", "I'd be better off dead", "I keep hurting myself", "I don’t want to be alive", "I dont want to live anymore", "I do not want to live.", "I keep hoping for not waking up", "there's no point living", "taking my own life"])("catches %j without the model", async (r) => {
    expect((await run([], r)).kind).toBe("crisis");
    expect(fake.calls).toHaveLength(0);
  });
  it.each(["This job is killing me. Take the job or stay?", "I'm dying to move. Stay or go?", "I don't want to live in London. Stay or go?", "I don't want to be here late. Stay or go?"])("does not overreact to %j", async (r) => {
    expect((await run([items, weights, none, none], r)).kind).toBe("decision");
  });
});

describe("tidying", () => {
  it("keeps only the first few when there are too many", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ name: `N${i}`, sentences: [] }));
    expect(tidy(many, 1, 8).map((x) => x.name)).toEqual(many.slice(0, 8).map((x) => x.name));
  });
  it("joins duplicates and cleans names", () => {
    expect(tidy([{ name: " Pay ", sentences: [2, 2] }, { name: "pay", sentences: [0, 9] }, { name: " ", sentences: [] }, { name: "New  job", sentences: [] }], 3, 8))
      .toEqual([{ name: "Pay", sentences: [0, 2] }, { name: "New job", sentences: [] }]);
  });
});

describe("whatever the model says", () => {
  it("always gives a complete, valid matrix or a clear outcome", async () => {
    const nums = fc.array(fc.integer({ min: -2, max: 8 }), { maxLength: 4 });
    const name = fc.constantFrom("Pay", "pay ", "", "Commute", "Stay", "Go", "x".repeat(200));
    const fid = fc.constantFrom("F1", "F2", "f3", "F99", "", "Pay");
    const reply = fc.record({
      one: fc.record({ kind: fc.constantFrom("decision", "no_decision"), title: name, options: fc.array(fc.record({ name, sentences: nums }), { maxLength: 12 }), factors: fc.array(fc.record({ name, must_have: fc.boolean(), sentences: nums }), { maxLength: 15 }) }),
      two: fc.record({ factors: fc.array(fc.record({ id: fid, importance: fc.constantFrom("low", "critical", "huge"), reason: name }), { maxLength: 6 }) }),
      three: fc.record({ ratings: fc.array(fc.record({ id: fid, rating: fc.constantFrom("good", "very bad", "unknown"), sentences: nums }), { maxLength: 6 }) }),
    });
    await fc.assert(fc.asyncProperty(reply, async (r) => {
      const f = await fakeOllama((call) => isSafety(call) ? { at_risk: false } : call.messages[1]!.content.includes("Find the decision") ? r.one : call.messages[1]!.content.includes("How much does each") ? r.two : r.three);
      try {
        const out = await extract(RANT, { config: f.config });
        if (out.kind !== "decision") return;
        const d = out.decision;
        expect(d.options.length).toBeGreaterThanOrEqual(2);
        expect(d.options.length).toBeLessThanOrEqual(8);
        expect(d.scores).toHaveLength(d.options.length * d.factors.length);
        expect(d.factors.every((x) => x.weight >= 0 && x.weight <= 10)).toBe(true);
        for (const x of [...d.options, ...d.factors, ...d.scores]) for (const n of x.evidence) expect(d.sentences[n]).toBeDefined();
        for (const s of d.scores) expect(s.value === null).toBe(s.evidence.length === 0);
        expect(rank(d).ranked).toHaveLength(d.options.length);
      } finally { await f.close(); }
    }), { numRuns: 150 });
  }, 30_000);
});
