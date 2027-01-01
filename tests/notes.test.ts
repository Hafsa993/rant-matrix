import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { MAX_NOTE, splitNotes } from "../server/notes.ts";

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
