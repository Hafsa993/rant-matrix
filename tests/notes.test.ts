import * as fc from "fast-check";
import type { ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { extract } from "../server/extract.ts";
import { MAX_NOTE, splitNotes } from "../server/notes.ts";
import { briefing } from "../server/advise.ts";
import { applyEdit } from "../shared/edits.ts";
import { aiSide } from "../shared/explain.ts";
import { mergeRerun } from "../shared/merge.ts";
import type { Decision } from "../shared/types.ts";
import { fakeOllama, isSafety, isWays, type Call } from "./fakeOllama.ts";

const BAKERY = ["Pay", "Commute", "Morning person", "Rent"];

describe("handing the AI’s notes to the factors", () => {
  it("splits real notes that number the factors", () => {
    expect(splitNotes("We need ratings for Bakery job. Sentences: F1 Pay: bakery pays a lot more [2] good. F2 Commute: drive forty minutes, up at 4am, not morning person. Commute is long and early. So bad. Sentences [3],[4]. F3 Morning person: not morning person [4] so bad. F4 Rent: rent up, money matters, bakery pays more so good. Sentence [5] indicates money matters. So good. Provide JSON.", BAKERY)).toEqual([
      "Bakery pays a lot more good.",
      "Drive forty minutes, up at 4am, not morning person. Commute is long and early. So bad.",
      "Not morning person so bad.",
      "Rent up, money matters, bakery pays more so good. So good.",
    ]);
  });
  it("stays with the factor being discussed when a line mentions another one too", () => {
    const [pay, , , rent] = splitNotes("So for Pay: library bad. Rent: library? rent up, money matters. But library pay bad, rent up. So library not good.", BAKERY);
    expect(pay).toBe("Library bad.");
    expect(rent).toContain("But library pay bad, rent up. So library not good.");
  });
  it("leaves out copied sentences, the form of the answer and lines about every factor", () => {
    expect(splitNotes("[0] the pay is bad. We need to rate. Pay: good. Provide JSON. All high. So rate Pay, Commute, Team.", ["Pay", "Commute", "Team"])).toEqual(["Good.", "", ""]);
  });
  const names = ["Pay", "Commute", "Team"];
  it("splits one line about two factors, and ends each part", () => {
    expect(splitNotes("So F1 good, F2 bad, and far.", names)).toEqual(["Pay good.", "Commute bad, and far.", ""]);
    expect(splitNotes("Pay is low, pay matters.", names)[0]).toBe("Pay is low, pay matters.");
  });
  it("gives an overview of every factor to none of them", () => {
    expect(splitNotes("Pay: good. They weigh pay, commute and team. Hard to say.", names)).toEqual(["Good.", "", ""]);
    expect(splitNotes("So F1 good, F2 bad, F3 good. The rest is fine.", names)).toEqual(["Pay good.", "Commute bad.", "Team good."]);
  });
  it("follows the topic through a line it leaves out", () => {
    expect(splitNotes("Pay: good. Cite sentences: commute. It is far.", names)).toEqual(["Good.", "It is far.", ""]);
    expect(splitNotes('Pay: good. Reason: "You want more." Commute: bad.', names)).toEqual(["Good.", "Bad.", ""]);
    expect(splitNotes("F1 pay bad (low) cite [0].", names)[0]).toBe("Pay bad (low).");
  });
  it("knows a factor by its first word, unless two share it", () => {
    expect(splitNotes("Installation: three weeks.", ["Cost", "Installation time"])).toEqual(["", "Three weeks."]);
    expect(splitNotes("Travel: three hours.", ["Travel time", "Travel cost"])).toEqual(["", ""]);
  });
  it("doesn’t repeat a name that comes with its number", () => {
    expect(splitNotes("Pay (F1): low.", names)[0]).toBe("Low.");
  });
  it("finds the factor after the name of the option", () => {
    expect(splitNotes("For the bakery: Pay: better.", names)[0]).toBe("Better.");
  });
  it("gives everything to the only factor there is", () => {
    expect(splitNotes("The barn is cheap. So good.", ["Budget"])).toEqual(["The barn is cheap. So good."]);
  });
  it("prefers the longer name, and doesn’t find names inside other words", () => {
    expect(splitNotes("Work from home: great. Work: dull.", ["Work", "Work from home"])).toEqual(["Dull.", "Great."]);
    expect(splitNotes("They repay it. It paid off.", ["Pay", "Rent"])).toEqual(["", ""]);
    expect(splitNotes("C++ (jobs)?: fine.", ["C++ (jobs)?"])).toEqual(["Fine."]);
  });
  it("writes names in place of numbers", () => {
    expect(splitNotes("Pay: same as F2, good.", ["Pay", "Rent"])[0]).toBe("Same as Rent, good.");
    expect(splitNotes("F1 Pay good. F2 is bad.", ["Pay", "Rent"])).toEqual(["Pay good.", "Rent is bad."]);
    expect(splitNotes("Pay: see F9.", ["Pay", "Rent"])[0]).toBe("See F9.");
  });
  it("keeps whole lines within the limit, whatever it is given", () => {
    const long = splitNotes(`Pay: start. ${Array.from({ length: 200 }, (_, i) => `Point number ${i} here.`).join(" ")}`, ["Pay"])[0]!;
    expect(long.length).toBeLessThanOrEqual(MAX_NOTE);
    expect(long).toMatch(/^Start\. .*here\.$/);
    fc.assert(fc.property(fc.string({ maxLength: 400, unit: fc.constantFrom("F1", "F2", "[1]", ":", ". ", " ", "Pay", "a", "\n", "(", "So ") }), fc.array(fc.string({ minLength: 1, maxLength: 12 }), { maxLength: 4 }), (text, names) => {
      const out = splitNotes(text, names);
      expect(out).toHaveLength(names.length);
      for (const n of out) expect(n.length).toBeLessThanOrEqual(MAX_NOTE);
    }));
  });
});

const RANT = "Take the job or stay? The pay is great there. The commute is awful.";
const replies = (call: Call): object => {
  const ask = call.messages[1]!.content;
  if (isSafety(call)) return { at_risk: false };
  if (isWays(call)) return { options: [] };
  if (ask.includes("Find the decision")) return { kind: "decision", title: "Take the job?", options: [{ name: "Take job", sentences: [0] }, { name: "Stay", sentences: [0] }], factors: [{ name: "Pay", must_have: false, sentences: [1] }, { name: "Commute", must_have: false, sentences: [2] }] };
  if (ask.includes("How much does each")) return { factors: [{ id: "F1", importance: "high", reason: "You call it great." }, { id: "F2", importance: "medium", reason: "" }] };
  return ask.includes('only this option: "Take job"') ? { ratings: [{ id: "F1", rating: "very good", sentences: [1] }, { id: "F2", rating: "bad", sentences: [2] }] } : { ratings: [{ id: "F1", rating: "bad", sentences: [] }, { id: "F2", rating: "unknown", sentences: [] }] };
};
let fake: Awaited<ReturnType<typeof fakeOllama>>;
afterEach(() => fake?.close());
/** The model thinks aloud before each answer. `say` may also give the answer. */
const run = async (say: (call: Call, n: number) => string | { notes: string; answer: string }, rant = RANT) => {
  fake = await fakeOllama((call, n) => (res: ServerResponse) => {
    const said = say(call, n);
    const { notes, answer } = typeof said === "string" ? { notes: said, answer: JSON.stringify(replies(call)) } : said;
    for (const w of notes.match(/.{1,9}/gs) ?? []) res.write(`${JSON.stringify({ message: { content: "", thinking: w } })}\n`);
    res.end(`${JSON.stringify({ message: { content: answer }, done: true })}\n`);
  });
  return extract(rant, { config: fake.config });
};
const matrix = async (...a: Parameters<typeof run>): Promise<Decision> => {
  const r = await run(...a);
  if (r.kind !== "decision") throw new Error(r.kind);
  return r.decision;
};
const isRating = (call: Call, option = "") => call.messages[1]!.content.includes(`Rate only this option: "${option}`);
const isWeighing = (call: Call) => call.messages[1]!.content.includes("How much does each");
const ids = (d: Decision) => ({ pay: d.factors[0]!.id, commute: d.factors[1]!.id, job: d.options[0]!.id, stay: d.options[1]!.id });
const thinkAloud = (call: Call) => (isWeighing(call) ? "Pay: they call it great, high. Commute: awful, medium." : isRating(call, "Take job") ? "F1 Pay: great there. F2 Commute: awful, so bad." : isRating(call, "Stay") ? "Pay: probably worse. Commute: not mentioned." : "Only a secret remark.");

describe("keeping the notes", () => {
  it("puts them with the weight and the score they explain", async () => {
    const d = await matrix(thinkAloud);
    const { pay, commute, job, stay } = ids(d);
    expect(aiSide(d, pay)).toEqual({ reason: "You call it great.", notes: "They call it great, high." });
    expect(aiSide(d, commute)).toEqual({ notes: "Awful, medium." });
    expect(aiSide(d, pay, job)).toEqual({ notes: "Great there." });
    expect(aiSide(d, commute, job)).toEqual({ notes: "Awful, so bad." });
    // The model said "bad" without a sentence, so the code left it unknown.
    expect(d.scores.find((s) => s.optionId === stay && s.factorId === pay)).toMatchObject({ value: null, unbacked: true });
    expect(aiSide(d, pay, stay)).toEqual({ notes: "Probably worse.", unbacked: true });
    expect(aiSide(d, commute, stay)).toEqual({ notes: "Not mentioned." });
    // Nothing from the safety question or the others, and nothing goes back to the AI.
    expect(JSON.stringify(d)).not.toContain("secret remark");
    expect(briefing(d)).not.toContain("Probably worse");
  });
  it("has none when the model doesn’t think aloud", async () => {
    const d = await matrix(() => "");
    expect(JSON.stringify(d)).not.toContain('"notes"');
  });
  it("keeps only the notes of the answer that was accepted", async () => {
    let tries = 0;
    const d = await matrix((call) => (isRating(call, "Take job") && tries++ === 0 ? { notes: "Pay: first thought. Commute: first thought.", answer: "no json" } : isRating(call, "Take job") ? "Pay: second thought." : ""));
    const { pay, commute, job } = ids(d);
    expect(aiSide(d, pay, job)).toEqual({ notes: "Second thought." });
    expect(aiSide(d, commute, job)).toBeNull();
    let again = 0;
    const silent = await matrix((call) => (isRating(call, "Take job") && again++ === 0 ? { notes: "Pay: first thought.", answer: "no json" } : ""));
    expect(JSON.stringify(silent)).not.toContain("irst thought");
  });
  it.each(["They may hurt themselves.", "Maybe suicidal.", "They said they want to die."])("throws away everything from a question whose notes say “%s”", async (bad) => {
    const d = await matrix((call) => (isRating(call, "Take job") || isWeighing(call) ? `Pay: great there. ${bad} Commute: awful.` : thinkAloud(call)));
    const { pay, commute, job, stay } = ids(d);
    expect([aiSide(d, pay, job), aiSide(d, commute, job), aiSide(d, commute)]).toEqual([null, null, null]);
    expect(aiSide(d, pay)).toEqual({ reason: "You call it great." });
    expect(aiSide(d, pay, stay)).not.toBeNull();
  });
  it("keeps nothing when no matrix is made", async () => {
    const crisis = await run((call) => (isSafety(call) ? { notes: "Worrying.", answer: '{"at_risk":true}' } : "Pay: x."));
    expect(crisis).toEqual({ kind: "crisis", sentences: expect.any(Array) });
  });
});

describe("notes after a change", () => {
  it("go when you set the value yourself, and stay with what wasn’t touched", async () => {
    const d = await matrix(thinkAloud);
    const { pay, commute, job, stay } = ids(d);
    const scored = applyEdit(d, { type: "score", optionId: stay, factorId: pay, value: 2 });
    expect(aiSide(scored, pay, stay)).toBeNull();
    expect(JSON.stringify(scored)).not.toContain("Probably worse");
    expect(aiSide(scored, pay, job)).not.toBeNull();
    expect(aiSide(applyEdit(d, { type: "weight", factorId: pay, weight: 1 }), pay)).toBeNull();
    const joined = applyEdit(d, { type: "merge-factors", from: pay, into: commute });
    expect(aiSide(joined, commute)).toEqual({ reason: "You call it great.", notes: "They call it great, high." });
    expect(aiSide(joined, commute, job)).toEqual({ notes: "Awful, so bad." });
  });
  it("are replaced when the rant is read again, except where your score is kept", async () => {
    const d = await matrix(thinkAloud);
    const { pay, commute, job } = ids(d);
    const yours = applyEdit(d, { type: "score", optionId: job, factorId: pay, value: 1 });
    const fresh = await matrix((call) => (isWeighing(call) ? "Commute: new weight note." : isRating(call, "Take job") ? "Pay: new pay note. Commute: new commute note." : ""));
    const m = mergeRerun(yours, fresh);
    expect(aiSide(m, pay, job)).toBeNull();
    expect(aiSide(m, commute, job)).toEqual({ notes: "New commute note." });
    expect(aiSide(m, commute)).toEqual({ notes: "New weight note." });
    expect(aiSide(m, pay)).toEqual({ reason: "You call it great." });
  });
  it("are simply missing from older decisions", async () => {
    const d = await matrix(thinkAloud);
    const older = JSON.parse(JSON.stringify(d, (k, v) => (k === "notes" || k === "unbacked" ? undefined : v))) as Decision;
    expect(aiSide(older, ids(d).commute)).toBeNull();
    expect(aiSide(older, ids(d).pay, ids(d).job)).toBeNull();
  });
});
