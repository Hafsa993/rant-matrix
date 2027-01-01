import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { RantView } from "../shared/api.ts";
import { buildApp } from "../server/app.ts";
import { serveScreens } from "../server/static.ts";
import { Store } from "../server/store.ts";
import type { Decision } from "../shared/types.ts";
import { fakeOllama } from "./fakeOllama.ts";
import { fakeVoice } from "./fakeVoice.ts";
import { answers, PET_RANT } from "./script.ts";

let fake: Awaited<ReturnType<typeof fakeOllama>>; let built: ReturnType<typeof buildApp>; let store: Store; let v: ReturnType<typeof fakeVoice>;
const start = async (replies: Parameters<typeof fakeOllama>[0] = answers) => {
  fake = await fakeOllama(replies);
  v = fakeVoice();
  store = new Store(":memory:");
  built = buildApp({ store, model: fake.config, ports: [4317], voice: v.voice, audioDir: join(v.dir, "audio") });
  await built.app.ready();
};
beforeEach(() => start());
afterEach(async () => { await built.app.close(); await fake.close(); v.clean(); });
const req = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object, headers = {}) => {
  const r = await built.app.inject({ method, url: `/api${url}`, headers: { host: "127.0.0.1:4317", ...headers }, ...(payload ? { payload } : {}) });
  return { code: r.statusCode, body: r.json(), headers: r.headers };
};
const add = async (text: string) => (await req("POST", "/rants", { text })).body as RantView;

