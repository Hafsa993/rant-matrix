import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { advise, briefing, covers, partialReply, toEdits, wrongReasons } from "../server/advise.ts";
import { buildApp } from "../server/app.ts";
import { Store } from "../server/store.ts";
import { describeChange, fingerprint, suggestions, type ChatMessage, type ChatView } from "../shared/chat.ts";
import { applyEdit } from "../shared/edits.ts";
import { sampleDecision as d } from "../shared/sample.ts";
import { fakeOllama, isSafety, type Call } from "./fakeOllama.ts";
import { fakeVoice } from "./fakeVoice.ts";
import { answers } from "./script.ts";

const msg = (role: "user" | "assistant", text: string, crisis = false): ChatMessage => ({ id: 1, role, text, crisis, changes: [], basis: "" });
const none = { option: "", reasons_for: [], reasons_against: [] };
let fake: Awaited<ReturnType<typeof fakeOllama>>;
afterEach(() => fake?.close());
const say = async (reply: object, history = [msg("user", "What should I do?")]) => {
  fake = await fakeOllama(() => ({ leaning: none, ...(reply as object) }));
  return advise(d, history, { config: fake.config });
};
const asked = () => fake.calls.at(-1)!;

describe("what the model is told", () => {
  it("includes the finished sums, the gaps and what you hoped for", () => {
    const b = briefing({ ...d, gut: "o2" });
    for (const s of ["I hate that", "\nCommute: weight 7", "Health insurance: weight 10, must-have", "Northwind offer (total 3.8 of 5)\n  very good: Pay, Health insurance\n  good: Learning\n  very bad: Commute\n  unknown: Team", "Too close to call", "Go freelance wins", "hoped for: Stay put"]) expect(b).toContain(s);
    expect(briefing(d)).not.toContain("hoped for");
  });
  it("marks ruled-out options and copes with an empty matrix", () => {
    expect(briefing(applyEdit(d, { type: "score", optionId: "o3", factorId: "f5", value: 1 }))).toContain("Go freelance (ruled out, fails: Health insurance)");
    expect(briefing({ ...d, options: [], factors: [], scores: [], sentences: [] })).toContain("(none yet)");
  });
});

