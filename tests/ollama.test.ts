import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { askJson, findJson, load, type ModelConfig } from "../server/ollama.ts";
import { fakeOllama } from "./fakeOllama.ts";

const Shape = z.object({ a: z.number() });
const ask = (c: ModelConfig, signal?: AbortSignal) => askJson(c, [{ role: "user", content: "hi" }], Shape, signal);
let fake: Awaited<ReturnType<typeof fakeOllama>>;
afterEach(() => fake?.close());

describe("finding JSON", () => {
  it.each([
    ['{"a":1}', { a: 1 }],
    ['Sure!\n```json\n{"a":{"b":"}"}}\n```', { a: { b: "}" } }],
    ['{oops} then {"a":"\\"}{"}', { a: '"}{' }],
  ])("%s", (text, want) => expect(findJson(text)).toEqual(want));
  it.each(["", "no json", '{"a":1', "{bad}"])("rejects %j", (t) => expect(() => findJson(t)).toThrow("JSON"));
});

describe("talking to Ollama", () => {
  it("reassembles a streamed answer, including split characters", async () => {
    fake = await fakeOllama(['{"a": 1, "note": "“café” 👩‍👩‍👧 日本"}']);
    const r = await askJson(fake.config, [{ role: "user", content: "x" }], z.object({ a: z.number(), note: z.string() }));
    expect(r).toEqual({ a: 1, note: "“café” 👩‍👩‍👧 日本" });
    expect(fake.calls[0]).toMatchObject({ model: "gpt-oss:20b", think: "low", format: { type: "object" } });
  });
  it("joins a character that arrives in two separate packets", async () => {
    fake = await fakeOllama([(r) => {
      const bytes = Buffer.from(JSON.stringify({ message: { content: '{"a":1,"n":"é"}' }, done: true }));
      const cut = bytes.indexOf(0xc3) + 1;
      r.write(bytes.subarray(0, cut));
      setTimeout(() => r.end(bytes.subarray(cut)), 60);
    }]);
    expect(await askJson(fake.config, [{ role: "user", content: "x" }], z.object({ a: z.number(), n: z.string() }))).toEqual({ a: 1, n: "é" });
  });
  it("passes on the reason when the model stops mid-answer", async () => {
    fake = await fakeOllama([(r) => r.end('{"message":{"content":"{"}}\n{"error":"out of memory"}')]);
    await expect(ask(fake.config)).rejects.toThrow("out of memory");
  });
  it("retries once with the problem explained", async () => {
    fake = await fakeOllama([{ a: "x" }, { a: 2 }]);
    expect(await ask(fake.config)).toEqual({ a: 2 });
    expect(fake.calls[1]!.messages).toHaveLength(3);
    expect(fake.calls[1]!.messages[2]!.content).toContain("expected number");
  });
  it("gives up after two bad answers", async () => {
    fake = await fakeOllama(["nope", "still no", { a: 1 }]);
    await expect(ask(fake.config)).rejects.toMatchObject({ code: "invalid" });
    expect(fake.calls).toHaveLength(2);
  });
  it("makes room for long input but stays within the limit", async () => {
    fake = await fakeOllama(() => ({ a: 1 }));
    for (const n of [10, 30_000, 500_000]) await askJson(fake.config, [{ role: "user", content: "x".repeat(n) }], Shape);
    const ctx = fake.calls.map((c) => c.options.num_ctx!);
    expect(ctx[0]).toBe(12_288);
    expect(ctx[1]!).toBeGreaterThan(15_000);
    expect(ctx[2]).toBe(32_768);
  });
  it("never changes size for a shorter question, because that loads the model again", async () => {
    fake = await fakeOllama(() => ({ a: 1 }));
    const size = async (n: number) => { await askJson(fake.config, [{ role: "user", content: "x".repeat(n) }], Shape); return fake.calls.at(-1)!.options.num_ctx; };
    const sizes = [await size(10), await size(20_000), await size(30_000), await size(10)];
    expect(sizes).toEqual([12_288, 12_288, 20_480, 20_480]);
    await load(fake.config);
    expect(fake.loads[0]!.options.num_ctx).toBe(20_480);
  });
  it("can load the model without asking anything, and keeps it for a while", async () => {
    fake = await fakeOllama([{ a: 1 }]);
    await load(fake.config);
    await ask(fake.config);
    expect(fake.loads).toMatchObject([{ model: "gpt-oss:20b", messages: [], keep_alive: "30m", options: { num_ctx: 12_288 } }]);
    expect(fake.calls[0]).toMatchObject({ keep_alive: "30m", options: fake.loads[0]!.options });
    await fake.close();
    await expect(load(fake.config)).rejects.toMatchObject({ code: "offline" });
  });
  it.each([["gpt-oss:20b", "low"], ["qwen3:8b", false], ["gemma3:12b", undefined]])("sets thinking for %s to %s", async (model, think) => {
    fake = await fakeOllama([{ a: 1 }]);
    await ask({ ...fake.config, model });
    expect(fake.calls[0]!.think).toBe(think);
  });
  it.each<[string, Parameters<typeof fakeOllama>[0], string]>([
    ["a missing model", [(r) => { r.statusCode = 404; r.end("{}"); }], "missing-model"],
    ["a server error", [(r) => { r.statusCode = 500; r.end(); }], "failed"],
    ["an error mid-answer", [(r) => r.end('{"message":{"content":"{"}}\n{"error":"out of memory"}')], "failed"],
    ["a cut-off answer", [(r) => r.end('{"message":{"content":"{\\"a\\":1}"},"done":false}\n')], "failed"],
    ["garbage", [(r) => r.end("<html>")], "failed"],
    ["silence", [() => {}], "timeout"],
    ["a stall mid-answer", [(r) => { r.write('{"message":{"content":"{"}}\n'); }], "timeout"],
  ])("reports %s", async (_n, replies, code) => {
    fake = await fakeOllama(replies);
    await expect(ask({ ...fake.config, idleMs: 200 })).rejects.toMatchObject({ code });
    expect(fake.calls).toHaveLength(1);
  });
  it("reports Ollama being closed", async () => {
    fake = await fakeOllama([]);
    await fake.close();
    await expect(ask(fake.config)).rejects.toMatchObject({ code: "offline" });
  });
  it("does not time out while a slow answer keeps arriving", async () => {
    fake = await fakeOllama([(r) => {
      const parts = ['{"a"', ":", " ", " ", "7", "}"];
      const next = () => parts.length ? (r.write(JSON.stringify({ message: { content: parts.shift() } }) + "\n"), setTimeout(next, 80)) : r.end('{"done":true}');
      next();
    }]);
    expect(await ask({ ...fake.config, idleMs: 250 })).toEqual({ a: 7 });
  });
  it("stops when cancelled", async () => {
    fake = await fakeOllama([() => {}]);
    const c = new AbortController();
    setTimeout(() => c.abort(new Error("cancelled")), 50);
    await expect(ask(fake.config, c.signal)).rejects.toThrow("cancelled");
  });
});
