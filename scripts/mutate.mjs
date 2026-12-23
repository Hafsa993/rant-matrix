// Plants one bug at a time in a throwaway copy and checks that the tests notice.
// Usage: node scripts/mutate.mjs <set>
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { sets } from "./mutations.mjs";
const set = sets[process.argv[2]];
// Optional second argument: only planted bugs whose text contains it.
if (process.argv[3]) set.mutations = set.mutations.filter((m) => m[1].includes(process.argv[3]));
const root = `.mutants/${process.argv[2]}`;
rmSync(root, { recursive: true, force: true });
const run = async (m, i, tests = set.tests[m[0]]) => {
  const dir = `${root}/${i}`;
  mkdirSync(dir, { recursive: true });
  for (const d of ["shared", "server", "web", "tests", "trial"]) cpSync(d, `${dir}/${d}`, { recursive: true, filter: (s) => !s.includes("results") });
  cpSync("vitest.config.ts", `${dir}/vitest.config.ts`);
  const src = readFileSync(`${dir}/${m[0]}`, "utf8");
  if (m[1] && src.split(m[1]).length !== 2) return { m, result: "BAD PATTERN" };
  writeFileSync(`${dir}/${m[0]}`, src.replace(m[1], () => m[2]));
  const code = await new Promise((done) => spawn(`npx vitest run --root ${dir} --bail 1 --no-file-parallelism ${tests}`, { shell: true, stdio: "ignore" }).on("close", done));
  return { m, result: code ? "caught" : "SURVIVED" };
};
// If the tests already fail, every planted bug would look caught.
if ((await run([set.mutations[0]?.[0] ?? "shared/types.ts", "", ""], "clean", [...new Set(Object.values(set.tests))].join(" "))).result !== "SURVIVED") { console.log("The tests fail without any planted bug. Fix that first."); process.exit(1); }
const queue = set.mutations.map((m, i) => [m, i]);
const out = [];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) out.push(await run(...queue.shift())); }));
rmSync(root, { recursive: true, force: true });
for (const { m, result } of out) if (result !== "caught") console.log(`${result}: ${m[0]}: ${m[1]} -> ${m[2]}`);
console.log(`${out.filter((o) => o.result === "caught").length}/${out.length} planted bugs caught`);
process.exit(out.length && out.every((o) => o.result === "caught") ? 0 : 1);
