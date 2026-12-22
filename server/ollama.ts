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

/** Long hidden reasoning is slow on a laptop, so it is kept short or off where the model allows it. */
function thinking(model: string) {
  if (model.startsWith("gpt-oss")) return { think: "low" };
  if (model.startsWith("qwen3")) return { think: false };
  return {};
}

async function send(config: ModelConfig, messages: Message[], schema: unknown, signal?: AbortSignal): Promise<string> {
  const idle = new AbortController();
  let timer = setTimeout(() => idle.abort(), config.idleMs);
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(), config.idleMs); };
  const chars = messages.reduce((n, m) => n + m.content.length, 0);
  // Roughly 3 characters per token, plus room to think and answer.
  const num_ctx = Math.min(32_768, Math.max(8_192, Math.ceil((chars / 3 + 5_000) / 2048) * 2048));
  try {
    const res = await fetch(`${config.url}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: config.model, messages, format: schema, stream: true, keep_alive: "5m",
        ...thinking(config.model),
        options: { temperature: 0, seed: 1, num_ctx, num_predict: 5_000 },
      }),
      signal: signal ? AbortSignal.any([signal, idle.signal]) : idle.signal,
    });
    if (res.status === 404) throw new ModelError("missing-model", `The model ${config.model} isn’t downloaded.`);
    if (!res.ok || !res.body) throw new ModelError("failed", `Ollama answered with an error (${res.status}).`);
    let content = "";
    let pending = "";
    let finished = false;
    const read = (line: string) => {
      if (!line.trim()) return;
      const part = JSON.parse(line) as { message?: { content?: string }; done?: boolean; error?: string };
      if (part.error) throw new ModelError("failed", `The model stopped: ${part.error}`);
      content += part.message?.content ?? "";
      finished ||= part.done === true;
    };
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      alive();
      pending += decoder.decode(chunk, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop()!;
      lines.forEach(read);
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

/** Asks for JSON of a given shape. Bad output gets one more try, with the problem explained. */
export async function askJson<T>(config: ModelConfig, messages: Message[], shape: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
  const schema = z.toJSONSchema(shape);
  let history = messages;
  for (let attempt = 0; ; attempt++) {
    const text = await send(config, history, schema, signal);
    let problem: string;
    try {
      const parsed = shape.safeParse(findJson(text));
      if (parsed.success) return parsed.data;
      problem = z.prettifyError(parsed.error);
    } catch (e) {
      problem = (e as Error).message;
    }
    if (attempt === 1) throw new ModelError("invalid", "The model’s answer didn’t have the right shape.");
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