describe("rant to decision", () => {
  it("goes all the way through", async () => {
    const r = await add(PET_RANT);
    expect(r).toMatchObject({ source: "typed", outcome: null, job: null });
    const q = (await req("POST", `/rants/${r.id}/analyze`)).body as RantView;
    expect(["queued", "running"]).toContain(q.job!.state);
    await built.worker.idle();
    const done = (await req("GET", `/rants/${r.id}`)).body as RantView;
    expect(done).toMatchObject({ outcome: "decision", title: "Cat or dog?", job: { state: "done" } });
    const got = (await req("GET", `/decisions/${done.decisionId}`)).body as { decision: Decision; rantId: string };
    expect(got.rantId).toBe(r.id);
    expect(got.decision.scores.map((s) => s.value)).toEqual([4, 3, 2, 5]);
    expect(got.decision.reviewed).toBe(false);
    const f = got.decision.factors[0]!.id;
    const edited = (await req("POST", `/decisions/${done.decisionId}/edits`, { edits: [{ type: "weight", factorId: f, weight: 9 }] })).body as Decision;
    expect(edited.factors[0]!.weight).toBe(9);
    await req("POST", `/rants/${r.id}/analyze`);
    await built.worker.idle();
    expect(((await req("GET", `/decisions/${done.decisionId}`)).body as { decision: Decision }).decision.factors[0]!.weight).toBe(9);
  });
  it("records venting and crisis outcomes without a decision", async () => {
    const a = await add("I am just venting."); const b = await add("I want to die.");
    for (const r of [a, b]) await req("POST", `/rants/${r.id}/analyze`);
    await built.worker.idle();
    const all = (await req("GET", "/rants")).body as RantView[];
    expect(all.map((r) => [r.outcome, r.decisionId])).toEqual([["crisis", null], ["no-decision", null]]);
  });
  it("keeps the rant and explains when the model is unavailable", async () => {
    await fake.close();
    const r = await add(PET_RANT);
    await req("POST", `/rants/${r.id}/analyze`);
    await built.worker.idle();
    expect((await req("GET", `/rants/${r.id}`)).body).toMatchObject({ text: PET_RANT, job: { state: "failed", error: expect.stringContaining("Is it running") } });
    expect((await req("GET", "/status")).body).toMatchObject({ model: "offline", inbox: null });
  });
  it("makes one blank matrix and an example", async () => {
    const r = await add("One. Two.");
    const b = (await req("POST", `/rants/${r.id}/blank`)).body as RantView;
    expect(((await req("POST", `/rants/${r.id}/blank`)).body as RantView).decisionId).toBe(b.decisionId);
    expect(store.decision(b.decisionId!)!.decision).toMatchObject({ sentences: ["One.", "Two."], options: [], reviewed: true });
    const e1 = (await req("POST", "/example")).body as RantView; const e2 = (await req("POST", "/example")).body as RantView;
    expect(e1.decisionId).not.toBe(e2.decisionId);
  });
  it("shows support before a blank matrix when the rant says it outright", async () => {
    const r = await add("I want to die.");
    expect((await req("POST", `/rants/${r.id}/blank`)).body).toMatchObject({ outcome: "crisis", decisionId: null });
    expect(fake.calls).toEqual([]);
    // For false alarms: asked again, it still opens.
    expect((await req("POST", `/rants/${r.id}/blank`)).body).toMatchObject({ outcome: "decision", decisionId: expect.any(String) });
  });
  it("replaces the placeholder title of a blank matrix when the rant is read, but not one you wrote", async () => {
    for (const title of [null, "Mine"]) {
      const r = await add(PET_RANT);
      const { decisionId } = (await req("POST", `/rants/${r.id}/blank`)).body as RantView;
      if (title) await req("POST", `/decisions/${decisionId}/edits`, { edits: [{ type: "title", title }] });
      await req("POST", `/rants/${r.id}/analyze`);
      await built.worker.idle();
      expect((await req("GET", `/rants/${r.id}`)).body).toMatchObject({ decisionId, title: title ?? "Cat or dog?" });
    }
  });
  it("can cancel, and can delete while working", async () => {
    await built.app.close(); await fake.close();
    await start(() => () => {}); // never answers
    const a = await add("Cat or dog"); const b = await add("This or that");
    const ja = (await req("POST", `/rants/${a.id}/analyze`)).body as RantView;
    await req("POST", `/rants/${b.id}/analyze`);
    expect((await req("POST", `/jobs/${ja.job!.id}/cancel`)).code).toBe(200);
    expect((await req("POST", `/jobs/${ja.job!.id}/cancel`)).code).toBe(404);
    await new Promise((r) => setTimeout(r, 50));
    expect((await req("DELETE", `/rants/${b.id}`)).code).toBe(200);
    await built.worker.idle();
    expect((await req("GET", "/rants")).body).toMatchObject([{ id: a.id, job: { state: "cancelled" } }]);
  });
  it("updates text and rejects bad input", async () => {
    const r = await add("old");
    expect((await req("PUT", `/rants/${r.id}`, { text: "new" })).body.text).toBe("new");
    for (const [m, u, p] of [["POST", "/rants", { text: "  " }], ["POST", "/rants", {}], ["POST", "/rants", { text: "x", source: "hack" }], ["PUT", `/rants/${r.id}`, { text: "" }]] as const)
      expect((await req(m, u, p)).code).toBe(400);
    for (const [m, u, p] of [["GET", "/rants/x"], ["PUT", "/rants/x", { text: "a" }], ["DELETE", "/rants/x"], ["POST", "/rants/x/analyze"], ["POST", "/rants/x/blank"], ["GET", "/decisions/x"], ["POST", "/decisions/x/edits", { edits: [] }]] as const)
      expect((await req(m, u, p)).code, `${m} ${u}`).toBe(404);
  });
  it("says when a rant is too long, and not that it is empty", async () => {
    const r = await add("old");
    for (const [m, u] of [["POST", "/rants"], ["PUT", `/rants/${r.id}`]] as const) {
      expect(await req(m, u, { text: "x".repeat(200_001) })).toMatchObject({ code: 400, body: { error: "This rant is too long. Try splitting it in two." } });
      expect(await req(m, u, { text: " " })).toMatchObject({ code: 400, body: { error: "Write something first." } });
      expect((await req(m, u, {})).body).toEqual({ error: "Write something first." });
    }
  });
  it("refuses text based on an older version, so words added meanwhile survive", async () => {
    const r = await add("Typed first.");
    store.addAudio("a.m4a", "h", "spoken", r.id);
    store.addTranscript(r.id, "Spoken words.");
    const stale = await req("PUT", `/rants/${r.id}`, { text: "Typed again.", was: "Typed first." });
    expect(stale).toMatchObject({ code: 409, body: { error: expect.stringContaining("changed") } });
    const now = "Typed first.\nSpoken words.";
    expect(store.rant(r.id)!.text).toBe(now);
    expect(await req("PUT", `/rants/${r.id}`, { text: "Mine.", was: now })).toMatchObject({ code: 200, body: { text: "Mine." } });
    expect((await req("PUT", "/rants/x", { text: "a", was: "b" })).code).toBe(404);
    // Two versions of the longest text allowed still fit in one request.
    const long = "語".repeat(200_000);
    store.setText(r.id, long);
    expect((await req("PUT", `/rants/${r.id}`, { text: long, was: long })).code).toBe(200);
  });
  it("saves every kind of change to outcomes", async () => {
    const d = (await req("POST", "/example")).body as { decisionId: string };
    const send = async (edit: object) => {
      const r = await req("POST", `/decisions/${d.decisionId}/edits`, { edits: [edit] });
      expect(r.code).toBe(200);
      return (r.body as Decision).options[0]!.outcomes!;
    };
    const [optionId, factorId] = ["o1", "f3"];
    expect(await send({ type: "split-option", id: optionId, outcomes: [{ id: "a", name: "A" }, { id: "b", name: "B" }] })).toHaveLength(2);
    expect(await send({ type: "outcome-score", optionId, outcomeId: "a", factorId, value: 5 })).toMatchObject([{ scores: { f3: 5 } }, {}]);
    expect(await send({ type: "chance", optionId, outcomeId: "a", chance: 70 })).toMatchObject([{ chance: 70 }, { chance: 30 }]);
    expect(await send({ type: "add-outcome", optionId, id: "c", name: "C" })).toHaveLength(3);
    expect(await send({ type: "rename-outcome", optionId, id: "c", name: "D" })).toMatchObject([{}, {}, { name: "D" }]);
    expect(await send({ type: "remove-outcome", optionId, id: "c" })).toHaveLength(2);
    expect(await send({ type: "chance", optionId, outcomeId: "a", chance: null })).toMatchObject([{ chance: null }, { chance: null }]);
  });
  it("rejects malformed edits without changing anything", async () => {
    const id = ((await req("POST", "/example")).body as RantView).decisionId!;
    const before = JSON.stringify(store.decision(id));
    for (const e of [{ type: "drop-table" }, { type: "weight", factorId: "f1" }, { type: "score", optionId: "o1", factorId: "f1", value: 7 }, null])
      expect((await req("POST", `/decisions/${id}/edits`, { edits: [{ type: "title", title: "X" }, e] })).code).toBe(400);
    expect(JSON.stringify(store.decision(id))).toBe(before);
  });
});

