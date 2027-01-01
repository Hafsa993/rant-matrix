import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { Transform, type Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { watch, type FSWatcher } from "chokidar";
import type { Source } from "../shared/api.ts";
import type { Store } from "./store.ts";
import { isAudio, VoiceError } from "./transcribe.ts";

export const MAX_AUDIO_BYTES = 500_000_000;
const UNSUPPORTED = "That file type isn’t supported. Try M4A, MP3 or WAV.";

/** Holds working copies of recordings until they have been turned into text. */
export class AudioShelf {
  constructor(private store: Store, readonly dir: string, private onQueued: () => void) {
    mkdirSync(dir, { recursive: true });
    const wanted = new Set(store.audioFiles());
    for (const f of readdirSync(dir)) if (!wanted.has(f)) rmSync(join(dir, f), { recursive: true, force: true });
  }

  /** Saves a recording and queues it. With `rantId`, the words are added to that rant. Returns the rant's id. */
  async add(input: Readable, name: string, source: Source, rantId?: string): Promise<string | null> {
    if (!isAudio(name)) throw new VoiceError(UNSUPPORTED);
    const file = `${crypto.randomUUID()}${extname(name).toLowerCase()}`;
    const path = join(this.dir, file);
    const hash = createHash("sha256");
    let size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _enc, next) {
        size += chunk.length;
        if (size > MAX_AUDIO_BYTES) return next(new VoiceError("That recording is too big. The limit is 500 MB."));
        hash.update(chunk);
        next(null, chunk);
      },
    });
    try {
      await pipeline(input, meter, createWriteStream(path));
      if (!size) throw new VoiceError("That recording is empty.");
      const digest = hash.digest("hex");
      // The inbox keeps its originals, so anything seen before is skipped, even if you deleted the rant.
      if (source === "inbox" && this.store.audioSeen(digest)) { rmSync(path); return null; }
      const existing = rantId ? null : this.store.rantByAudio(digest);
      if (existing) { rmSync(path); return existing; }
      const id = this.store.addAudio(file, digest, source, rantId);
      this.onQueued();
      return id;
    } catch (e) {
      rmSync(path, { force: true });
      throw e;
    }
  }
  path(file: string) { return join(this.dir, file); }
  remove(file: string) { rmSync(this.path(file), { force: true, maxRetries: 5 }); }
}

export interface Problem { name: string; reason: string }

/** Watches the folder that phone recordings are sent to. Originals are never changed. */
export class Inbox {
  readonly problems = new Map<string, Problem>();
  private watcher: FSWatcher;
  private work: Promise<void> = Promise.resolve();
  readonly ready: Promise<void>;

  constructor(readonly dir: string, private shelf: AudioShelf, settleMs = 2_000) {
    mkdirSync(dir, { recursive: true });
    this.watcher = watch(dir, {
      depth: 2,
      ignored: (p) => /^(\.|~|desktop\.ini$|thumbs\.db$)|\.(tmp|part|partial|crdownload)$/i.test(basename(p)),
      awaitWriteFinish: { stabilityThreshold: settleMs, pollInterval: Math.min(200, settleMs / 2) },
    });
    this.ready = new Promise((r) => this.watcher.once("ready", r));
    const take = (p: string) => { this.work = this.work.then(() => this.take(p)); };
    this.watcher.on("add", take).on("change", take).on("unlink", (p) => this.problems.delete(p));
    this.watcher.on("error", (e) => this.problems.set(dir, { name: basename(dir), reason: `The inbox can’t be watched: ${(e as Error).message}` }));
  }
  private async take(path: string) {
    this.problems.delete(path);
    try {
      if (!existsSync(path)) return;
      // Checked before opening: a file that is opened but never read stays open, and an error in it would end the app.
      if (!isAudio(path)) throw new VoiceError(UNSUPPORTED);
      await this.shelf.add(createReadStream(path), basename(path), "inbox");
    } catch (e) {
      this.problems.set(path, { name: basename(path), reason: e instanceof VoiceError ? e.message : "This file couldn’t be opened." });
    }
  }
  /** Resolves when files noticed so far have been handled. */
  async settled() { await this.work; }
  async close() { await this.watcher.close(); await this.work; }
}
