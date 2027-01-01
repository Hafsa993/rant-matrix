import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { JobState, JobView, RantView, Source } from "../shared/api.ts";
import type { ChatMessage, ChatProgress, ChatView } from "../shared/chat.ts";
import { applyEdit, type Edit } from "../shared/edits.ts";
import { mergeRerun } from "../shared/merge.ts";
import type { Decision } from "../shared/types.ts";

export interface Job { id: string; rantId: string; type: JobView["type"] }
type Row = Record<string, string | number | null>;

export class Store {
  private db: DatabaseSync;

  constructor(file: string) {
    if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
    this.db = new DatabaseSync(file);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS rants (
        id TEXT PRIMARY KEY, text TEXT NOT NULL, source TEXT NOT NULL, created_at INTEGER NOT NULL, outcome TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS decisions (
        id TEXT PRIMARY KEY, rant_id TEXT NOT NULL UNIQUE REFERENCES rants(id) ON DELETE CASCADE,
        doc TEXT NOT NULL, updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS jobs (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
        rant_id TEXT NOT NULL REFERENCES rants(id) ON DELETE CASCADE,
        type TEXT NOT NULL, state TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
        label TEXT NOT NULL DEFAULT '', error TEXT
      ) STRICT;
    `);
    // All or nothing, so an upgrade that is cut short can be done again.
    this.tx(() => {
      const { user_version: version } = this.get("PRAGMA user_version") as { user_version: number };
      if (version < 1) this.db.exec(`
        ALTER TABLE rants ADD COLUMN audio TEXT;
        ALTER TABLE rants ADD COLUMN audio_hash TEXT;
        CREATE TABLE seen_audio (hash TEXT PRIMARY KEY) STRICT;
        PRAGMA user_version = 1;
      `);
      if (version < 2) this.db.exec(`
        CREATE TABLE messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT, rant_id TEXT NOT NULL REFERENCES rants(id) ON DELETE CASCADE,
          role TEXT NOT NULL, text TEXT NOT NULL, crisis INTEGER NOT NULL, changes TEXT NOT NULL, basis TEXT NOT NULL
        ) STRICT;
        PRAGMA user_version = 2;
      `);
    });
    // Work that was interrupted by closing the app starts again.
    this.db.exec("UPDATE jobs SET state = 'queued', done = 0 WHERE state = 'running'; UPDATE jobs SET label = '' WHERE type = 'chat'");
  }

  /** Writes a complete, consistent copy of the database. */
  backup(file: string) { this.db.prepare("VACUUM INTO ?").run(file); }

  close() { this.db.close(); }

  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  private get(sql: string, ...args: (string | number | null)[]) { return this.db.prepare(sql).get(...args) as Row | undefined; }
  private run(sql: string, ...args: (string | number | null)[]) { return Number(this.db.prepare(sql).run(...args).changes); }

  // --- rants ---
  addRant(text: string, source: Source, now = Date.now()): string {
    const id = crypto.randomUUID();
    this.run("INSERT INTO rants (id, text, source, created_at) VALUES (?, ?, ?, ?)", id, text, source, now);
    return id;
  }
  /** With `was`, only if that is still the text. */
  setText(id: string, text: string, was: string | null = null) { return this.run("UPDATE rants SET text = ? WHERE id = ? AND text = coalesce(?, text)", text, id, was) > 0; }
  setOutcome(id: string, outcome: RantView["outcome"]) { this.run("UPDATE rants SET outcome = ? WHERE id = ?", outcome, id); }
  /** Overwrites the deleted text on disk, including the recent-changes log. */
  deleteRant(id: string) {
    const ok = this.run("DELETE FROM rants WHERE id = ?", id) > 0;
    if (ok) this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    return ok;
  }

  private view = (r: Row): RantView => ({
    id: r.id as string,
    text: r.text as string,
    source: r.source as Source,
    createdAt: r.created_at as number,
    outcome: r.outcome as RantView["outcome"],
    decisionId: r.decision_id as string | null,
    title: r.title as string | null,
    hasAudio: r.audio !== null,
    job: r.job_id ? Store.jobView(r) : null,
  });
  private static jobView = (r: Row): JobView => ({
    id: r.job_id as string, type: r.type as JobView["type"], state: r.state as JobState,
    done: r.done as number, total: r.total as number, label: r.label as string, error: r.error as string | null,
  });
  /** Shows the job that is open, the one that runs first if there are more, and otherwise the newest. */
  private static VIEW = `
    SELECT r.*, d.id AS decision_id, json_extract(d.doc, '$.title') AS title,
      j.id AS job_id, j.type, j.state, j.done, j.total, j.label, j.error
    FROM rants r LEFT JOIN decisions d ON d.rant_id = r.id
    LEFT JOIN jobs j ON j.seq = coalesce(
      (SELECT min(seq) FROM jobs WHERE rant_id = r.id AND type != 'chat' AND state IN ('queued', 'running')),
      (SELECT max(seq) FROM jobs WHERE rant_id = r.id AND type != 'chat'))`;
  rants() { return (this.db.prepare(`${Store.VIEW} ORDER BY r.created_at DESC, r.rowid DESC`).all() as Row[]).map(this.view); }
  rant(id: string) { const r = this.get(`${Store.VIEW} WHERE r.id = ?`, id); return r ? this.view(r) : null; }

  // --- recordings ---
  /** Attaches a recording to a rant (a new one unless given) and queues it for transcription. */
  addAudio(file: string, hash: string, source: Source, rantId?: string): string {
    const id = rantId ?? this.addRant("", source);
    this.tx(() => {
      if (!this.run("UPDATE rants SET audio = ?, audio_hash = ? WHERE id = ? AND audio IS NULL", file, hash, id)) throw new Error("This rant already has a recording waiting.");
      this.run("INSERT OR IGNORE INTO seen_audio (hash) VALUES (?)", hash);
    });
    this.queue(id, "transcribe");
    return id;
  }
  audioOf(rantId: string) { return (this.get("SELECT audio FROM rants WHERE id = ?", rantId)?.audio ?? null) as string | null; }
  audioFiles() { return (this.db.prepare("SELECT audio FROM rants WHERE audio IS NOT NULL").all() as Row[]).map((r) => r.audio as string); }
  audioSeen(hash: string) { return this.get("SELECT 1 FROM seen_audio WHERE hash = ?", hash) !== undefined; }
  rantByAudio(hash: string) { return (this.get("SELECT id FROM rants WHERE audio_hash = ?", hash)?.id ?? null) as string | null; }
  /** Adds the words after any existing text and lets go of the recording, in one step. */
  addTranscript(rantId: string, words: string) {
    this.run("UPDATE rants SET text = CASE WHEN trim(text) = '' THEN ? ELSE text || char(10) || ? END, audio = NULL WHERE id = ? AND audio IS NOT NULL", words, words, rantId);
  }

  // --- decisions ---
  decision(id: string): { decision: Decision; rantId: string } | null {
    const r = this.get("SELECT doc, rant_id FROM decisions WHERE id = ?", id);
    return r ? { decision: JSON.parse(r.doc as string) as Decision, rantId: r.rant_id as string } : null;
  }
  /** Saves an AI result. If the rant already has a decision, your edits to it are kept. */
  saveResult(rantId: string, fresh: Decision, now = Date.now()): string {
    return this.tx(() => {
      const r = this.get("SELECT doc FROM decisions WHERE rant_id = ?", rantId);
      const doc = r ? mergeRerun(JSON.parse(r.doc as string) as Decision, fresh) : fresh;
      this.run(
        "INSERT INTO decisions (id, rant_id, doc, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (rant_id) DO UPDATE SET doc = excluded.doc, updated_at = excluded.updated_at",
        doc.id, rantId, JSON.stringify(doc), now,
      );
      this.setOutcome(rantId, "decision");
      return doc.id;
    });
  }
  edit(id: string, edits: Edit[], now = Date.now()): Decision | null {
    return this.tx(() => {
      const found = this.decision(id);
      if (!found) return null;
      const next = edits.reduce(applyEdit, found.decision);
      if (next !== found.decision) this.run("UPDATE decisions SET doc = ?, updated_at = ? WHERE id = ?", JSON.stringify(next), now, id);
      return next;
    });
  }

  /** The decision made from a rant. */
  decisionOf(rantId: string): Decision | null {
    const r = this.get("SELECT doc FROM decisions WHERE rant_id = ?", rantId);
    return r ? (JSON.parse(r.doc as string) as Decision) : null;
  }

  // --- chat ---
  addMessage(rantId: string, m: Omit<ChatMessage, "id">) {
    this.run("INSERT INTO messages (rant_id, role, text, crisis, changes, basis) VALUES (?, ?, ?, ?, ?, ?)", rantId, m.role, m.text, Number(m.crisis), JSON.stringify(m.changes), m.basis);
  }
  chat(rantId: string): ChatView {
    const messages = (this.db.prepare("SELECT * FROM messages WHERE rant_id = ? ORDER BY id").all(rantId) as Row[]).map((r): ChatMessage => ({
      id: r.id as number, role: r.role as ChatMessage["role"], text: r.text as string, crisis: !!r.crisis, changes: JSON.parse(r.changes as string) as ChatMessage["changes"], basis: r.basis as string,
    }));
    const job = this.get("SELECT *, id AS job_id FROM jobs WHERE rant_id = ? AND type = 'chat' ORDER BY seq DESC LIMIT 1", rantId);
    // A chat job keeps its progress in its label.
    const progress = job?.state === "running" && job.label ? (JSON.parse(job.label as string) as ChatProgress) : null;
    return { messages, job: job ? { ...Store.jobView(job), label: "" } : null, progress };
  }
  /** Erases the conversation, including unfinished replies kept with its jobs. */
  clearChat(rantId: string) {
    this.tx(() => {
      this.run("DELETE FROM messages WHERE rant_id = ?", rantId);
      this.run("DELETE FROM jobs WHERE rant_id = ? AND type = 'chat'", rantId);
    });
    this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  }

  // --- jobs ---
  openJobs(rantId: string) { return (this.db.prepare("SELECT id FROM jobs WHERE rant_id = ? AND state IN ('queued', 'running')").all(rantId) as Row[]).map((r) => r.id as string); }
  /** Queues work for a rant, or returns the job of that type already waiting or running. */
  queue(rantId: string, type: Job["type"]): string {
    return this.tx(() => {
      const open = this.get("SELECT id FROM jobs WHERE rant_id = ? AND state IN ('queued', 'running') AND type = ?", rantId, type);
      if (open) return open.id as string;
      const id = crypto.randomUUID();
      this.run("INSERT INTO jobs (id, rant_id, type, state, label) VALUES (?, ?, ?, 'queued', ?)", id, rantId, type, type === "chat" ? "" : "Waiting");
      return id;
    });
  }
  takeJob(): Job | null {
    const r = this.get("UPDATE jobs SET state = 'running' WHERE seq = (SELECT min(seq) FROM jobs WHERE state = 'queued') RETURNING id, rant_id, type");
    return r ? { id: r.id as string, rantId: r.rant_id as string, type: r.type as Job["type"] } : null;
  }
  progress(id: string, done: number, total: number, label: string) { this.run("UPDATE jobs SET done = ?, total = ?, label = ? WHERE id = ? AND state = 'running'", done, total, label, id); }
  /** However a chat job ends, the AI's notes and half-written reply go with it. */
  finish(id: string, state: "done" | "failed" | "cancelled", error: string | null = null) { return this.run("UPDATE jobs SET state = ?, error = ?, label = iif(type = 'chat', '', label) WHERE id = ? AND state IN ('queued', 'running')", state, error, id) > 0; }
}
