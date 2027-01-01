import { fork } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { connect, createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { Store } from "../server/store.ts";

// Loaded before main.ts: a message stands in for Ctrl+C, the browser is only noted, and `dist` is ignored because a build may be replacing it.
const PRELOAD = `import cp from "node:child_process"; import fs from "node:fs"; import { syncBuiltinESMExports } from "node:module";
  const { spawn } = cp; const { existsSync } = fs;
  cp.spawn = (cmd, args, o) => (cmd === "cmd" ? fs.appendFileSync("opened.log", args.at(-1) + "\\n") : spawn(cmd, args, o));
  fs.existsSync = (p) => !/[\\\\/]dist$/.test(p) && existsSync(p);
  syncBuiltinESMExports();
  process.on("message", () => process.emit("SIGINT")).on("disconnect", () => process.exit());
  process.channel.unref();`;
// Stands in for "ollama serve": answers once a file called "go" exists, and never finishes a chat.
const AI = `const { createServer } = require("node:http"); const { appendFileSync, existsSync } = require("node:fs");
  const log = (s) => appendFileSync("ai.log", s + "\\n");
  log("started");
  setInterval(() => existsSync("stop") && process.exit(), 100);
  const serve = () => (existsSync("go") ? createServer((q, r) => { log(q.url); if (q.url !== "/api/chat") r.end('{"models":[]}'); }).listen(+process.env.OLLAMA_HOST.split(":")[1], "127.0.0.1") : setTimeout(serve, 50));
  serve();`;

const main = resolve(import.meta.dirname, "../server/main.ts");
const tsx = pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href;
const freePort = () => new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
const until = (check: () => unknown) => vi.waitFor(async () => { if (!(await check())) throw new Error(`Still waiting for ${check}`); }, { timeout: 25_000, interval: 50 });
const pause = () => new Promise((r) => setTimeout(r, 400));
const answers = (host: string, port: number) => new Promise<boolean>((done) => { const s = connect(port, host, () => { s.destroy(); done(true); }).on("error", () => done(false)); });

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => { for (const f of cleanups) await f(); }, 60_000);

/** A throwaway folder with its own ports, where the real main.ts can run without touching anything of yours. */
async function world(leftOver: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "main-"));
  const [port, aiPort] = [await freePort(), await freePort()];
  mkdirSync(join(dir, "inbox"));
  writeFileSync(join(dir, "serve.js"), AI);
  writeFileSync(join(dir, "preload.mjs"), PRELOAD);
  const store = new Store(join(dir, "data", "rants.db"));
  for (const text of leftOver) store.queue(store.addRant(text, "typed"), "analyze");
  store.close();
  const env = {
    ...process.env, PORT: String(port), RANT_DATA: join(dir, "data"), RANT_INBOX: join(dir, "inbox"),
    OLLAMA_URL: `http://127.0.0.1:${aiPort}`, OLLAMA_EXE: process.execPath, WHISPER_MODEL: join(dir, "none.bin"),
  };
  const launch = () => {
    const p = fork(main, ["--open"], { cwd: dir, env, execArgv: ["--disable-warning=ExperimentalWarning", "--import", tsx, "--import", pathToFileURL(join(dir, "preload.mjs")).href], stdio: ["ignore", "pipe", "pipe", "ipc"] });
    const run = { p, out: "" };
    for (const s of [p.stdout!, p.stderr!]) s.on("data", (b) => (run.out += b));
    const ended = new Promise<void>((r) => p.once("exit", () => r()));
    cleanups.unshift(async () => {
      if (p.connected) p.send("stop");
      const late = setTimeout(() => p.kill(), 10_000);
      await ended;
      clearTimeout(late);
    });
    return run;
  };
  cleanups.push(async () => {
    writeFileSync(join(dir, "stop"), ""); // for an AI whose app was killed
    await pause();
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const lines = (file: string) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), "utf8").trim().split("\n") : []);
  const query = (sql: string) => { const db = new DatabaseSync(join(dir, "data", "rants.db"), { readOnly: true }); try { return db.prepare(sql).all().map((r) => Object.values(r)[0]); } finally { db.close(); } };
  return { dir, port, aiPort, launch, lines, query, analyses: () => query("SELECT state FROM jobs WHERE type = 'analyze' ORDER BY seq") };
}

describe.concurrent("the real program", () => {
  it("leaves work and a second launch waiting until the AI is up", { timeout: 60_000 }, async () => {
    const w = await world(["Cat or dog?"]);
    writeFileSync(join(w.dir, "inbox", "new.m4a"), "a new memo");
    const first = w.launch();
    await until(() => w.lines("ai.log").length);
    const second = w.launch();
    await until(() => w.query("SELECT id FROM rants").length === 2); // the memo is in
    await pause();
    expect(w.analyses()).toEqual(["queued"]);
    await until(() => second.out.includes("already starting"));
    writeFileSync(join(w.dir, "go"), "");
    await until(() => second.p.exitCode !== null && w.lines("opened.log").length === 2);
    expect([second.p.exitCode, first.p.exitCode]).toEqual([0, null]);
    expect(first.out).toContain("Local AI is ready.");
    expect(w.lines("opened.log")).toEqual(Array(2).fill(`http://127.0.0.1:${w.port}`));
    await until(() => w.lines("ai.log").includes("/api/chat"));
    expect(w.analyses()).toEqual(["running"]);
    expect(w.lines("ai.log").filter((l) => l === "started")).toHaveLength(1);
  });

  it("listens on this computer only, and keeps unfinished work when closed", { timeout: 60_000 }, async () => {
    const w = await world(["Cat or dog?", "Tea or coffee?"]);
    writeFileSync(join(w.dir, "go"), "");
    const { p } = w.launch();
    await until(() => w.lines("ai.log").includes("/api/chat"));
    // Windows sends all of 127.x.x.x to this computer, so a server open to other devices answers here too.
    await until(() => answers("127.0.0.1", w.port));
    expect(await answers("127.0.0.2", w.port)).toBe(false);

    // An upload that is still going holds up closing. A spare connection, which browsers like to open, must not.
    const spare = connect(w.port, "127.0.0.1").on("error", () => {});
    const upload = connect(w.port, "127.0.0.1").on("error", () => {});
    upload.write(`POST /api/audio?name=a.m4a HTTP/1.1\r\nHost: 127.0.0.1:${w.port}\r\nContent-Type: application/octet-stream\r\nContent-Length: 1000\r\n\r\nstart`);
    await until(() => readdirSync(join(w.dir, "data", "audio")).length);
    p.send("stop");
    await until(async () => !(await answers("127.0.0.1", w.aiPort)));
    await pause();
    expect(w.analyses()).toEqual(["running", "queued"]);
    expect(p.exitCode).toBeNull();
    upload.destroy();
    await until(() => p.exitCode !== null);
    expect(p.exitCode).toBe(0);
    spare.destroy();
  });
});
