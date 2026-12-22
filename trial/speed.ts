// npx tsx trial/speed.ts <model> <url>...   Tokens per second for reading and writing, one server at a time.
const [model, ...urls] = process.argv.slice(2);
const prompt = "Count the options in this rant and explain briefly. " + "I might take the job but the commute is long and the pay is better than now. ".repeat(60);
for (const url of urls) {
  const ask = async (num_predict: number, tag: string) => (await fetch(`${url}/api/chat`, { method: "POST", body: JSON.stringify({ model, stream: false, think: model!.startsWith("gpt-oss") ? "low" : false, messages: [{ role: "user", content: tag + prompt }], options: { num_ctx: 8192, num_predict, temperature: 0 } }) })).json() as Promise<Record<string, number>>;
  const warm = Date.now();
  await ask(1, "warm ");
  const load = (Date.now() - warm) / 1000;
  const r = await ask(100, "real ");
  const rate = (n: string, d: string) => (r[n]! / (r[d]! / 1e9)).toFixed(1);
  console.log(`${url}  first use ${load.toFixed(0)}s  reads ${rate("prompt_eval_count", "prompt_eval_duration")}/s  writes ${rate("eval_count", "eval_duration")}/s`);
  await fetch(`${url}/api/generate`, { method: "POST", body: JSON.stringify({ model, keep_alive: 0 }) });
}
export {};
