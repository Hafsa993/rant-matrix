import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VoiceConfig } from "../server/transcribe.ts";

/**
 * Stand-ins for FFmpeg and Whisper. A "recording" is a text file: its words are
 * what gets heard, and special words cause specific failures.
 */
export function fakeVoice(): { voice: VoiceConfig; dir: string; clean: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "voice-"));
  mkdirSync(join(dir, "temp"));
  writeFileSync(join(dir, "ffmpeg.mjs"), `
    import { readFileSync, writeFileSync } from "node:fs";
    const a = process.argv; const text = readFileSync(a[a.indexOf("-i") + 1], "utf8");
    if (text.includes("DAMAGED")) process.exit(1);
    console.error("[volumedetect] max_volume: " + (text.includes("SILENT") ? "-91.0" : text.includes("NOSIGNAL") ? "-inf" : "-4.2") + " dB");
    writeFileSync(a.at(-1), text);`);
  writeFileSync(join(dir, "whisper.mjs"), `
    import { readFileSync, writeFileSync } from "node:fs";
    const a = process.argv; const text = readFileSync(a[a.indexOf("-f") + 1], "utf8");
    if (text.includes("CRASH")) process.exit(3);
    if (text.includes("HANG")) setInterval(() => {}, 1000);
    else {
      console.error("progress =  40%"); console.error("progress = 100%");
      writeFileSync(a[a.indexOf("-of") + 1] + ".json", JSON.stringify({ transcription: text.split("|").map((t) => ({ text: " " + t })) }));
      if (text.includes("HALFWAY")) process.exit(3);
    }`);
  writeFileSync(join(dir, "model.bin"), "");
  return {
    dir,
    voice: { ffmpeg: [process.execPath, join(dir, "ffmpeg.mjs")], whisper: [process.execPath, join(dir, "whisper.mjs")], model: join(dir, "model.bin"), tempDir: join(dir, "temp") },
    clean: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  };
}
