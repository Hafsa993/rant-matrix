import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "../server/store.ts";
import { Worker, type Handler } from "../server/worker.ts";
import { make } from "./helpers.ts";

let dir: string; let store: Store;
const file = () => join(dir, "sub", "rants.db");
const reopen = () => { store.close(); store = new Store(file()); };
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "rant-")); store = new Store(file()); });
afterEach(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });

describe("saving", () => {
  it("keeps rants and decisions after a restart, newest first", () => {
    const a = store.addRant("first “café” 👋", "typed", 1);
    const b = store.addRant("second", "inbox", 2);
    const id = store.saveResult(a, make([5], [[5], [1]]));
    store.edit(id, [{ type: "weight", factorId: "f0", weight: 9 }]);
    reopen();
    expect(store.rants().map((r) => r.id)).toEqual([b, a]);
    expect(store.rant(a)).toMatchObject({ text: "first “café” 👋", outcome: "decision", decisionId: id, title: "t", job: null });
    expect(store.decision(id)!.decision.factors[0]!.weight).toBe(9);
  });
  it("applies all edits in a batch, or none if one breaks", () => {
    const id = store.saveResult(store.addRant("x", "typed"), make([5], [[5], [1]]));
    store.edit(id, [{ type: "weight", factorId: "f0", weight: 1 }, { type: "title", title: "New" }]);
    expect(store.decision(id)!.decision).toMatchObject({ title: "New", factors: [{ weight: 1 }] });
    expect(() => store.edit(id, [{ type: "title", title: "Bad" }, null as never])).toThrow();
    expect(store.decision(id)!.decision.title).toBe("New");
    expect(store.edit("nope", [])).toBeNull();
  });
  it("really erases deleted text from the disk", () => {
    const secret = "PURPLE-ELEPHANT-42";
    const r = store.addRant(`${secret} ${"filler ".repeat(2000)}`, "typed");
    store.saveResult(r, { ...make([5], [[5], [1]]), title: secret });
    const onDisk = () => readdirSync(join(dir, "sub")).some((f) => readFileSync(join(dir, "sub", f)).includes(secret));
    expect(onDisk()).toBe(true);
    store.deleteRant(r);
    expect(onDisk()).toBe(false);
  });
  it("makes a backup that opens on its own, while the app keeps running", () => {
    const r = store.addRant("keep me", "typed");
    const copy = join(dir, "it's a copy.db");
    store.backup(copy);
    store.deleteRant(r);
    const other = new Store(copy);
    expect(other.rant(r)!.text).toBe("keep me");
    other.close();
  });
  it("undoes a half-finished save", () => {
    const r = store.addRant("x", "typed");
    store.setOutcome = () => { throw new Error("disk full"); };
    expect(() => store.saveResult(r, make([5], [[5], [1]]))).toThrow("disk full");
    expect(store.rant(r)!.decisionId).toBeNull();
    expect(store.queue(r, "analyze")).toBeTruthy(); // still usable afterwards
  });
  it("waits for another program that is briefly writing to the database", async () => {
    const other = spawn(process.execPath, ["-e", `const db = new (require("node:sqlite").DatabaseSync)(process.argv[1]); db.exec("BEGIN IMMEDIATE"); console.log("locked"); setTimeout(() => db.exec("COMMIT"), 500)`, file()]);
    await new Promise((r) => other.stdout.once("data", r));
    const r = store.addRant("x", "typed");
    expect(store.rant(r)!.text).toBe("x");
    await new Promise((done) => (other.exitCode === null ? other.once("close", done) : done(0)));
  });
  it("merges a second result into the same decision", () => {
    const r = store.addRant("x", "typed");
    const id = store.saveResult(r, make([5], [[5], [1]]));
    store.edit(id, [{ type: "weight", factorId: "f0", weight: 9 }]);
    expect(store.saveResult(r, { ...make([2], [[3], [3]]), id: "other" })).toBe(id);
    expect(store.decision(id)!.decision.factors[0]!.weight).toBe(9);
  });
  it("deletes a rant with everything attached", () => {
    const r = store.addRant("x", "typed");
    const id = store.saveResult(r, make([5], [[5], [1]]));
    store.queue(r, "analyze");
    expect([store.deleteRant(r), store.deleteRant(r), store.decision(id), store.takeJob()]).toEqual([true, false, null, null]);
  });
});