describe("answers", () => {
  it("streams the text, and leaves terms like F1 visa as they are", async () => {
    const seen: string[] = [];
    const parts = ['{"leaning":{"option":"","reasons_for":[],"reasons_against":[]},"reply":"Your F1 visa matt', 'ers most. O2 has poor signal.","changes":[]}'].map((content) => `${JSON.stringify({ message: { content } })}\n`);
    fake = await fakeOllama(() => (res) => { res.write(parts[0]); setTimeout(() => res.end(`${parts[1]}{"done":true}`), 80); });
    const r = await advise(d, [msg("user", "What should I do?")], { config: fake.config, onStep: (p, t) => { if (p === "writing") seen.push(t); } });
    expect(r).toEqual({ text: "Your F1 visa matters most. O2 has poor signal.", crisis: false, changes: [] });
    expect(seen).toEqual(["Your F1 visa matt", r.text]);
  });
  it("sends the conversation in order, without crisis replies, and only the latest part", async () => {
    await say({ reply: "ok", changes: [] }, [msg("user", "old one"), msg("assistant", "", true), ...Array.from({ length: 13 }, (_, i) => msg(i % 2 ? "assistant" : "user", `m${i}`))]);
    const sent = asked().messages.slice(1);
    expect(sent).toHaveLength(12);
    expect(sent.at(-1)!.content).toMatch(/^m12\n[\s\S]*Too close to call/);
    expect(sent[0]).toEqual({ role: "assistant", content: "m1" }); // not as "changes: none", which teaches it to suggest nothing
  });
  it("leaves a support message out of what the model sees", async () => {
    await say({ reply: "ok", changes: [] }, [msg("user", "first"), msg("assistant", "", true), msg("user", "second")]);
    expect(asked().messages.slice(1).map((m) => m.role)).toEqual(["user", "user"]);
  });
  it("tries again when the reply is empty", async () => {
    fake = await fakeOllama((_call, n) => n < 2 ? { leaning: none, reply: n < 1 ? "..." : " ", changes: [] } : { leaning: none, reply: "Better.", changes: [] });
    expect((await advise(d, [msg("user", "hi")], { config: fake.config })).text).toBe("Better.");
  });
  it("sends back reasons that contradict the matrix, and accepts the corrected answer", async () => {
    const bad = { leaning: { option: "stay put", reasons_for: ["Team", "Learning"], reasons_against: ["Commute"] }, reply: "Stay, you’re learning a lot.", changes: [] };
    const good = { leaning: { option: "Stay put", reasons_for: ["Team"], reasons_against: ["Learning", "Pay"] }, reply: "Stay for the team.", changes: [] };
    fake = await fakeOllama((_call, n) => n < 1 ? bad : good);
    const seen: string[] = [];
    expect((await advise(d, [msg("user", "hi")], { config: fake.config, onStep: (p, t) => { if (p === "writing") seen.push(t); } })).text).toBe("Stay for the team.");
    expect(seen.join()).not.toContain("learning a lot");
    expect(seen.at(-1)).toBe("Stay for the team.");
    const told = asked().messages.at(-1)!.content;
    expect(told).toContain("Learning is very bad for Stay put, so it can't be a reason for it.");
    expect(told).toContain("Commute is good for Stay put, so it can't be a reason against it.");
    expect(told).not.toContain("Team is");
    await fake.close();
    await expect(say(bad)).rejects.toMatchObject({ code: "invalid" });
  });
  it("may reason from what you just said, and keeps its suggestions", async () => {
    const seen: string[] = [];
    const reply = { news: [{ factor: "Family", belongs: "new", weight: "8", why: "Only one is near them." }, { factor: "Team", belongs: "existing", weight: "", why: "You met them." }, { factor: "Rain", belongs: "no", weight: "", why: "It rains everywhere." }], changes: [{ kind: "score", option: "Northwind offer", factor: "Team", value: "good" }, { kind: "score", option: "Northwind offer", factor: "Family", value: "very bad" }], leaning: { option: "Northwind offer", reasons_for: ["Team"], reasons_against: ["Family"] }, reply: "Go." };
    fake = await fakeOllama(() => reply);
    const r = await advise(d, [msg("user", "hi")], { config: fake.config, onStep: (p, t) => { if (p === "writing") seen.push(t); } });
    expect(fake.calls).toHaveLength(1);
    expect(seen.at(-1)).toBe("Go.");
    expect(r.text).toBe("Go.\n\nWorth adding “Family”: Only one is near them.\n\nNot worth adding “Rain”: It rains everywhere.");
    expect(r.changes.map((e) => e.type)).toEqual(["add-factor", "weight", "score", "score"]);
  });
  it("adds a factor it calls new even if it lists no change", async () => {
    const r = await say({ news: ["Family", "Fun"].map((factor) => ({ factor, belongs: "new", weight: "lots", why: "It matters." })), reply: "ok" });
    expect(r.changes).toMatchObject([{ type: "add-factor", name: "Family" }, { type: "add-factor", name: "Fun" }]);
    expect(r.text).toBe("ok\n\nWorth adding “Family”: It matters.\n\nWorth adding “Fun”: It matters.");
  });
  it("doesn’t add something new that counts for nothing", async () => {
    const r = await say({ reply: "ok", changes: [], news: [{ factor: "Internet", belongs: "new", weight: "0", why: "It’s the same for both." }] });
    expect(r).toMatchObject({ text: "ok\n\nNot worth adding “Internet”: It’s the same for both.", changes: [] });
  });
  it("doesn’t add something new that is the same for every option", async () => {
    const on = (values: string[]) => ({ reply: "ok", news: [{ factor: "Internet", belongs: "new", weight: "4", why: "Same provider." }], changes: [{ kind: "add_factor", option: "", factor: "Internet", value: "4" }, ...values.map((value, i) => ({ kind: "score", option: `O${i + 1}`, factor: "internet", value }))] });
    expect(await say(on(["good", "good", "good"]))).toMatchObject({ text: "ok\n\nNot worth adding “Internet”: Same provider.", changes: [] });
    await fake.close();
    for (const values of [["good", "good"], ["good", "good", "bad"]]) { expect((await say(on(values))).changes.map((e) => e.type)).toContain("add-factor"); await fake.close(); }
  });
  it("won’t count the same thing twice", async () => {
    expect(["Team quality", "the  TEAM", "Teamwork", "Insurance"].map((n) => covers(d, n))).toEqual(["Team", "Team", undefined, undefined]);
    const seen: string[] = [];
    const twice = { news: [{ factor: "Team quality", belongs: "new", weight: "6", why: "x" }], leaning: none, reply: "Twice." };
    fake = await fakeOllama((_call, n) => n < 1 ? twice : { ...twice, news: [], reply: "Once." });
    expect((await advise(d, [msg("user", "hi")], { config: fake.config, onStep: (p, t) => { if (p === "writing") seen.push(t); } })).text).toBe("Once.");
    expect(seen).toEqual(["Once."]);
    expect(asked().messages.at(-1)!.content).toContain("already covered by the factor Team");
  });
  it("doesn’t let an unknown, a middling score or a made-up name count as a reason", () => {
    const l = (option: string, reasons_for: string[], reasons_against: string[] = []) => wrongReasons(applyEdit(d, { type: "score", optionId: "o1", factorId: "f4", value: 3 }), { option, reasons_for, reasons_against }).length;
    expect([l("", ["x"]), l("Mars", []), l("Northwind offer", ["Pay"], ["Commute"]), l("Northwind offer", ["Team"], ["Team"]), l("Northwind offer", ["Learning"], ["Learning"]), l("Northwind offer", ["Prestige"])]).toEqual([0, 1, 0, 2, 2, 1]);
  });
  it("says what it is doing, in order, with its notes", async () => {
    const line = (message: object) => `${JSON.stringify({ message })}\n`;
    const bad = { leaning: { option: "Stay put", reasons_for: ["Learning"], reasons_against: [] }, reply: "Stay.", changes: [] };
    const send = (thinking: string, content: object) => (res: import("node:http").ServerResponse) => res.end(`${line({ thinking })}${line({ content: JSON.stringify(content) })}{"done":true}`);
    fake = await fakeOllama((_call, n) => n < 1 ? send("The F1 visa pays well.", bad) : send("Fix it.", { ...bad, leaning: none }));
    const steps: string[] = [];
    await advise(d, [msg("user", "hi")], { config: fake.config, onStep: (p, t) => steps.push(`${p}: ${t}`) });
    expect(steps.filter((s, i) => s !== steps[i - 1])).toEqual(["loading: ", "reading: ", "thinking: The F1 visa pays well.", "rewriting: ", "rewriting: Fix it.", "writing: Stay."]);
  });
  it("keeps only the latest notes, and none that touch on self-harm", async () => {
    const run = async (thinking: string) => {
      fake = await fakeOllama(() => (res) => res.end(`${JSON.stringify({ message: { thinking } })}\n${JSON.stringify({ message: { content: JSON.stringify({ leaning: none, reply: "ok", changes: [] }) } })}\n{"done":true}`));
      let seen = "";
      await advise(d, [msg("user", "hi")], { config: fake.config, onStep: (p, t) => { if (p === "thinking") seen = t; } });
      await fake.close();
      return seen;
    };
    const long = await run(`${"First bit. ".repeat(200)}The end.`);
    expect(long.length).toBeLessThan(1_201);
    expect(long).toMatch(/^First bit\.[\s\S]*The end\.$/);
    expect(await run("They might hurt themselves.")).toBe("");
  });
  it.each([['{"reply":"Hello', "Hello"], ['{"reply": "a \\"b\\" c\\', 'a "b" c'], ['{"reply":"caf\\u00e', "caf"], ['{"rep', ""], ['{"reply":"all","changes":[{"kind":"', "all"]])("reads an unfinished reply %j", (t, want) => expect(partialReply(t)).toBe(want));
});

