import { z } from "zod";

export class ModelError extends Error {
  constructor(readonly code: "offline" | "missing-model" | "timeout" | "invalid" | "failed", message: string) {
    super(message);
  }
}

export interface ModelConfig {
  url: string;
  model: string;
  /** Give up if the model sends nothing for this long. */
  idleMs: number;
}

export const defaultModel: ModelConfig = {
  url: process.env.OLLAMA_URL ?? "http://127.0.0.1:11435",
  model: process.env.RANT_MODEL ?? "gpt-oss:20b",
  idleMs: 300_000,
};

export interface Message { role: "system" | "user" | "assistant"; content: string }

/** Finds the first complete JSON object in the text, skipping any chatter or code fences. */
export function findJson(text: string): unknown {
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let quoted = false;
    for (let i = start; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === "\\") i++;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        try { return JSON.parse(text.slice(start, i + 1)); } catch { break; }
      }
    }
  }
  throw new ModelError("invalid", "The model did not return JSON.");
}

/** How long the model stays in memory after its last use. It takes about 13 GB, and a minute to load again. */
const KEEP = "30m";

/** Long hidden reasoning is slow on a laptop, so it is kept short or off where the model allows it. */
function thinking(model: string) {
  if (model.startsWith("gpt-oss")) return { think: "low" };
  if (model.startsWith("qwen3")) return { think: false };
  return {};
}

/** Follow an answer while it is being made. */
export interface Watch {
  /** The answer so far. */
  onText?: (soFar: string) => void;
  /** The model's private notes so far, for models that make them. */
  onThinking?: (soFar: string) => void;
  /** The answer didn't pass its checks, and is being asked for again. */
  onRetry?: () => void;
}

const SMALLEST = 12_288;
const STEP = 8_192;
const sizes = new Map<string, number>();
/** How much text the model gets room for. Changing it makes Ollama load the whole model again, about a minute, so it only ever grows. */
function roomFor(config: ModelConfig, chars: number): number {
  // Roughly 3 characters per token, plus room to think and answer.
  const steps = Math.max(0, Math.ceil((chars / 3 + 5_000 - SMALLEST) / STEP));
  const key = `${config.url} ${config.model}`;
  const size = Math.max(sizes.get(key) ?? 0, Math.min(32_768, SMALLEST + steps * STEP));
  sizes.set(key, size);
  return size;
}

export const lengthOf = (messages: Message[]) => messages.reduce((n, m) => n + m.content.length, 0);

async function send(config: ModelConfig, messages: Message[], schema: unknown, signal?: AbortSignal, watch: Watch = {}, chars = lengthOf(messages)): Promise<string> {
  const idle = new AbortController();
  let timer = setTimeout(() => idle.abort(), config.idleMs);
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(), config.idleMs); };
  try {
    const res = await fetch(`${config.url}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: config.model, messages, format: schema, stream: true, keep_alive: KEEP,
        ...thinking(config.model),
        options: { temperature: 0, seed: 1, num_ctx: roomFor(config, chars), num_predict: 5_000 },
      }),
      signal: signal ? AbortSignal.any([signal, idle.signal]) : idle.signal,
    });
    if (res.status === 404) throw new ModelError("missing-model", `The model ${config.model} isn’t downloaded.`);
    if (!res.ok || !res.body) throw new ModelError("failed", `Ollama answered with an error (${res.status}).`);
    let content = "";
    let notes = "";
    let pending = "";
    let finished = false;
    const read = (line: string) => {
      if (!line.trim()) return;
      const part = JSON.parse(line) as { message?: { content?: string; thinking?: string }; done?: boolean; error?: string };
      if (part.error) throw new ModelError("failed", `The model stopped: ${part.error}`);
      content += part.message?.content ?? "";
      notes += part.message?.thinking ?? "";
      finished ||= part.done === true;
    };
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      alive();
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop()!;
      const before = [content.length, notes.length];
      lines.forEach(read);
      if (notes.length > before[1]!) watch.onThinking?.(notes);
      if (content.length > before[0]!) watch.onText?.(content);
    }
    read(pending + decoder.decode());
    if (!finished) throw new ModelError("failed", "The model’s answer was cut off.");
    return content;
  } catch (e) {
    if (signal?.aborted) throw signal.reason;
    if (idle.signal.aborted) throw new ModelError("timeout", "The model took too long to respond.");
    if (e instanceof ModelError) throw e;
    if (e instanceof TypeError) throw new ModelError("offline", "Can’t reach Ollama. Is it running?");
    throw new ModelError("failed", "The model’s answer couldn’t be read.");
  } finally {
    clearTimeout(timer);
  }
}

/** Gets the model into memory. Quick if it's there already, up to a minute if not. Ollama does just this when there are no messages. `chars` is how long the question to come is. */
export async function load(config: ModelConfig, signal?: AbortSignal, chars = 0): Promise<void> {
  await send(config, [], undefined, signal, {}, chars);
}

/** Asks for JSON of a given shape. Bad output goes back with the problem explained, until it has had `tries` in all. */
export async function askJson<T>(config: ModelConfig, messages: Message[], shape: z.ZodType<T>, signal?: AbortSignal, watch: Watch = {}, tries = 2): Promise<T> {
  const schema = z.toJSONSchema(shape);
  let history = messages;
  for (let attempt = 1; ; attempt++) {
    const text = await send(config, history, schema, signal, watch);
    let problem: string;
    try {
      const parsed = shape.safeParse(findJson(text));
      if (parsed.success) return parsed.data;
      problem = z.prettifyError(parsed.error);
    } catch (e) {
      problem = (e as Error).message;
    }
    if (attempt >= tries) throw new ModelError("invalid", "The AI’s answer came back muddled. Try again.");
    watch.onRetry?.();
    history = [...messages, { role: "assistant", content: text }, { role: "user", content: `That did not fit the required JSON:\n${problem}\nReply again with only the corrected JSON object.` }];
  }
}

export type ModelStatus = "ready" | "offline" | "missing-model";
export async function modelStatus(config: ModelConfig): Promise<ModelStatus> {
  try {
    const res = await fetch(`${config.url}/api/tags`, { signal: AbortSignal.timeout(2_000) });
    const { models } = (await res.json()) as { models: { name: string }[] };
    return models.some((m) => m.name === config.model || m.name === `${config.model}:latest`) ? "ready" : "missing-model";
  } catch {
    return "offline";
  }
}
