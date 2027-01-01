import type { Job, Store } from "./store.ts";

export type Handler = (job: Job, signal: AbortSignal, progress: (done: number, total: number, label: string) => void) => Promise<void>;

/** The database can fail too, when the disk is full or another program holds on to it. That mustn't end the app. */
const report = (e: unknown) => console.error(e);

/** Runs queued jobs one at a time, so the AI and transcription never compete for memory. */
export class Worker {
  private current: { id: string; stop: AbortController } | null = null;
  private loop: Promise<void> | null = null;
  private closed = false;

  constructor(private store: Store, private handlers: Record<Job["type"], Handler>) {}

  get busy() { return this.loop !== null; }
  /** Call after queueing something. Safe to call at any time. */
  wake() {
    if (this.closed || this.loop) return;
    this.loop = this.drain().catch(report).finally(() => { this.loop = null; });
  }
  cancel(id: string) {
    const ok = this.store.finish(id, "cancelled");
    if (this.current?.id === id) this.current.stop.abort(new Error("cancelled"));
    return ok;
  }
  /** Stops now; the interrupted job is picked up again next time. */
  async close() {
    this.closed = true;
    this.current?.stop.abort(new Error("closing"));
    await this.loop;
  }
  /** Resolves when the queue is empty. */
  async idle() { while (this.loop) await this.loop; }

  private async drain() {
    let job: Job | null;
    while (!this.closed && (job = this.store.takeJob())) {
      const { id } = job;
      const stop = new AbortController();
      this.current = { id, stop };
      try {
        await this.handlers[job.type](job, stop.signal, (...p) => { try { this.store.progress(id, ...p); } catch (e) { report(e); } });
        this.store.finish(id, "done");
      } catch (e) {
        try {
          if (!this.closed) this.store.finish(id, "failed", e instanceof Error ? e.message : "Something went wrong.");
        } catch (again) { report(again); }
      } finally {
        this.current = null;
      }
    }
  }
}
