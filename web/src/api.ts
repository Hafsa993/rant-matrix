import type { RantView, Source, Status } from "../../shared/api.ts";
import type { ChatView } from "../../shared/chat.ts";
import { applyEdit, type Edit } from "../../shared/edits.ts";
import type { Decision } from "../../shared/types.ts";

export async function call<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, keepalive,
      ...(body === undefined ? {} : body instanceof Blob ? { headers: { "content-type": "application/octet-stream" }, body } : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new Error("Can’t reach the app. Is it still running?");
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "Something went wrong.");
  return data;
}

export const api = {
  rants: () => call<RantView[]>("GET", "/rants"),
  rant: (id: string) => call<RantView>("GET", `/rants/${id}`),
  status: () => call<Status>("GET", "/status"),
  /** Gets the AI ready in the background, with room to talk about this decision. Fine if it fails. */
  wake: (decision: string) => void call("POST", "/wake", { decision }).catch(() => {}),
  addRant: (text: string, source: Source) => call<RantView>("POST", "/rants", { text, source }),
  /** Refused if the saved text is no longer what it `was`. */
  setText: (id: string, text: string, was: string) => call<RantView>("PUT", `/rants/${id}`, { text, was }),
  deleteRant: (id: string) => call("DELETE", `/rants/${id}`),
  analyze: (id: string) => call<RantView>("POST", `/rants/${id}/analyze`),
  transcribe: (id: string) => call<RantView>("POST", `/rants/${id}/transcribe`),
  addAudio: (audio: Blob, name: string, spoken: boolean, rant?: string) =>
    call<RantView>("POST", `/audio?${new URLSearchParams({ name, ...(spoken ? { spoken: "1" } : {}), ...(rant ? { rant } : {}) })}`, audio),
  blank: (id: string) => call<RantView>("POST", `/rants/${id}/blank`),
  example: () => call<RantView>("POST", "/example"),
  cancel: (jobId: string) => call("POST", `/jobs/${jobId}/cancel`),
  decision: (id: string) => call<{ decision: Decision; rantId: string }>("GET", `/decisions/${id}`),
  chat: (id: string) => call<ChatView>("GET", `/decisions/${id}/chat`),
  say: (id: string, text?: string) => call<ChatView>("POST", `/decisions/${id}/chat`, text ? { text } : {}),
  clearChat: (id: string) => call<ChatView>("DELETE", `/decisions/${id}/chat`),
};

/**
 * Shows edits at once and saves them shortly after, in order. Failed saves stay
 * queued and are sent again with the next edit or retry.
 */
export class DecisionEditor {
  decision: Decision;
  error: string | null = null;
  private pending: Edit[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private sending: Promise<void> | null = null;

  constructor(start: Decision, private changed: () => void, private delay = 250) { this.decision = start; }

  edit = (e: Edit) => {
    this.decision = applyEdit(this.decision, e);
    const last = this.pending.at(-1);
    // Dragging a slider makes many changes; only the last one matters.
    if (e.type === "weight" && last?.type === "weight" && last.factorId === e.factorId) this.pending[this.pending.length - 1] = e;
    else this.pending.push(e);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delay);
    this.changed();
  };
  get unsaved() { return this.pending.length > 0 || this.sending !== null; }

  async flush(keepalive = false): Promise<void> {
    clearTimeout(this.timer);
    if (this.sending) await this.sending;
    if (!this.pending.length) return;
    const batch = this.pending;
    this.pending = [];
    this.sending = call("POST", `/decisions/${this.decision.id}/edits`, { edits: batch }, keepalive)
      .then(() => { this.error = null; })
      .catch((e: Error) => { this.pending = [...batch, ...this.pending]; this.error = e.message; })
      .finally(() => { this.sending = null; this.changed(); });
    await this.sending;
  }
}