describe("jobs", () => {
  const work = (fn: Handler) => new Worker(store, { analyze: fn, transcribe: fn, chat: fn });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("does not queue the same rant twice, but can after finishing", () => {
    const r = store.addRant("x", "typed");
    const j = store.queue(r, "analyze");
    expect(store.queue(r, "analyze")).toBe(j);
    store.finish(j, "done");
    expect(store.queue(r, "analyze")).not.toBe(j);
  });
  it("transcribes a recording added while the rant is being read", () => {
    const r = store.addRant("x", "typed");
    const read = store.queue(r, "analyze");
    store.addAudio("a.m4a", "hash", "spoken", r);
    expect(store.openJobs(r)).toHaveLength(2);
    expect(store.rant(r)!.job).toMatchObject({ id: read, type: "analyze", state: "queued" });
    expect(store.queue(r, "analyze")).toBe(read);
  });
  it("shows the work that is still open, in the order it runs, and otherwise the newest", () => {
    const r = store.addRant("x", "typed");
    const read = store.queue(r, "analyze");
    store.takeJob();
    store.addAudio("a.m4a", "hash", "spoken", r);
    const hear = store.queue(r, "transcribe");
    store.queue(r, "chat");
    expect(store.rant(r)!.job).toMatchObject({ id: read, state: "running" });
    store.finish(hear, "cancelled");
    expect(store.rant(r)!.job).toMatchObject({ id: read, state: "running" });
    const again = store.queue(r, "transcribe");
    store.finish(read, "done");
    expect(store.rant(r)!.job).toMatchObject({ id: again, state: "queued" });
    store.finish(again, "cancelled");
    expect(store.rants()[0]!.job).toMatchObject({ id: again, state: "cancelled" });
  });
  it("runs one at a time, in order", async () => {
    let running = 0; let most = 0; const order: string[] = [];
    const ids = [1, 2, 3].map((n) => { const r = store.addRant(String(n), "typed"); store.queue(r, "analyze"); return r; });
    const w = work(async (j) => { most = Math.max(most, ++running); await wait(5); order.push(j.rantId); running--; });
    w.wake(); w.wake();
    await w.idle();
    expect([most, order]).toEqual([1, ids]);
    expect(store.rants().every((r) => r.job!.state === "done")).toBe(true);
  });
  it("records a failure and carries on with the next", async () => {
    const [a, b] = ["a", "b"].map((t) => { const r = store.addRant(t, "typed"); store.queue(r, "analyze"); return r; }) as [string, string];
    const w = work(async (j) => { if (j.rantId === a) throw new Error("no luck"); });
    w.wake();
    await w.idle();
    expect(store.rant(a)!.job).toMatchObject({ state: "failed", error: "no luck" });
    expect(store.rant(b)!.job!.state).toBe("done");
  });
  it("cancels waiting and running jobs", async () => {
    const [a, b] = ["a", "b"].map((t) => store.queue(store.addRant(t, "typed"), "analyze")) as [string, string];
    let started = 0;
    const w = work((_j, signal) => { started++; return new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason as Error))); });
    w.wake();
    await wait(5);
    expect([w.cancel(b), w.cancel(a), w.cancel(a), w.cancel("x")]).toEqual([true, true, false, false]);
    await w.idle();
    expect(started).toBe(1);
    expect(store.rants().map((r) => r.job!.state)).toEqual(["cancelled", "cancelled"]);
  });
  it("restarts a job that was interrupted by closing the app", async () => {
    const r = store.addRant("x", "typed");
    store.queue(r, "analyze");
    const w = work((_j, signal) => new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason as Error))));
    w.wake();
    await wait(5);
    await w.close();
    expect(store.rant(r)!.job!.state).toBe("running");
    reopen();
    expect(store.rant(r)!.job!.state).toBe("queued");
    const w2 = work(async () => {});
    w2.wake();
    await w2.idle();
    expect(store.rant(r)!.job!.state).toBe("done");
  });
  it("picks up a job queued while another is finishing", async () => {
    const w = work(async () => {});
    for (let i = 0; i < 30; i++) { store.queue(store.addRant(String(i), "typed"), "analyze"); w.wake(); await Promise.resolve(); }
    await w.idle();
    w.wake();
    await w.idle();
    expect(store.rants().every((r) => r.job!.state === "done")).toBe(true);
  });
  it("shows progress only while running", () => {
    const r = store.addRant("x", "typed");
    const j = store.queue(r, "analyze");
    store.takeJob();
    store.progress(j, 2, 4, "Halfway");
    expect(store.rant(r)!.job).toMatchObject({ done: 2, total: 4, label: "Halfway" });
    store.finish(j, "cancelled");
    store.progress(j, 3, 4, "Late");
    expect(store.rant(r)!.job!.label).toBe("Halfway");
  });
  it("survives a database that can’t be written to, and carries on afterwards", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = (name: "progress" | "finish" | "takeJob") => vi.spyOn(store, name).mockImplementation(() => { throw new Error("disk full"); });
    const r = store.addRant("x", "typed");
    const j = store.queue(r, "analyze");
    // Progress can come from a program's output, where nothing would catch an error.
    const w = work((_j, _s, progress) => new Promise((done) => setTimeout(() => { progress(1, 2, "Halfway"); done(); }, 5)));
    for (const name of ["takeJob", "progress", "finish"] as const) {
      const spy = broken(name);
      w.wake();
      await w.idle();
      expect(spy).toHaveBeenCalled();
      spy.mockRestore();
      if (name === "takeJob") expect(store.rant(r)!.job!.state).toBe("queued");
      if (name === "progress") { expect(store.rant(r)!.job!.state).toBe("done"); store.queue(r, "analyze"); }
    }
    expect(log).toHaveBeenCalled();
    log.mockRestore();
    const next = store.queue(store.addRant("y", "typed"), "analyze");
    w.wake();
    await w.idle();
    expect(store.rants()[0]!.job).toMatchObject({ id: next, state: "done" });
    expect(j).not.toBe(next);
  });
});