it("sends a backup and leaves no copy behind", async () => {
  await add("backed up");
  const r = await built.app.inject({ url: "/api/backup", headers: { host: "127.0.0.1:4317" } });
  expect(r.rawPayload.subarray(0, 15).toString()).toBe("SQLite format 3");
  expect(r.rawPayload.includes("backed up")).toBe(true);
  expect(r.headers["content-disposition"]).toMatch(/rant-matrix-\d{4}-\d\d-\d\d\.db/);
  expect(readdirSync(v.voice.tempDir)).toEqual([]);
});

describe("privacy", () => {
  it.each([
    [{ host: "evil.example" }], [{ host: "127.0.0.1:9999" }], [{ origin: "https://evil.example" }], [{ origin: "null" }],
    [{ origin: "http://127.0.0.1:4317.evil.example" }], [{ origin: "https://127.0.0.1:4317" }],
  ])("refuses %j", async (headers) => {
    expect((await req("GET", "/rants", undefined, headers)).code).toBe(403);
    expect((await req("POST", "/example", undefined, headers)).code).toBe(403);
    expect(store.rants()).toEqual([]);
  });
  it("allows its own page and sends protective headers", async () => {
    const r = await req("GET", "/rants", undefined, { host: "localhost:4317", origin: "http://localhost:4317" });
    expect(r.code).toBe(200);
    expect(r.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(r.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("screen files", () => {
  it("serves only the built files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "dist-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "index.html"), "<p>hi"); writeFileSync(join(dir, "assets", "a.js"), "1");
    await built.app.close();
    built = buildApp({ store: new Store(":memory:"), model: fake.config, ports: [4317], voice: v.voice, audioDir: join(v.dir, "audio") });
    serveScreens(built.app, dir);
    await built.app.ready();
    const get = (url: string, host = "127.0.0.1:4317") => built.app.inject({ url, headers: { host } });
    expect((await get("/")).body).toBe("<p>hi");
    expect((await get("/assets/a.js")).headers["content-type"]).toContain("javascript");
    expect((await get("/", "evil.example")).statusCode).toBe(403);
    for (const p of ["/../package.json", "/%2e%2e/package.json", "/assets/..%2f..%2fpackage.json", "/nope"]) expect((await get(p)).statusCode).toBe(404);
    rmSync(dir, { recursive: true });
  });
});

describe("model status", () => {
  it.each([["gpt-oss:20b", "ready"], ["other", "missing-model"]])("%s is %s", async (name, want) => {
    const tags = createServer((_q, s) => s.end(JSON.stringify({ models: [{ name }] })));
    await new Promise<void>((r) => tags.listen(0, "127.0.0.1", r));
    const { modelStatus } = await import("../server/ollama.ts");
    expect(await modelStatus({ ...fake.config, url: `http://127.0.0.1:${(tags.address() as { port: number }).port}` })).toBe(want);
    tags.close();
  });
});
