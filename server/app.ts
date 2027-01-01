import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Readable } from "node:stream";
import Fastify from "fastify";
import { ChatBody, EditsBody, RantBody, RantTextBody, WakeBody, type Status } from "../shared/api.ts";
import { fingerprint, MAX_MESSAGE_CHARS, type ChatPhase, type ChatProgress } from "../shared/chat.ts";
import { sampleDecision } from "../shared/sample.ts";
import { splitSentences } from "../shared/sentences.ts";
import type { Decision } from "../shared/types.ts";
import { advise, prompt } from "./advise.ts";
import { AudioShelf, Inbox, MAX_AUDIO_BYTES } from "./audio.ts";
import { CRISIS, extract, TOO_LONG } from "./extract.ts";
import { lengthOf, load, modelStatus, type ModelConfig } from "./ollama.ts";
import type { Store } from "./store.ts";
import { clearLeftovers, transcribe, VoiceError, voiceReady, type VoiceConfig } from "./transcribe.ts";
import { Worker } from "./worker.ts";

export interface AppOptions { store: Store; model: ModelConfig; /** Ports the app may be opened on. */ ports: number[];
  voice: VoiceConfig;
  audioDir: string;
  /** Folder watched for phone recordings. */
  inboxDir?: string;
  inboxSettleMs?: number;
}

const blank = (title: string, sentences: string[]): Decision => ({
  id: crypto.randomUUID(), title, titleOrigin: "ai", sentences, options: [], factors: [], scores: [], removed: [], warnings: [], reviewed: true,
});