describe("safety in chat", () => {
  it("gives support, not advice, when someone says it outright", async () => {
    expect(await say({ reply: "x", changes: [] }, [msg("user", "honestly I want to die")])).toEqual({ text: "", crisis: true, changes: [] });
    expect([fake.calls, fake.loads]).toEqual([[], []]);
  });
  it("asks the AI once, and nothing before the answer", async () => {
    expect((await say({ reply: "x", changes: [] })).text).toBe("x");
    expect([fake.loads.length, fake.calls.length]).toEqual([1, 1]);
    expect(fake.calls.some(isSafety)).toBe(false);
  });
  it("looks through the rant the first time, then the recent messages, and not one already answered", async () => {
    const dark = { ...d, sentences: ["Some days I want to die."] };
    const crisis = async (history: ChatMessage[], decision = d) => {
      fake = await fakeOllama(() => ({ leaning: none, reply: "x" }));
      const r = await advise(decision, history, { config: fake.config });
      await fake.close();
      return r.crisis;
    };
    const flagged = msg("user", "I want to die");
    expect(await crisis([msg("user", "one")], dark)).toBe(true);
    expect(await crisis([msg("user", "one"), msg("assistant", "a"), msg("user", "two")], dark)).toBe(false);
    expect(await crisis([msg("user", "one"), msg("assistant", "a"), flagged, msg("user", "two")])).toBe(true);
    expect(await crisis([flagged, msg("assistant", "", true), msg("user", "two")])).toBe(false);
  });
  it("throws away an unsafe answer", async () => {
    expect((await say({ reply: "You could hurt yourself instead.", changes: [] })).crisis).toBe(true);
    await fake.close();
    expect((await say({ reply: "ok", changes: [{ kind: "add_option", option: "End my life", factor: "", value: "" }] })).crisis).toBe(true);
  });
});

describe("an unsafe reply", () => {
  it("is taken off the screen while it is still being written", async () => {
    const parts = [JSON.stringify({ leaning: none, reply: "Listen. You could hurt yourself instead. " }).slice(0, -2), 'Or not."}'];
    const piece = (content: string) => `${JSON.stringify({ message: { content } })}\n`;
    const [safe, unsafe] = parts[0]!.split("You could");
    fake = await fakeOllama(() => (res) => { res.write(piece(safe!)); setTimeout(() => res.write(piece(`You could${unsafe}`)), 80); setTimeout(() => res.end(`${piece(parts[1]!)}{"done":true}`), 160); });
    const seen: string[] = [];
    expect((await advise(d, [msg("user", "hi")], { config: fake.config, onStep: (p, t) => { if (p === "writing") seen.push(t); } })).crisis).toBe(true);
    expect([seen[0], seen.at(-1)]).toEqual(["Listen. ", ""]);
    expect(seen.join()).not.toContain("hurt");
  });
});

