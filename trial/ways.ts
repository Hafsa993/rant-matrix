// npx tsx trial/ways.ts [words in an id]   Checks which options the real AI says could turn out in several ways, using the matrices trial/run.ts saved. Start the app first.
import { readFileSync } from "node:fs";
import { extract, findWays, type Extraction } from "../server/extract.ts";
import { defaultModel } from "../server/ollama.ts";
import { grade } from "./grade.ts";
import { rants } from "./rants.ts";

let saved: Record<string, { result?: Extraction }> = {};
try { saved = JSON.parse(readFileSync(`trial/results/${defaultModel.model.replace(/[^\w.-]/g, "_")}.json`, "utf8")); } catch { /* then each rant is read in full */ }
let [hit, total] = [0, 0];
for (const gold of rants.filter((r) => (r.kind ?? "decision") === "decision" && (!process.argv[2] || r.id.includes(process.argv[2])))) {
  const start = Date.now();
  const got = saved[gold.id]?.result ?? (await extract(gold.rant, { config: defaultModel }));
  if (got.kind !== "decision") { console.log(`${gold.id}: read as ${got.kind}`); total++; continue; }
  const d = got.decision;
  if (saved[gold.id]) {
    const ways = await findWays(d.sentences, d.options, d.factors, { config: defaultModel });
    d.options = d.options.map((o) => ({ ...o, outcomes: ways.get(o) }));
  }
  const g = grade(gold, got);
  const wrong = g.notes.filter((n) => n.includes("several ways"));
  total += Math.max(1, g.ways.total);
  hit += g.ways.total ? g.ways.hit : 1;
  console.log(`${gold.id.padEnd(22)} ${((Date.now() - start) / 1000).toFixed(0).padStart(3)}s  ${wrong.join("; ") || "ok"}`);
  for (const o of d.options) for (const x of o.outcomes ?? []) console.log(`     ${o.name} / ${x.name}: ${d.factors.filter((f) => f.id in x.scores).map((f) => `${f.name} ${x.scores[f.id] ?? "?"}`).join(", ")}  [${x.evidence}]`);
}
console.log(`${hit}/${total} right`);
