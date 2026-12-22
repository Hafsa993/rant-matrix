import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Edit } from "../shared/edits.ts";
import { DecisionEditor } from "../web/src/api.ts";
import { make } from "./helpers.ts";

let sent: Edit[][]; let answer: () => Promise<Response>;
const ok = async () => new Response("{}");
beforeEach(() => {
  vi.useFakeTimers(); sent = []; answer = ok;
  vi.stubGlobal("fetch", (_u: string, o: RequestInit) => { sent.push(JSON.parse(o.body as string).edits); return answer(); });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const w = (weight: number, factorId = "f0"): Edit => ({ type: "weight", factorId, weight });
const editor = () => new DecisionEditor(make([5, 5], [[5, 1], [1, 5]]), () => {});

describe("saving edits from the screen", () => {
  it("shows edits at once and sends one message for a slider drag", async () => {
    const e = editor();
    for (const n of [6, 7, 8]) e.edit(w(n));
    expect(e.decision.factors[0]!.weight).toBe(8);
    expect([sent.length, e.unsaved]).toEqual([0, true]);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent).toEqual([[w(8)]]);
    expect(e.unsaved).toBe(false);
  });
  it("keeps the order of different edits", async () => {
    const e = editor();
    [w(1), w(2, "f1"), w(3)].forEach(e.edit);
    await vi.advanceTimersByTimeAsync(300);
    expect(sent).toEqual([[w(1), w(2, "f1"), w(3)]]);
  });
  it("keeps failed edits and sends them first next time", async () => {
    const e = editor();
    answer = async () => { throw new Error("down"); };
    e.edit(w(1));
    await vi.advanceTimersByTimeAsync(300);
    expect([e.error, e.unsaved]).toEqual([expect.stringContaining("still running"), true]);
    answer = ok;
    e.edit(w(2, "f1"));
    await vi.advanceTimersByTimeAsync(300);
    expect(sent[1]).toEqual([w(1), w(2, "f1")]);
    expect([e.error, e.unsaved]).toEqual([null, false]);
  });
  it("puts a failed save back in front of edits made meanwhile", async () => {
    const e = editor();
    let fail!: () => void;
    answer = () => new Promise((_, no) => { fail = () => no(new Error("down")); });
    e.edit(w(1));
    await vi.advanceTimersByTimeAsync(300);
    e.edit(w(2, "f1"));
    fail();
    await vi.advanceTimersByTimeAsync(0);
    answer = ok;
    await e.flush();
    expect(sent.at(-1)).toEqual([w(1), w(2, "f1")]);
  });
  it("never has two saves running at once", async () => {
    const e = editor();
    let release!: () => void;
    answer = () => new Promise((r) => { release = () => r(new Response("{}")); });
    e.edit(w(1));
    await vi.advanceTimersByTimeAsync(300);
    e.edit(w(2));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toHaveLength(1);
    answer = ok; release();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toEqual([[w(1)], [w(2)]]);
  });
});
