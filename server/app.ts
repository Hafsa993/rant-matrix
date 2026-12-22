import Fastify from "fastify";
import { EditsBody, RantBody } from "../shared/api.ts";
import { sampleDecision } from "../shared/sample.ts";
import { splitSentences } from "../shared/sentences.ts";
import type { Decision } from "../shared/types.ts";
import { extract } from "./extract.ts";
import { modelStatus, type ModelConfig } from "./ollama.ts";
import type { Store } from "./store.ts";
import { Worker } from "./worker.ts";

export interface AppOptions { store: Store; model: ModelConfig; /** Ports the app may be opened on. */ ports: number[] }

const blank = (title: string, sentences: string[]): Decision => ({
  id: crypto.randomUUID(), title, sentences, options: [], factors: [], scores: [], removed: [], warnings: [], reviewed: true,
});

export function buildApp({ store, model, ports }: AppOptions) {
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
    transcribe: async () => { throw new Error("Voice isn’t set up yet."); },
  });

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
  app.get("/api/status", async () => ({ model: await modelStatus(model) }));
  app.post("/api/rants", async (req, reply) => {
    const body = RantBody.safeParse(req.body);
    if (!body.success || !body.data.text.trim()) return reply.code(400).send({ error: "Write something first." });
    return store.rant(store.addRant(body.data.text, body.data.source));
  });
  app.get<ById>("/api/rants/:id", async (req, reply) => store.rant(req.params.id) ?? missing(reply));
  app.put<ById>("/api/rants/:id", async (req, reply) => {
    const body = RantBody.safeParse(req.body);
    if (!body.success || !body.data.text.trim()) return reply.code(400).send({ error: "Write something first." });
    return store.setText(req.params.id, body.data.text) ? store.rant(req.params.id) : missing(reply);
  });
  app.delete<ById>("/api/rants/:id", async (req, reply) => {
    const job = store.rant(req.params.id)?.job;
    if (job && (job.state === "queued" || job.state === "running")) worker.cancel(job.id);
    return store.deleteRant(req.params.id) ? { ok: true } : missing(reply);
  });
  app.post<ById>("/api/rants/:id/analyze", async (req, reply) => {
    if (!store.rant(req.params.id)) return missing(reply);
    store.queue(req.params.id, "analyze");
    worker.wake();
    return store.rant(req.params.id);
  });
  /** An empty matrix to fill in by hand. */
  app.post<ById>("/api/rants/:id/blank", async (req, reply) => {
    const rant = store.rant(req.params.id);
    if (!rant) return missing(reply);
    if (!rant.decisionId) store.saveResult(rant.id, blank("My decision", splitSentences(rant.text)));
    return store.rant(rant.id);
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

  app.addHook("onReady", async () => worker.wake());
  app.addHook("onClose", async () => { await worker.close(); store.close(); });
  return { app, worker };
}
