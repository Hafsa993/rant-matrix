import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

type Reply = string | object | ((res: ServerResponse) => void);
export interface Call { model: string; format: unknown; messages: { role: string; content: string }[]; options: Record<string, number>; think?: string | boolean; keep_alive?: string }

/** A stand-in for Ollama that answers with scripted replies, in order, split into small pieces. While `asleep`, it never finishes loading. */
export async function fakeOllama(replies: Reply[] | ((call: Call, n: number) => Reply), asleep = () => false) {
  const calls: Call[] = [];
  /** Requests that only load the model. */
  const loads: Call[] = [];
  const server = createServer((req, res) => {
    if (req.url === "/api/tags") return void res.end(JSON.stringify({ models: [{ name: "gpt-oss:20b" }] }));
    if (req.url === "/api/version") return void res.end("{}");
    let body = "";
    req.on("data", (b) => (body += b));
    req.on("end", () => {
      const call = JSON.parse(body) as Call;
      if (!call.messages.length) { loads.push(call); return asleep() ? undefined : void res.end('{"message":{"content":""},"done":true,"done_reason":"load"}\n'); }
      // Scripted lists only cover the matrix; the safety question gets a calm answer, and nothing could go two ways.
      if (Array.isArray(replies) && isSafety(call)) return void res.end(JSON.stringify({ message: { content: '{"at_risk":false}' }, done: true }) + "\n");
      if (Array.isArray(replies) && isWays(call)) return void res.end(JSON.stringify({ message: { content: '{"options":[]}' }, done: true }) + "\n");
      calls.push(call);
      const reply = typeof replies === "function" ? replies(call, calls.length - 1) : replies[calls.length - 1];
      if (typeof reply === "function") return reply(res);
      if (reply === undefined) { res.statusCode = 500; return res.end(); }
      const text = typeof reply === "string" ? reply : JSON.stringify(reply);
      const lines = (text.match(/[\s\S]{1,7}/gu) ?? []).map((content) => JSON.stringify({ message: { content }, done: false }));
      const bytes = Buffer.from([...lines, JSON.stringify({ message: { content: "" }, done: true })].join("\n"));
      // Cut mid-line and mid-character on purpose.
      for (let i = 0; i < bytes.length; i += 61) res.write(bytes.subarray(i, i + 61));
      res.end();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, calls, loads, config: { url, model: "gpt-oss:20b", idleMs: 2_000 }, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

export const isSafety = (call: Call) => !!call.messages[1]?.content.includes("Safety check.");

export const isWays = (call: Call) => !!call.messages[1]?.content.includes("could turn out in different ways");