export function buildApp({ store, model, ports, voice, audioDir, inboxDir, inboxSettleMs }: AppOptions) {
  const app = Fastify({ bodyLimit: 1_000_000 });
  const hosts = new Set(ports.flatMap((p) => [`127.0.0.1:${p}`, `localhost:${p}`]));
  const worker = new Worker(store, {
    analyze: async (job, signal, onProgress) => {
      const rant = store.rant(job.rantId);
      if (!rant) return;
      const result = await extract(rant.text, { config: model, signal, onProgress });
      signal.throwIfAborted();
      if (!store.rant(job.rantId)) return;
      if (result.kind === "decision") store.saveResult(job.rantId, result.decision);
      else store.setOutcome(job.rantId, result.kind);
    },
    transcribe: async (job, signal, onProgress) => {
      const file = store.audioOf(job.rantId);
      if (!file) return;
      onProgress(0, 100, "Turning your voice into text");
      const words = await transcribe(shelf.path(file), voice, signal, (p) => onProgress(p, 100, "Turning your voice into text"));
      signal.throwIfAborted();
      store.addTranscript(job.rantId, words);
      shelf.remove(file);
    },
    chat: async (job, signal, onProgress) => {
      const d = store.decisionOf(job.rantId);
      const { messages } = store.chat(job.rantId);
      if (!d || messages.at(-1)?.role !== "user") return;
      const since = Date.now();
      let shown = 0;
      let last = "";
      // Kept with the job, so the screen can follow along. A new phase is saved at once, the rest a few times a second.
      const onStep = (phase: ChatPhase, text: string) => {
        if (phase === last && Date.now() - shown < 400) return;
        shown = Date.now();
        last = phase;
        onProgress(0, 0, JSON.stringify({ phase, since, text } satisfies ChatProgress));
      };
      const answer = await advise(d, messages, { config: model, signal, onStep });
      signal.throwIfAborted();
      if (!store.rant(job.rantId)) return;
      store.addMessage(job.rantId, { role: "assistant", ...answer, basis: fingerprint(d) });
    },
  });
  clearLeftovers(voice.tempDir);
  // Memos can arrive before the AI is up. They are saved, but no work starts until the app is ready.
  let started = false;
  const shelf = new AudioShelf(store, audioDir, () => { if (started) worker.wake(); });
  const inbox = inboxDir ? new Inbox(inboxDir, shelf, inboxSettleMs) : null;

  // Only pages served by this app may talk to it, whatever site is open in another tab.
  app.addHook("onRequest", async (req, reply) => {
    const origin = req.headers.origin;
    const ok = hosts.has(req.headers.host ?? "") && (!origin || hosts.has(origin.replace(/^http:\/\//, "")));
    if (!ok) return reply.code(403).send({ error: "Not allowed." });
    reply.header("content-security-policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'");
    reply.header("x-content-type-options", "nosniff");
    reply.header("cache-control", "no-store");
  });
  app.setErrorHandler((e: Error & { statusCode?: number }, _req, reply) => {
    const code = e.statusCode ?? 500;
    if (code >= 500) console.error(e);
    reply.code(code).send({ error: code >= 500 ? "Something went wrong." : e.message });
  });
  const missing = (reply: { code: (n: number) => { send: (b: unknown) => unknown } }) => reply.code(404).send({ error: "That’s no longer here." });
  type ById = { Params: { id: string } };

  app.get("/api/rants", async () => store.rants());
  app.get("/api/status", async (): Promise<Status> => ({
    model: await modelStatus(model),
    voice: voiceReady(voice),
    inbox: inbox && { path: inbox.dir, problems: [...inbox.problems.values()] },
  }));
  /** Loads the AI before it's needed, so the wait is over by the time you ask. Not while other work is running, which may need the memory. */
  app.post("/api/wake", async (req) => {
    const found = store.decision(WakeBody.safeParse(req.body).data?.decision ?? "");
    // Room for the longest message too, so that sending one doesn't load it all again.
    const chars = found ? lengthOf(prompt(found.decision, store.chat(found.rantId).messages)) + MAX_MESSAGE_CHARS : 0;
    if (!worker.busy) void load(model, undefined, chars).catch(() => {}); // the chat itself says so if the AI can't run
    return { ok: true };
  });
  const badText = (error?: { issues: { code: string }[] }) => ({ error: error?.issues.some((i) => i.code === "too_big") ? TOO_LONG : "Write something first." });
  app.post("/api/rants", async (req, reply) => {
    const body = RantBody.safeParse(req.body);
    if (!body.success || !body.data.text.trim()) return reply.code(400).send(badText(body.error));
    return store.rant(store.addRant(body.data.text, body.data.source));
  });
  app.get<ById>("/api/rants/:id", async (req, reply) => store.rant(req.params.id) ?? missing(reply));
  // It carries the text twice: as it was, and as it should be.
  app.put<ById>("/api/rants/:id", { bodyLimit: 2_000_000 }, async (req, reply) => {
    const body = RantTextBody.safeParse(req.body);
    if (!body.success || !body.data.text.trim()) return reply.code(400).send(badText(body.error));
    const saved = store.setText(req.params.id, body.data.text, body.data.was);
    const rant = store.rant(req.params.id);
    if (rant && !saved) return reply.code(409).send({ error: "This rant has changed since you opened it. Check the words, then try again." });
    return rant ?? missing(reply);
  });
  app.delete<ById>("/api/rants/:id", async (req, reply) => {
    for (const job of store.openJobs(req.params.id)) worker.cancel(job);
    const file = store.audioOf(req.params.id);
    if (file) shelf.remove(file);
    return store.deleteRant(req.params.id) ? { ok: true } : missing(reply);
  });
  app.post<ById>("/api/rants/:id/analyze", async (req, reply) => {
    const rant = store.rant(req.params.id);
    if (!rant) return missing(reply);
    if (!rant.text.trim()) return reply.code(400).send({ error: "There are no words to read yet." });
    // You check a transcript before it is read.
    if (rant.job?.type === "transcribe" && (rant.job.state === "queued" || rant.job.state === "running")) return reply.code(409).send({ error: "The recording is still being turned into text. Wait for that, or stop it." });
    store.queue(rant.id, "analyze");
    worker.wake();
    return store.rant(req.params.id);
  });
  /** The body is the recording itself; the name is only used for its type. */
  app.addContentTypeParser("application/octet-stream", (_req, body, done) => done(null, body));
  app.post<{ Querystring: { name?: string; rant?: string; spoken?: string } }>("/api/audio", { bodyLimit: MAX_AUDIO_BYTES }, async (req, reply) => {
    const { name = "", rant, spoken } = req.query;
    if (req.headers["content-type"] !== "application/octet-stream") return reply.code(400).send({ error: "Send a recording." });
    if (rant && !store.rant(rant)) return missing(reply);
    if (rant && store.audioOf(rant)) return reply.code(409).send({ error: "This rant already has a recording waiting." });
    try {
      return store.rant((await shelf.add(req.body as Readable, name, spoken ? "spoken" : "file", rant))!);
    } catch (e) {
      if (e instanceof VoiceError) return reply.code(400).send({ error: e.message });
      throw e;
    }
  });
  app.post<ById>("/api/rants/:id/transcribe", async (req, reply) => {
    if (!store.audioOf(req.params.id)) return missing(reply);
    store.queue(req.params.id, "transcribe");
    worker.wake();
    return store.rant(req.params.id);
  });
  /** An empty matrix to fill in by hand. */
  app.post<ById>("/api/rants/:id/blank", async (req, reply) => {
    const rant = store.rant(req.params.id);
    if (!rant) return missing(reply);
    // Support is shown first, as when a rant is read. Asked again, the matrix opens.
    if (!rant.decisionId && rant.outcome !== "crisis" && CRISIS.test(rant.text)) {
      store.setOutcome(rant.id, "crisis");
      return store.rant(rant.id);
    }
    if (!rant.decisionId) store.saveResult(rant.id, blank("My decision", splitSentences(rant.text)));
    return store.rant(rant.id);
  });
  app.get("/api/backup", async (_req, reply) => {
    const file = join(voice.tempDir, `backup-${crypto.randomUUID()}.db`);
    try {
      store.backup(file);
      const day = new Date().toLocaleDateString("sv");
      return reply.type("application/octet-stream").header("content-disposition", `attachment; filename="rant-matrix-${day}.db"`).send(readFileSync(file));
    } finally {
      rmSync(file, { force: true });
    }
  });
  app.post("/api/example", async () => {
    const id = store.addRant(sampleDecision.sentences.join(" "), "typed");
    store.saveResult(id, { ...sampleDecision, id: crypto.randomUUID() });
    return store.rant(id);
  });
  app.post<ById>("/api/jobs/:id/cancel", async (req, reply) => (worker.cancel(req.params.id) ? { ok: true } : missing(reply)));
  app.get<ById>("/api/decisions/:id", async (req, reply) => store.decision(req.params.id) ?? missing(reply));
  app.post<ById>("/api/decisions/:id/edits", async (req, reply) => {
    const body = EditsBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: "That change isn’t valid." });
    return store.edit(req.params.id, body.data.edits) ?? missing(reply);
  });

  app.get<ById>("/api/decisions/:id/chat", async (req, reply) => {
    const found = store.decision(req.params.id);
    return found ? store.chat(found.rantId) : missing(reply);
  });
  app.post<ById>("/api/decisions/:id/chat", async (req, reply) => {
    const body = ChatBody.safeParse(req.body ?? {});
    if (!body.success) return reply.code(400).send({ error: "Write a message first. It can be up to 4,000 characters." });
    const found = store.decision(req.params.id);
    if (!found) return missing(reply);
    const { messages, job } = store.chat(found.rantId);
    if (job?.state === "queued" || job?.state === "running") return reply.code(409).send({ error: "Wait for the answer first, or stop it." });
    if (body.data.text) store.addMessage(found.rantId, { role: "user", text: body.data.text, crisis: false, changes: [], basis: "" });
    else if (messages.at(-1)?.role !== "user") return reply.code(400).send({ error: "There’s nothing to answer yet." });
    store.queue(found.rantId, "chat");
    worker.wake();
    return store.chat(found.rantId);
  });
  app.delete<ById>("/api/decisions/:id/chat", async (req, reply) => {
    const found = store.decision(req.params.id);
    if (!found) return missing(reply);
    const { job } = store.chat(found.rantId);
    if (job) worker.cancel(job.id);
    store.clearChat(found.rantId);
    return store.chat(found.rantId);
  });

  app.addHook("onReady", async () => { started = true; worker.wake(); });
  app.addHook("onClose", async () => { await inbox?.close(); await worker.close(); store.close(); });
  return { app, worker, inbox };
}
