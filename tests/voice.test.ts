import { spawnSync } from "node:child_process";
import { closeSync, constants, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../server/app.ts";
import { Store } from "../server/store.ts";
import { AUDIO_TYPES, cleanTranscript, isAudio, transcribe } from "../server/transcribe.ts";
import type { RantView, Status } from "../shared/api.ts";
import { fakeVoice } from "./fakeVoice.ts";

// Most tests here start programs. That takes a tenth of a second each, but many seconds when everything else on the computer wants the processor too.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 90_000 });

let v: ReturnType<typeof fakeVoice>;
beforeEach(() => { v = fakeVoice(); });
afterEach(() => v.clean());
const never = new AbortController().signal;
const put = (name: string, words: string) => { const p = join(v.dir, name); writeFileSync(p, words); return p; };

describe("cleaning a transcript", () => {
  it.each([
    [[" Hello there.", " [BLANK_AUDIO]", " (sighs) So  anyway ", "♪♪", " *coughs*"], "Hello there. So anyway"],
    [["No.", "No.", "No.", "No.", "Yes."], "No. No. Yes."],
    [["[Music]"], ""],
    [[], ""],
  ])("%j", (a, b) => expect(cleanTranscript(a)).toBe(b));
});

describe("transcribing", () => {
  it("returns the words, reports progress and leaves no files behind", async () => {
    const seen: number[] = [];
    expect(await transcribe(put("a.m4a", "I can’t decide.|[Music]|Café or 家?"), v.voice, never, (p) => seen.push(p))).toBe("I can’t decide. Café or 家?");
    expect(seen.at(-1)).toBe(100);
    expect(readdirSync(v.voice.tempDir)).toEqual([]);
  });
  it.each([["DAMAGED", "couldn’t be read"], ["SILENT", "couldn’t hear"], ["NOSIGNAL", "couldn’t hear"], ["CRASH", "stopped unexpectedly"], ["HALFWAY", "stopped unexpectedly"], ["[Music]", "make out any words"]])("explains %s", async (words, why) => {
    await expect(transcribe(put("a.m4a", words), v.voice, never)).rejects.toThrow(why);
    expect(readdirSync(v.voice.tempDir)).toEqual([]);
  });
  it("says when the tools are missing", async () => {
    await expect(transcribe(put("a.m4a", "x"), { ...v.voice, model: "nope" }, never)).rejects.toThrow("aren’t set up");
  });
  it("stops the program when cancelled", async () => {
    const c = new AbortController();
    setTimeout(() => c.abort(new Error("cancelled")), 600);
    await expect(transcribe(put("a.m4a", "HANG"), v.voice, c.signal)).rejects.toThrow("cancelled");
    expect(readdirSync(v.voice.tempDir)).toEqual([]);
  });
  it("knows audio file types", () => {
    expect(["a.m4a", "B.MP3", "x.y.opus"].every(isAudio)).toBe(true);
    expect(["a.txt", "m4a", "a.exe", ""].some(isAudio)).toBe(false);
  });
});

const ffmpeg = resolve("tools/ffmpeg.exe");
describe.skipIf(!existsSync(ffmpeg))("the real FFmpeg", () => {
  const make = (...args: string[]) => expect(spawnSync(ffmpeg, ["-hide_banner", "-f", "lavfi", "-i", "sine=duration=1", ...args], { cwd: v.dir, windowsHide: true }).status).toBe(0);
  const hear = (name: string) => {
    writeFileSync(join(v.dir, "heard.mjs"), `import { writeFileSync } from "node:fs"; const a = process.argv; writeFileSync(a[a.indexOf("-of") + 1] + ".json", '{"transcription":[{"text":"a tone"}]}')`);
    return transcribe(join(v.dir, name), { ...v.voice, ffmpeg: [ffmpeg], whisper: [process.execPath, join(v.dir, "heard.mjs")] }, never);
  };
  it("reads every accepted type", async () => {
    const types = [...AUDIO_TYPES];
    make(...types.flatMap((t) => [...([".amr", ".3gp"].includes(t) ? ["-ar", "8000"] : []), `a${t}`]));
    expect(await Promise.all(types.map((t) => hear(`a${t}`)))).toEqual(types.map(() => "a tone"));
  });
  it("refuses a playlist dressed up as a recording, which could point to another computer", async () => {
    make("-c:a", "aac", "-movflags", "frag_keyframe+empty_moov+default_base_moof+global_sidx", "other.mp4");
    writeFileSync(join(v.dir, "memo.mp3"), `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT1S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet mimeType="audio/mp4"><Representation id="0" bandwidth="100000" codecs="mp4a.40.2" audioSamplingRate="44100"><BaseURL>${join(v.dir, "other.mp4")}</BaseURL></Representation></AdaptationSet></Period></MPD>`);
    await expect(hear("memo.mp3")).rejects.toThrow("couldn’t be read");
  });
});

describe("recordings in the app", () => {
  let store: Store; let built: ReturnType<typeof buildApp>;
  const inbox = () => join(v.dir, "inbox"); const shelf = () => join(v.dir, "audio");
  const open = async (ready = true) => {
    store = new Store(join(v.dir, "db", "r.db"));
    built = buildApp({ store, model: { url: "http://127.0.0.1:1", model: "m", idleMs: 100 }, ports: [1], voice: v.voice, audioDir: shelf(), inboxDir: inbox(), inboxSettleMs: 150 });
    if (ready) await built.app.ready();
    await built.inbox!.ready;
  };
  beforeEach(() => open());
  afterEach(() => built.app.close());
  const req = async (method: "GET" | "POST" | "DELETE", url: string, payload?: string, type = "application/octet-stream") => {
    const r = await built.app.inject({ method, url: `/api${url}`, headers: { host: "127.0.0.1:1", ...(payload !== undefined ? { "content-type": type } : {}) }, ...(payload !== undefined ? { payload } : {}) });
    return { code: r.statusCode, body: r.json() };
  };
  const until = (check: () => void) => vi.waitFor(check, { timeout: 40_000, interval: 50 });
  const texts = () => store.rants().map((r) => r.text).sort();
  const status = async () => (await req("GET", "/status")).body as Status;

  it("turns an uploaded memo into a rant and lets go of the audio", async () => {
    const r = (await req("POST", "/audio?name=Memo%201.m4a", "tea or coffee")).body as RantView;
    expect(r).toMatchObject({ source: "file", text: "", hasAudio: true, job: { type: "transcribe" } });
    await built.worker.idle();
    expect(store.rant(r.id)).toMatchObject({ text: "tea or coffee", hasAudio: false, job: { state: "done" } });
    expect(readdirSync(shelf())).toEqual([]);
  });
  it("adds speech after what was typed", async () => {
    const id = store.addRant("Typed first.", "typed");
    await req("POST", `/audio?name=mic.webm&spoken=1&rant=${id}`, "then spoken");
    await built.worker.idle();
    expect(store.rant(id)!.text).toBe("Typed first.\nthen spoken");
  });
  it("won’t read a rant while its recording is still being transcribed", async () => {
    const r = (await req("POST", "/audio?name=a.m4a", "HANG")).body as RantView;
    store.setText(r.id, "Typed words.");
    expect(await req("POST", `/rants/${r.id}/analyze`)).toMatchObject({ code: 409, body: { error: expect.stringContaining("recording") } });
    built.worker.cancel(store.rant(r.id)!.job!.id);
    await built.worker.idle();
    expect((await req("POST", `/rants/${r.id}/analyze`)).body.job.type).toBe("analyze");
  });
  it("keeps the recording when it fails, so it can be tried again", async () => {
    const r = (await req("POST", "/audio?name=a.m4a", "CRASH")).body as RantView;
    await built.worker.idle();
    expect(store.rant(r.id)).toMatchObject({ hasAudio: true, job: { state: "failed" } });
    const file = readdirSync(shelf())[0]!;
    writeFileSync(join(shelf(), file), "fine now");
    expect((await req("POST", `/rants/${r.id}/transcribe`)).code).toBe(200);
    await built.worker.idle();
    expect(store.rant(r.id)!.text).toBe("fine now");
    expect((await req("POST", `/rants/${r.id}/transcribe`)).code).toBe(404);
  });
  it("rejects what it can’t use, leaving nothing behind", async () => {
    expect((await req("POST", "/audio?name=a.txt", "x")).code).toBe(400);
    expect((await req("POST", "/audio?name=a.m4a", "")).code).toBe(400);
    expect((await req("POST", "/audio?name=a.m4a", "{}", "application/json")).code).toBe(400);
    expect((await req("POST", "/audio?name=a.m4a&rant=none", "x")).code).toBe(404);
    expect((await req("POST", "/rants", "raw bytes")).code).toBe(400);
    const r = (await req("POST", "/audio?name=a.m4a", "CRASH")).body as RantView;
    await built.worker.idle();
    expect((await req("POST", `/audio?name=b.m4a&rant=${r.id}`, "x")).code).toBe(409);
    expect((await req("POST", `/rants/${r.id}/analyze`)).code).toBe(400);
    expect(readdirSync(shelf())).toHaveLength(1);
    await req("DELETE", `/rants/${r.id}`);
    expect(readdirSync(shelf())).toEqual([]);
  });
  it("cannot be tricked into writing elsewhere by a file name", async () => {
    await req("POST", `/audio?name=${encodeURIComponent("../../evil.m4a")}`, "hello");
    expect(existsSync(join(v.dir, "..", "evil.m4a"))).toBe(false);
    expect(existsSync(join(v.dir, "evil.m4a"))).toBe(false);
    await built.worker.idle();
    expect(texts()).toEqual(["hello"]);
  });
  it("opens the same uploaded memo instead of making a second rant", async () => {
    const a = (await req("POST", "/audio?name=a.m4a", "same")).body as RantView;
    const b = (await req("POST", "/audio?name=b.m4a", "same")).body as RantView;
    expect(b.id).toBe(a.id);
    await built.worker.idle();
    expect(store.rants()).toHaveLength(1);
  });

  it("picks up memos from the inbox and leaves the originals alone", async () => {
    writeFileSync(join(inbox(), "Memo één 1.m4a"), "from my phone");
    mkdirSync(join(inbox(), "sub"));
    writeFileSync(join(inbox(), "sub", "b.mp3"), "in a folder");
    await until(() => expect(texts()).toEqual(["from my phone", "in a folder"]));
    expect(store.rants()[0]!.source).toBe("inbox");
    expect(readFileSync(join(inbox(), "Memo één 1.m4a"), "utf8")).toBe("from my phone");
  });
  it("waits for a slow copy to finish", async () => {
    const p = join(inbox(), "slow.m4a");
    for (const part of ["one", "one two", "one two three", "one two three four"]) { writeFileSync(p, part); await new Promise((r) => setTimeout(r, 90)); }
    await until(() => expect(texts()).toEqual(["one two three four"]));
    await new Promise((r) => setTimeout(r, 300));
    expect(store.rants()).toHaveLength(1);
  });
  it("handles one memo once: copies, restarts and deleted rants", async () => {
    writeFileSync(join(inbox(), "a.m4a"), "once");
    await until(() => expect(texts()).toEqual(["once"]));
    copyFileSync(join(inbox(), "a.m4a"), join(inbox(), "copy.m4a"));
    await new Promise((r) => setTimeout(r, 500));
    expect(store.rants()).toHaveLength(1);
    await req("DELETE", `/rants/${store.rants()[0]!.id}`);
    await built.app.close();
    await open();
    await new Promise((r) => setTimeout(r, 500));
    await built.inbox!.settled();
    expect(store.rants()).toEqual([]);
    await req("POST", "/audio?name=a.m4a", "once"); // adding it yourself still works
    await built.worker.idle();
    expect(texts()).toEqual(["once"]);
  });
  it("picks up memos that arrived while the app was closed", async () => {
    await built.app.close();
    writeFileSync(join(inbox(), "later.m4a"), "while you were out");
    await open();
    await until(() => expect(texts()).toEqual(["while you were out"]));
  });
  it("starts no work for new memos until the app is ready", async () => {
    await built.app.close();
    writeFileSync(join(inbox(), "early.m4a"), "early bird");
    await open(false);
    await until(() => expect(store.rants()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 100));
    expect(store.rants()[0]!.job!.state).toBe("queued");
    await built.app.ready();
    await until(() => expect(texts()).toEqual(["early bird"]));
  });
  it("leaves files that aren’t recordings closed, even ones it couldn’t open", async () => {
    const alone = constants.O_RDWR | 0x10000000; // libuv's "nobody else may open this", which only works if nobody has
    const [locked, free] = ["locked.pdf", "free.pdf"].map((f) => join(inbox(), f)) as [string, string];
    writeFileSync(join(v.dir, "x"), "x");
    renameSync(join(v.dir, "x"), locked);
    const held = openSync(locked, alone);
    writeFileSync(free, "x");
    await until(() => expect(built.inbox!.problems.size).toBe(2));
    await new Promise((r) => setTimeout(r, 200));
    closeSync(held);
    closeSync(openSync(free, alone));
    expect([...built.inbox!.problems.values()].every((p) => p.reason.includes("isn’t supported"))).toBe(true);
  });
  it("names files it can’t use, ignores clutter, and forgets removed files", async () => {
    for (const f of ["notes.pdf", ".hidden.m4a", "desktop.ini", "x.m4a.part", "~lock.m4a"]) writeFileSync(join(inbox(), f), "x");
    await until(() => expect(built.inbox!.problems.size).toBe(1));
    expect((await status()).inbox!.problems).toEqual([{ name: "notes.pdf", reason: expect.stringContaining("isn’t supported") }]);
    rmSync(join(inbox(), "notes.pdf"));
    await until(() => expect(built.inbox!.problems.size).toBe(0));
    writeFileSync(join(v.dir, "x"), "renamed after download");
    renameSync(join(inbox(), "x.m4a.part"), join(inbox(), "x.m4a"));
    await until(() => expect(store.rants()).toHaveLength(1));
  });
  it("finishes a transcription that was interrupted, without doubling the words", async () => {
    await req("POST", "/audio?name=a.m4a", "HANG");
    await new Promise((r) => setTimeout(r, 400));
    await built.app.close();
    const file = readdirSync(shelf())[0]!;
    writeFileSync(join(shelf(), file), "finished later");
    await open();
    await built.worker.idle();
    expect(texts()).toEqual(["finished later"]);
  });
  it("clears stray working copies at start-up", async () => {
    await built.app.close();
    writeFileSync(join(shelf(), "stray.m4a"), "x");
    await open();
    expect(readdirSync(shelf())).toEqual([]);
  });
  it("clears what a crash left behind, and nothing else", async () => {
    await built.app.close();
    const at = (f: string) => join(v.voice.tempDir, f);
    const mine = ["rants.db", "rants.db-wal", "backup-mine.db", "rant-matrix-2026-01-01.db", "voice-notes"];
    for (const f of [...mine, `backup-${crypto.randomUUID()}.db`, `backup-${crypto.randomUUID()}.db-journal`]) writeFileSync(at(f), "x");
    mkdirSync(at("voice-aB3xY9"));
    writeFileSync(at("voice-aB3xY9/audio.wav"), "private");
    await open();
    expect(readdirSync(v.voice.tempDir).sort()).toEqual(mine.sort());
  });
  it("reports whether voice is ready", async () => {
    expect((await status()).voice).toBe(true);
    rmSync(v.voice.model);
    expect((await status()).voice).toBe(false);
  });
});

it("upgrades a database made before voice existed", () => {
  const file = join(v.dir, "old.db");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE rants (id TEXT PRIMARY KEY, text TEXT NOT NULL, source TEXT NOT NULL, created_at INTEGER NOT NULL, outcome TEXT) STRICT; INSERT INTO rants VALUES ('r', 'old words', 'typed', 1, NULL)");
  db.close();
  for (let i = 0; i < 2; i++) { const s = new Store(file); expect(s.rant("r")).toMatchObject({ text: "old words", hasAudio: false }); s.close(); }
});

it("can upgrade again after an upgrade that was cut short", () => {
  const file = join(v.dir, "old.db");
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE rants (id TEXT PRIMARY KEY, text TEXT NOT NULL, source TEXT NOT NULL, created_at INTEGER NOT NULL, outcome TEXT) STRICT; INSERT INTO rants VALUES ('r', 'old words', 'typed', 1, NULL); CREATE TABLE seen_audio (x)");
  const exec = vi.spyOn(DatabaseSync.prototype, "exec");
  expect(() => new Store(file)).toThrow("seen_audio");
  (exec.mock.contexts[0] as DatabaseSync).close();
  exec.mockRestore();
  db.exec("DROP TABLE seen_audio");
  db.close();
  const s = new Store(file);
  expect(s.rant("r")).toMatchObject({ text: "old words", hasAudio: false });
  s.close();
});
