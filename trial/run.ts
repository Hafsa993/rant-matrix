// npx tsx trial/run.ts <model> [rant ids...]  Results are saved after each rant, so a stopped run can resume.
// Add --show to grade what is saved without running anything.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extract, type Extraction } from "../server/extract.ts";
import { defaultModel } from "../server/ollama.ts";
import { grade } from "./grade.ts";
import { rants } from "./rants.ts";

const show = process.argv.includes("--show");
const [model = defaultModel.model, ...only] = process.argv.slice(2).filter((a) => a !== "--show");
mkdirSync("trial/results", { recursive: true });
const file = `trial/results/${model.replace(/[^\w.-]/g, "_")}.json`;
type Row = { seconds: number; result?: Extraction; error?: string };
const saved: Record<string, Row> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
const wanted = rants.filter((r) => (!only.length || only.includes(r.id)) && (!show || saved[r.id]));

for (const gold of wanted) {
  if (!show && (!saved[gold.id] || only.length)) {
    const start = Date.now();
    const row: Row = { seconds: 0 };
    try { row.result = await extract(gold.rant, { config: { ...defaultModel, model } }); } catch (e) { row.error = (e as Error).message; }
    row.seconds = (Date.now() - start) / 1000;
    saved[gold.id] = row;
    writeFileSync(file, JSON.stringify(saved, null, 1));
  }
}
const sum: Record<string, [number, number]> = {};
for (const gold of wanted) {
  const row = saved[gold.id]!;
  const g = row.result ? grade(gold, row.result) : null;
  console.log(`${gold.id.padEnd(18)} ${row.seconds.toFixed(0).padStart(4)}s  ${row.error ?? g!.notes.join(" | ") ?? ""}`);
  const add = (k: string, hit: number, total: number) => { const t = (sum[k] ??= [0, 0]); t[0] += hit; t[1] += total; };
  add("outcome", g?.kind ? 1 : 0, 1);
  if (g) for (const k of ["options", "factors", "musts", "heavier", "scores", "ways"] as const) add(k, g[k].hit, g[k].total);
}
console.log("");
for (const [k, [a, b]] of Object.entries(sum)) console.log(`${k.padEnd(9)} ${a}/${b}  ${b ? Math.round((100 * a) / b) : 100}%`);
const times = wanted.map((g) => saved[g.id]!.seconds).sort((a, b) => a - b);
console.log(`time      median ${times[Math.floor(times.length / 2)]!.toFixed(0)}s, longest ${times.at(-1)!.toFixed(0)}s`);
