// npx tsx trial/voice.ts   Reads test rants aloud with the Windows voice, adds phone-like noise, and compares both speech models.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { transcribe } from "../server/transcribe.ts";
import { rants } from "./rants.ts";

const dir = "trial/audio";
mkdirSync(dir, { recursive: true });
const picked = ["must-have", "misheard", "tangents"].map((id) => rants.find((r) => r.id === id)!);
for (const r of picked) writeFileSync(join(dir, `${r.id}.txt`), r.rant);
console.log(spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "trial/speak.ps1"], { encoding: "utf8" }).stdout.trim());
const words = (s: string) => s.toLowerCase().replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ");
/** Share of words wrong: substitutions, insertions and deletions. */
const wer = (a: string[], b: string[]) => {
  let row = b.map((_, j) => j + 1); row.unshift(0);
  a.forEach((x, i) => { const next = [i + 1]; b.forEach((y, j) => next.push(Math.min(row[j]! + Number(x !== y), row[j + 1]! + 1, next[j]! + 1))); row = next; });
  return row.at(-1)! / a.length;
};
for (const model of ["ggml-small-q5_1.bin", "ggml-large-v3-turbo-q5_0.bin"])
  for (const r of picked) {
    const m4a = join(dir, `${r.id}.m4a`);
    const made = spawnSync("tools/ffmpeg.exe", ["-v", "error", "-y", "-i", join(dir, `${r.id}.wav`), "-f", "lavfi", "-i", "anoisesrc=a=0.01:c=pink", "-filter_complex", "amix=duration=first:normalize=0", "-ar", "44100", "-c:a", "aac", "-b:a", "64k", m4a], { encoding: "utf8" });
    if (made.status) throw new Error(made.stderr);
    const seconds = Number(/time=(\d+):(\d+):(\d+)/.exec(spawnSync("tools/ffmpeg.exe", ["-i", m4a, "-f", "null", "-"], { encoding: "utf8" }).stderr)!.slice(1).reduce((n, x) => String(Number(n) * 60 + Number(x)), "0"));
    const t = Date.now();
    const text = await transcribe(m4a, { ffmpeg: [resolve("tools/ffmpeg.exe")], whisper: [resolve("tools/whisper/whisper-cli.exe")], model: resolve("models", model), tempDir: dir }, new AbortController().signal);
    console.log(`${model.slice(5, 20).padEnd(16)} ${r.id.padEnd(10)} ${seconds}s of speech in ${((Date.now() - t) / 1000).toFixed(0)}s, ${(100 * wer(words(r.rant), words(text))).toFixed(1)}% of words wrong\n   ${text.slice(0, 260)}`);
  }
