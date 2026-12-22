import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { LocalAi } from "../server/localAi.ts";
import { fakeOllama } from "./fakeOllama.ts";

let dir: string; let url: string; let ai: LocalAi | undefined;
const freePort = () => new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });
beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), "ai-")); url = `http://127.0.0.1:${await freePort()}`; ai = undefined; });
afterEach(() => { ai?.stop(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const program = (code: string) => { const f = join(dir, "fake.mjs"); writeFileSync(f, code); return [process.execPath, f]; };
const alive = () => fetch(`${url}/api/version`).then((r) => r.json(), () => null) as Promise<Record<string, string> | null>;

const SERVER = `import { createServer } from "node:http";
  const [host, port] = process.env.OLLAMA_HOST.split(":");
  setTimeout(() => createServer((q, r) => r.end(JSON.stringify({ gpu: process.env.OLLAMA_IGPU_ENABLE, host }))).listen(port, host), 300);`;

it("starts the bundled AI on this computer only, and stops it", async () => {
  ai = new LocalAi(url, program(SERVER));
  expect(await ai.start()).toBe(true);
  expect(await alive()).toEqual({ gpu: "1", host: "127.0.0.1" });
  ai.stop();
  await new Promise((r) => setTimeout(r, 300));
  expect(await alive()).toBeNull();
  ai.stop(); // harmless twice
});
it("stops the helper process that holds the model too", async () => {
  ai = new LocalAi(url, program(`import { spawn } from "node:child_process"; import { writeFileSync } from "node:fs";
    writeFileSync(${JSON.stringify(join(dir, "helper.mjs"))}, ${JSON.stringify(SERVER)});
    spawn(process.execPath, [${JSON.stringify(join(dir, "helper.mjs"))}], { stdio: "ignore", detached: true }); setInterval(() => {}, 1000);`));
  expect(await ai.start()).toBe(true);
  ai.stop();
  await new Promise((r) => setTimeout(r, 300));
  expect(await alive()).toBeNull();
});
it("uses one that is already running and leaves it running", async () => {
  const f = await fakeOllama([]);
  ai = new LocalAi(f.url, program(`import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(join(dir, "started"))}, "")`));
  expect(await ai.start()).toBe(true);
  await new Promise((r) => setTimeout(r, 500));
  expect(existsSync(join(dir, "started"))).toBe(false);
  ai.stop();
  expect((await fetch(`${f.url}/api/version`)).ok).toBe(true);
  await f.close();
});
it.each([["is missing", () => ["C:/nope/ollama.exe"]], ["crashes", () => program("process.exit(1)")], ["never answers", () => program("setInterval(() => {}, 1000)")]])("carries on without AI when it %s", async (_n, cmd) => {
  ai = new LocalAi(url, cmd());
  const t = Date.now();
  expect(await ai.start(1_500)).toBe(false);
  expect(Date.now() - t).toBeLessThan(6_000);
});