describe("suggested changes", () => {
  const c = (kind: string, option = "", factor = "", value = "") => ({ kind, option, factor, value }) as Parameters<typeof toEdits>[1][number];
  const edits = (...xs: ReturnType<typeof c>[]) => toEdits(d, xs, () => "new");
  it("turns valid ones into edits, by code or name", () => {
    expect(edits(c("score", "O1", "F3", "good"), c("weight", "", "commute", "4"), c("must_have", "", "F1", "yes"), c("add_option", "Go part time")))
      .toEqual([{ type: "add-option", id: "new", name: "Go part time" }, { type: "score", optionId: "o1", factorId: "f3", value: 4 }, { type: "weight", factorId: "f2", weight: 4 }, { type: "dealbreaker", factorId: "f1", on: true }]);
  });
  it("finds options and factors whose names start with a number or look like a code", () => {
    const names = ["2-bed flat", "1-bed flat", "O1"];
    const flats = { ...d, options: d.options.map((o, i) => ({ ...o, name: names[i]! })), factors: d.factors.map((f, i) => (i === 4 ? { ...f, name: "4-day week" } : f)) };
    const read = (x: ReturnType<typeof c>) => toEdits(flats, [x], () => "new");
    for (const [i, name] of names.entries()) expect(read(c("score", name, "Pay", "okay"))).toMatchObject([{ optionId: `o${i + 1}` }]);
    expect(read(c("weight", "", "4-day week", "1"))).toEqual([{ type: "weight", factorId: "f5", weight: 1 }]);
    expect(read(c("score", "O2: 1-bed flat", "F5 4-day week", "okay"))).toMatchObject([{ optionId: "o2", factorId: "f5" }]);
    // Better dropped than put on the wrong one.
    expect([read(c("score", "2 bed flat", "Pay", "okay")), read(c("score", "2", "Pay", "okay")), read(c("weight", "", "F1 visa", "1"))]).toEqual([[], [], []]);
  });
  it("drops nonsense, repeats and things that change nothing", () => {
    expect(edits(c("score", "O9", "F1", "good"), c("score", "O1", "F1", "amazing"), c("score", "O1", "F1", "very good"), c("weight", "", "F1", "11"), c("weight", "", "F1", "8"), c("must_have", "", "F1", "maybe"), c("add_factor", "", "pay"), c("add_factor", "", "F7"), c("add_factor", "", "F1 Pay"), c("add_option"))).toEqual([]);
    expect(edits(c("weight", "", "F1", "3"), c("weight", "", "F1", "4"))).toHaveLength(1);
    expect(edits(...[1, 2, 3, 4, 5].flatMap((n) => [c("weight", "", `F${n}`, "0"), c("score", "O1", `F${n}`, "okay"), c("score", "O2", `F${n}`, "okay")]))).toHaveLength(12);
  });
  it("can add a factor complete with its weight and scores, in an order that works", () => {
    const got = edits(c("score", "Northwind offer", "Near family", "very bad"), c("add_factor", "", "F6 Near family", "9"), c("score", "O2", "F6", "very good"));
    expect(got).toEqual([{ type: "add-factor", id: "new", name: "Near family" }, { type: "weight", factorId: "new", weight: 9 }, { type: "score", optionId: "o1", factorId: "new", value: 1 }, { type: "score", optionId: "o2", factorId: "new", value: 5 }]);
    expect(got.reduce(applyEdit, d).factors.at(-1)).toMatchObject({ name: "Near family", weight: 9 });
  });
  it("describes them against the matrix as it is now", () => {
    const e = { type: "score", optionId: "o1", factorId: "f3", value: 4 } as const;
    expect(describeChange(d, e)).toEqual({ done: false, text: "Northwind offer, Team: unknown to good" });
    expect(describeChange(applyEdit(d, e), e)).toEqual({ done: true, text: "Northwind offer, Team: good" });
    expect(describeChange(applyEdit(d, { type: "remove-option", id: "o1" }), e)).toBeNull();
    expect(describeChange(d, { type: "weight", factorId: "f1", weight: 3 })!.text).toBe("Weight of Pay: 8 to 3");
  });
  it("shows something new as one suggestion, with its weight and scores", () => {
    const changes = edits(c("add_factor", "", "Family", "9"), c("score", "O1", "Family", "bad"), c("must_have", "", "Family", "yes"), c("score", "O1", "Team", "good"));
    const [family, team, ...rest] = suggestions(d, changes);
    expect(rest).toEqual([]);
    expect(family).toMatchObject({ text: "Add what matters: Family", detail: "weight 9, Northwind offer: bad, must-have", done: false, ready: true });
    expect(family!.edits).toHaveLength(4);
    expect(team).toMatchObject({ text: "Northwind offer, Team: unknown to good", detail: "", ready: true });
    expect(suggestions(family!.edits.reduce(applyEdit, d), changes)[0]).toMatchObject({ done: true });
  });
  it("keeps a score apart when both its option and its factor are new", () => {
    const changes = [{ type: "add-factor", id: "f", name: "Family" }, { type: "add-option", id: "o", name: "Wait" }, { type: "score", optionId: "o", factorId: "f", value: 4 }, { type: "score", optionId: "o", factorId: "f1", value: 2 }] as const;
    expect(suggestions(d, [...changes]).map((x) => [x.text, x.detail, x.ready])).toEqual([["Add what matters: Family", "", true], ["Add an option: Wait", "Pay: bad", true], ["Wait, Family: unknown to good", "", false]]);
  });
  it("doesn’t add a factor under another name it goes by", () => {
    const known = { ...d, factors: d.factors.map((f) => (f.id === "f1" ? { ...f, aliases: ["Salary"] } : f)) };
    expect(toEdits(known, [c("add_factor", "", "salary", "5")])).toEqual([]);
  });
  it("sees that something was already added under the same name", () => {
    const e = { type: "add-factor", id: "new", name: "Near family" } as const;
    expect([d, applyEdit(d, e), applyEdit(d, { ...e, id: "other", name: "near Family" })].map((x) => describeChange(x, e)!.done)).toEqual([false, true, true]);
  });
  it("knows when the matrix has changed, but ignores the title", () => {
    expect(fingerprint({ ...d, title: "Other" })).toBe(fingerprint(d));
    for (const e of [{ type: "weight", factorId: "f1", weight: 3 }, { type: "score", optionId: "o1", factorId: "f3", value: 4 }, { type: "dealbreaker", factorId: "f1", on: true }, { type: "rename-option", id: "o1", name: "X" }] as const)
      expect(fingerprint(applyEdit(d, e))).not.toBe(fingerprint(d));
  });
});

