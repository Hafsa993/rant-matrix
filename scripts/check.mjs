// Runs independent checks at the same time: node scripts/check.mjs [names...]
import { spawn } from "node:child_process";
const all = {
  types: "npx tsc --noEmit",
  unit: "npx vitest run --coverage",
  build: "npx vite build",
  e2e: "npx playwright test",
};
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(all);
const results = await Promise.all(names.map((name) => new Promise((done) => {
  const start = Date.now();
  const p = spawn(all[name], { shell: true, env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" } });
  let out = "";
  p.stdout.on("data", (b) => (out += b));
  p.stderr.on("data", (b) => (out += b));
  p.on("close", (code) => done({ name, code, out, s: ((Date.now() - start) / 1000).toFixed(1) }));
})));
for (const r of results) if (r.code || r.name === "unit") console.log(`\n--- ${r.name} ---\n${r.out.trim()}`);
console.log("");
for (const r of results) console.log(`${r.code ? "FAIL" : "ok  "} ${r.name} (${r.s}s)`);
process.exit(results.some((r) => r.code) ? 1 : 0);
