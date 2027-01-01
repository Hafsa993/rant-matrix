import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { join } from "node:path";
import { buildApp } from "./app.ts";
import { LocalAi } from "./localAi.ts";
import { defaultModel } from "./ollama.ts";
import { serveScreens } from "./static.ts";
import { Store } from "./store.ts";

const root = join(import.meta.dirname, "..");
const port = Number(process.env.PORT ?? 4317);
const url = `http://127.0.0.1:${port}`;
const open = () => { if (process.argv.includes("--open")) spawn("cmd", ["/c", "start", "", url], { stdio: "ignore", windowsHide: true }); };

// Starting it twice just opens the one that's already running.
const openRunning = async (waitMs: number) => {
  if (!(await fetch(`${url}/api/status`, { signal: AbortSignal.timeout(waitMs) }).then((r) => r.ok, () => false))) return;
  console.log(`Rant Matrix is already running at ${url}`);
  open();
  process.exit(0);
};
await openRunning(1_500);

const data = process.env.RANT_DATA ?? join(root, "data");
mkdirSync(data, { recursive: true });
/** Only one copy may use a data folder. Holding a named pipe marks it as taken, and Windows lets go of it however the program ends. */
const claim = () => new Promise<boolean>((done, fail) => {
  if (process.platform !== "win32") return done(true);
  const name = createHash("sha256").update(realpathSync.native(data).toLowerCase()).digest("hex");
  const lock = createServer((s) => s.destroy());
  lock.once("error", (e: NodeJS.ErrnoException) => (e.code === "EADDRINUSE" ? done(false) : fail(e)));
  lock.listen(`\\\\.\\pipe\\rant-matrix-${name}`, () => done(true)).unref();
});
// The other copy answers only once its AI is up, which can take half a minute. If it's closing instead, this one takes over.
const giveUp = Date.now() + 45_000;
for (let told = false; !(await claim()); await new Promise((r) => setTimeout(r, 250))) {
  await openRunning(5_000);
  if (!told) console.log("Rant Matrix is already starting. Waiting for it…");
  told = true;
  if (Date.now() > giveUp) { console.error("Another copy of Rant Matrix is using the same data, but isn’t answering. Close its window and try again."); process.exit(1); }
}
const store = new Store(join(data, "rants.db"));
const { app, worker, inbox } = buildApp({
  store, model: defaultModel, ports: [port, 5173],
  voice: {
    ffmpeg: [join(root, "tools", "ffmpeg.exe")],
    whisper: [join(root, "tools", "whisper", "whisper-cli.exe")],
    model: process.env.WHISPER_MODEL ?? join(root, "models", "ggml-small-q5_1.bin"),
    tempDir: data,
  },
  audioDir: join(data, "audio"),
  inboxDir: process.env.RANT_INBOX ?? join(root, "inbox"),
});
if (existsSync(join(root, "dist"))) serveScreens(app, join(root, "dist"));

const ai = new LocalAi(defaultModel.url, [process.env.OLLAMA_EXE ?? join(root, "tools", "ollama", "ollama.exe")]);
// Browsers open spare connections in advance, and closing would wait for them.
const spare = new Set<Socket>();
app.server.on("connection", (s) => { spare.add(s); s.once("close", () => spare.delete(s)); }).on("request", (req) => spare.delete(req.socket));
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  // The worker stops first, or it would take the AI going away as a failed job.
  await worker.close();
  ai.stop();
  const closed = app.close();
  for (const s of spare) s.destroy();
  await closed;
  process.exit(0);
};
for (const s of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) process.once(s, () => void stop());

// The AI must be up before jobs left over from last time start again.
const ready = await ai.start();
try {
  await app.listen({ host: "127.0.0.1", port });
} catch (e) {
  await worker.close();
  ai.stop();
  throw e;
}
console.log(`Rant Matrix is running at ${url}\nPhone recordings go in: ${inbox!.dir}\n${ready ? "Local AI is ready." : "The local AI didn’t start. You can still fill in a matrix by hand."}\nClose this window to stop.`);
open();
