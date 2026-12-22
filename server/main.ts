import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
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
const running = await fetch(`${url}/api/status`, { signal: AbortSignal.timeout(1_500) }).then((r) => r.ok, () => false);
if (running) { console.log(`Rant Matrix is already running at ${url}`); open(); process.exit(0); }

const data = process.env.RANT_DATA ?? join(root, "data");
mkdirSync(data, { recursive: true });
const store = new Store(join(data, "rants.db"));
const { app, inbox } = buildApp({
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
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  ai.stop();
  await app.close();
  process.exit(0);
};
for (const s of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) process.once(s, () => void stop());

// The AI must be up before jobs left over from last time start again.
const ready = await ai.start();
try {
  await app.listen({ host: "127.0.0.1", port });
} catch (e) {
  ai.stop();
  throw e;
}
console.log(`Rant Matrix is running at ${url}\nPhone recordings go in: ${inbox!.dir}\n${ready ? "Local AI is ready." : "The local AI didn’t start. You can still fill in a matrix by hand."}\nClose this window to stop.`);
open();