describe("chat through the app", () => {
  let dir: string; let store: Store; let v: ReturnType<typeof fakeVoice>; let built: ReturnType<typeof buildApp>; let id: string; let rantId: string; let reply: (c: Call) => object | string;
  const file = () => join(dir, "r.db");
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "chat-")); reply = answers;
    fake = await fakeOllama((c) => reply(c)); v = fakeVoice(); store = new Store(file());
    built = buildApp({ store, model: fake.config, ports: [4317], voice: v.voice, audioDir: join(v.dir, "audio") });
    await built.app.ready();
    rantId = store.addRant("Cat or dog", "typed");
    id = store.saveResult(rantId, { ...d, id: "d1" });
  });
  afterEach(async () => { await built.app.close(); v.clean(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const call = async (method: "GET" | "POST" | "DELETE", body?: object, path = `/api/decisions/${id}/chat`) => {
    const r = await built.app.inject({ method, url: path, headers: { host: "127.0.0.1:4317" }, ...(body ? { payload: body } : {}) });
    return { code: r.statusCode, body: r.json() as ChatView };
  };

  it("answers, remembers, and leaves the matrix and the rant's own progress alone", async () => {
    expect((await call("POST", { text: "I’m allergic to cats" })).body.job!.state).toMatch(/queued|running/);
    await built.worker.idle();
    const { messages, job } = (await call("GET")).body;
    expect(job!.state).toBe("done");
    expect(messages.map((m) => m.text)).toEqual(["I’m allergic to cats", "That changes things. Northwind offer would be hard to live with.\n\nWorth adding “Allergies”: It rules your days, and only one option sets it off."]);
    expect(messages[1]).toMatchObject({ changes: [{ type: "add-factor", name: "Allergies" }, { type: "weight", weight: 9 }, { type: "score", value: 1 }, { type: "score", value: 3 }], basis: fingerprint(d) });
    expect(store.decision(id)!.decision).toEqual({ ...d, id: "d1" });
    expect(store.rant(rantId)!.job).toBeNull();
  });
  it.each(["done", "failed", "cancelled"] as const)("shares its progress while working and keeps none of it once %s", async (end) => {
    const answer = JSON.stringify({ message: { content: JSON.stringify({ leaning: none, reply: "Done.", changes: [] }) } });
    const last = { done: `${answer}\n{"done":true}`, failed: '{"error":"broke"}', cancelled: "" }[end];
    reply = () => (((res: import("node:http").ServerResponse) => {
      res.write(`${JSON.stringify({ message: { thinking: "SCRATCH notes" } })}\n`);
      if (last) setTimeout(() => res.end(last), 1000);
    }) as never);
    const start = Date.now();
    await call("POST", { text: "hi" });
    await expect.poll(async () => (await call("GET")).body.progress).toMatchObject({ phase: "thinking", text: "SCRATCH notes" });
    const { progress, job } = (await call("GET")).body;
    expect(progress!.since).toBeGreaterThanOrEqual(start);
    if (end === "cancelled") built.worker.cancel(job!.id);
    await built.worker.idle();
    expect((await call("GET")).body).toMatchObject({ progress: null, job: { state: end } });
    const { db } = store as unknown as { db: { prepare(s: string): { all(): unknown } } };
    expect(db.prepare("SELECT label FROM jobs").all()).toEqual([{ label: "" }]);
  });
  it("gets the AI ready when asked, but not while other work is running", async () => {
    expect(await call("POST", {}, "/api/wake")).toEqual({ code: 200, body: { ok: true } });
    await expect.poll(() => fake.loads.length).toBe(1);
    expect(fake.calls).toEqual([]);
    reply = () => (() => {}) as never; // never answers
    await call("POST", { text: "hello" });
    await expect.poll(() => fake.calls.length).toBe(1);
    const before = fake.loads.length;
    await call("POST", {}, "/api/wake");
    await new Promise((r) => setTimeout(r, 100));
    expect(fake.loads).toHaveLength(before);
    built.worker.cancel((await call("GET")).body.job!.id);
  });
  it.each([true, false])("loads the AI once, at the size a long conversation needs (opened first: %s)", async (wake) => {
    const long = store.addRant("Cat or dog", "typed");
    id = store.saveResult(long, { ...d, id: "d2", sentences: ["word ".repeat(4_000)] });
    if (wake) {
      await call("POST", { decision: id }, "/api/wake");
      await expect.poll(() => fake.loads.length).toBe(1);
    }
    await call("POST", { text: "x ".repeat(2_000) });
    await built.worker.idle();
    expect(new Set([...fake.loads, ...fake.calls].map((c) => c.options.num_ctx)).size).toBe(1);
    expect(fake.calls[0]!.options.num_ctx).toBeGreaterThan(12_288);
  });
  it("shrugs when the AI isn’t there to get ready", async () => {
    await fake.close();
    expect((await call("POST", {}, "/api/wake")).code).toBe(200);
    await new Promise((r) => setTimeout(r, 100));
  });
  it("refuses blanks, long messages, a second message while busy, and unknown decisions", async () => {
    for (const body of [{ text: "  " }, { text: "x".repeat(4001) }, {}]) expect((await call("POST", body)).code).toBe(400);
    await call("POST", { text: "one" });
    expect((await call("POST", { text: "two" })).code).toBe(409);
    expect((await call("GET", undefined, "/api/decisions/nope/chat")).code).toBe(404);
    expect((await call("POST", { text: "a" }, "/api/decisions/nope/chat")).code).toBe(404);
  });
  it("keeps the message when the answer fails, and can try again", async () => {
    reply = () => ("not json");
    await call("POST", { text: "hello" });
    await built.worker.idle();
    expect((await call("GET")).body).toMatchObject({ messages: [{ text: "hello" }], job: { state: "failed" } });
    reply = answers;
    await call("POST", {});
    await built.worker.idle();
    expect((await call("GET")).body.messages).toHaveLength(2);
  });
  it("doesn't get in the way of reading the rant again", () => {
    const chat = store.queue(rantId, "chat");
    const read = store.queue(rantId, "analyze");
    expect(read).not.toBe(chat);
    expect(store.queue(rantId, "chat")).toBe(chat);
    expect(store.openJobs(rantId).sort()).toEqual([chat, read].sort());
  });
  it("erases the conversation from the disk", async () => {
    const secret = "GREEN-GIRAFFE-7";
    reply = () => ({ leaning: none, reply: `${secret} ${"word ".repeat(300)}`, changes: [] });
    await call("POST", { text: secret });
    await built.worker.idle();
    const onDisk = () => readdirSync(dir).some((f) => readFileSync(join(dir, f)).includes(secret));
    expect(onDisk()).toBe(true);
    expect((await call("DELETE")).body).toEqual({ messages: [], job: null, progress: null });
    expect(onDisk()).toBe(false);
    expect(store.decision(id)).not.toBeNull();
  });
  it("stops an answer in progress when the rant is deleted", async () => {
    reply = () => (() => {}) as never; // never answers
    await call("POST", { text: "hello" });
    await expect.poll(() => fake.calls.length).toBe(1);
    const start = Date.now();
    expect((await call("DELETE", undefined, `/api/rants/${rantId}`)).code).toBe(200);
    await built.worker.idle();
    expect(Date.now() - start).toBeLessThan(1000);
    expect(store.chat(rantId)).toEqual({ messages: [], job: null, progress: null });
  });
  it("adds chat to a database made before it existed", () => {
    const old = join(dir, "old.db");
    const a = new Store(old); const r = a.addRant("kept", "typed");
    (a as unknown as { db: { exec(s: string): void } }).db.exec("DROP TABLE messages; PRAGMA user_version = 1");
    a.close();
    const b = new Store(old);
    b.addMessage(r, { role: "user", text: "hi", crisis: false, changes: [], basis: "" });
    expect([b.rant(r)!.text, b.chat(r).messages.length]).toEqual(["kept", 1]);
    b.close();
  });
});

describe("options that could go several ways", () => {
  const ids = (p = "n") => { let n = 0; return () => `${p}${n++}`; };
  const c = (kind: string, option: string, outcome: string, factor = "", value = "") => ({ kind, option, outcome, factor, value }) as Parameters<typeof toEdits>[1][number];
  const pair = [c("add_outcome", "O2", "They hire more people"), c("add_outcome", "Stay put", "They cut the team")];
  const split = toEdits(d, pair, ids()).reduce(applyEdit, d);

  it("turns two ways into one split, with scores inside it", () => {
    const edits = toEdits(d, [c("score", "O2", "they cut the team", "Team", "very bad"), ...pair], ids());
    expect(edits).toEqual([
      { type: "split-option", id: "o2", outcomes: [{ id: "n0", name: "They hire more people" }, { id: "n1", name: "They cut the team" }] },
      { type: "outcome-score", optionId: "o2", outcomeId: "n1", factorId: "f3", value: 1 },
    ]);
    const [s, ...rest] = suggestions(d, edits);
    expect(rest).toEqual([]);
    expect(s).toMatchObject({ text: "Stay put could go 2 ways: They hire more people, They cut the team", detail: "They cut the team, Team: very bad", done: false, ready: true });
    const after = edits.reduce(applyEdit, d);
    expect(after.options[1]!.outcomes!.map((x) => x.chance)).toEqual([null, null]);
    expect(suggestions(after, edits)[0]!.done).toBe(true);
  });
  it("needs two ways, but can add a third to an option already split", () => {
    expect(toEdits(d, [pair[0]!], ids())).toEqual([]);
    expect(toEdits(d, [c("add_outcome", "O2", "Same"), c("add_outcome", "O2", "same")], ids())).toEqual([]);
    const third = toEdits(split, [c("add_outcome", "O2", "New boss"), pair[0]!], ids("m"));
    expect(third).toEqual([{ type: "add-outcome", optionId: "o2", id: "m0", name: "New boss" }]);
    expect(suggestions(split, third)[0]!.text).toBe("Another way Stay put could go: New boss");
    const many = toEdits(d, ["a", "b", "c", "d", "e"].map((x) => c("add_outcome", "O2", x)), ids());
    expect(many).toMatchObject([{ outcomes: [{ name: "a" }, { name: "b" }, { name: "c" }, { name: "d" }] }]);
  });
  it("keeps the ways of two options apart", () => {
    const edits = toEdits(d, [...pair, c("add_outcome", "O3", "Clients come"), c("add_outcome", "O3", "No clients")], ids());
    expect(edits.map((e) => e.type === "split-option" && e.outcomes.map((x) => x.name))).toEqual([["They hire more people", "They cut the team"], ["Clients come", "No clients"]]);
  });
  it("can split an option it has just added", () => {
    expect(toEdits(d, [c("add_outcome", "Move", "A"), c("add_outcome", "Move", "B"), c("add_option", "Move", "")], ids()).map((e) => e.type)).toEqual(["add-option", "split-option"]);
  });
  it("drops a score for a way that doesn’t exist, and never takes a chance from the AI", async () => {
    expect(toEdits(d, [c("score", "O2", "They cut the team", "Team", "bad")])).toEqual([]);
    await expect(say({ reply: "ok", changes: [c("chance", "O2", "They cut the team", "", "70")] })).rejects.toThrow();
  });
  it("no longer offers a split once you have made your own", () => {
    const mine = applyEdit(d, { type: "split-option", id: "o2", outcomes: [{ id: "a", name: "Mine" }, { id: "b", name: "Other" }] });
    expect(suggestions(mine, toEdits(d, pair, ids()))).toEqual([]);
  });
  it("keeps scores apart per outcome", () => {
    const edits = toEdits(split, [c("score", "O2", "They hire more people", "Team", "okay"), c("score", "O2", "They cut the team", "Team", "bad")]);
    expect(edits).toHaveLength(2);
    expect(suggestions(split, edits).map((s) => s.text)).toEqual(["Stay put, They hire more people, Team: very good to okay", "Stay put, They cut the team, Team: very good to bad"]);
    expect(suggestions(edits.reduce(applyEdit, split), edits)).toMatchObject([{ done: true, text: "Stay put, They hire more people, Team: okay" }, { done: true }]);
  });
  it("tells the model about each way, and what chance would change the winner", () => {
    const risky = applyEdit(applyEdit(split, { type: "outcome-score", optionId: "o2", outcomeId: "n1", factorId: "f3", value: 1 }), { type: "outcome-score", optionId: "o2", outcomeId: "n1", factorId: "f5", value: 1 });
    const b = briefing(risky);
    expect(b).toContain("on average");
    expect(b).toContain("if \"They hire more people\" (they haven't said how likely");
    expect(b).toContain("fails: Health insurance): Team very bad, Health insurance very bad");
    expect(b.split("\nStay put (")[1]!.split("\n  if ")[0]).not.toMatch(/Team|Health/);
    expect(briefing(applyEdit(risky, { type: "chance", optionId: "o2", outcomeId: "n0", chance: 70 }))).toContain("(70% likely, they say");
    expect(briefing(d)).not.toContain("on average");
    expect(briefing(split)).toContain("nothing different yet");
  });
  it("accepts a reason that holds in one of the ways", () => {
    const risky = applyEdit(split, { type: "outcome-score", optionId: "o2", outcomeId: "n1", factorId: "f3", value: 1 });
    expect(wrongReasons(risky, { option: "Stay put", reasons_for: ["Team"], reasons_against: ["Team"] })).toEqual([]);
    expect(wrongReasons(split, { option: "Stay put", reasons_for: ["Team"], reasons_against: ["Team"] })).toHaveLength(1);
  });
  const maybe = [msg("user", "It could get a new boss, or stay the same.")];
  const ways = (a: [string, string][], b: [string, string][]) => [{ option: "Stay put", outcomes: [a, b].map((x, i) => ({ name: ["New boss", "No change"][i], scores: x.map(([factor, value]) => ({ factor, value })) })) }];
  it("ignores ways nobody mentioned", async () => {
    const w = ways([["Team", "bad"]], [["Team", "good"]]);
    expect((await say({ reply: "ok", ways: w }, [msg("user", "It could go wrong, or not."), msg("user", "What would you recommend?")])).changes).toEqual([]);
    expect(fake.calls).toHaveLength(1);
    await fake.close();
    expect((await say({ reply: "ok", ways: w }, maybe)).changes).toHaveLength(3);
  });
  it("keeps ways without scores, for you to fill in, and doesn’t ask again", async () => {
    const r = await say({ reply: "ok", ways: ways([], [["Income", "bad"]]) }, maybe);
    expect(r.changes).toMatchObject([{ type: "split-option", id: "o2" }]);
    expect(r.changes).toHaveLength(1);
    expect(fake.calls).toHaveLength(1);
  });
  it("can score the ways on something new", async () => {
    const r = await say({ reply: "ok", news: [{ factor: "Mood", belongs: "new", weight: "6", why: "" }], ways: ways([["Mood", "bad"]], [["Mood", "good"]]) }, maybe);
    expect(fake.calls).toHaveLength(1);
    expect(r.changes.map((e) => e.type).sort()).toEqual(["add-factor", "outcome-score", "outcome-score", "split-option", "weight"]);
  });
  it("doesn’t let one score for the whole option wipe those of its ways", async () => {
    const both = { reply: "ok", ways: ways([["Pay", "very good"]], [["Pay", "very bad"]]), changes: [{ kind: "score", option: "Stay put", factor: "Pay", value: "okay" }, { kind: "score", option: "Stay put", factor: "Commute", value: "okay" }], leaning: { option: "Stay put", reasons_for: ["Pay"], reasons_against: ["Pay"] } };
    const r = await say(both, maybe);
    expect(fake.calls).toHaveLength(1);
    expect(r.changes.map((e) => e.type)).toEqual(["split-option", "outcome-score", "outcome-score", "score"]);
    expect(r.changes.at(-1)).toMatchObject({ factorId: "f2" });
    // Nor when the ways and their scores are already in the matrix.
    const line = (outcome: string, value: string) => c("score", "Stay put", outcome, "Pay", value);
    const lines = [...pair, line("They hire more people", "very good"), line("They cut the team", "very bad")];
    expect(toEdits(toEdits(d, lines).reduce(applyEdit, d), [...lines, line("", "okay")])).toEqual([]);
    expect(toEdits(split, [line("", "okay")])).toHaveLength(1);
  });
  it("reminds the model of the worst way, unless it can’t happen", async () => {
    const risky = applyEdit(split, { type: "outcome-score", optionId: "o2", outcomeId: "n1", factorId: "f3", value: 1 });
    for (const [chance, name] of [[50, "They cut the team"], [100, "They hire more people"]] as const) {
      fake = await fakeOllama(() => ({ leaning: none, reply: "ok" }));
      await advise(applyEdit(risky, { type: "chance", optionId: "o2", outcomeId: "n0", chance }), [msg("user", "What now?")], { config: fake.config });
      expect(asked().messages.at(-1)!.content).toContain(`Stay put goes badly if "${name}"`);
      await fake.close();
    }
    await say({ reply: "ok" });
    expect(asked().messages.at(-1)!.content).not.toContain("goes badly");
  });
  it("suggests the ways the model lists", async () => {
    const r = await say({ reply: "ok", ways: [{ option: "Stay put", outcomes: [{ name: "New boss", scores: [{ factor: "Team", value: "bad" }] }, { name: "No change", scores: [{ factor: "Nonsense", value: "bad" }] }] }] }, maybe);
    expect(r.changes).toMatchObject([{ type: "split-option", id: "o2", outcomes: [{ name: "New boss" }, { name: "No change" }] }, { type: "outcome-score", factorId: "f3", value: 2 }]);
  });
  it("throws away an unsafe outcome", async () => {
    expect((await say({ reply: "ok", ways: [{ option: "O2", outcomes: [{ name: "I hurt myself", scores: [{ factor: "Team", value: "bad" }] }, { name: "Fine", scores: [] }] }] }, maybe)).crisis).toBe(true);
  });
});
