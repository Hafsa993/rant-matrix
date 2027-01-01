import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { extname, join } from "node:path";

export const AUDIO_TYPES = new Set([".m4a", ".mp3", ".wav", ".ogg", ".oga", ".opus", ".aac", ".flac", ".webm", ".mp4", ".3gp", ".amr", ".caf", ".wma"]);
export const isAudio = (name: string) => AUDIO_TYPES.has(extname(name).toLowerCase());

/** What those types hold, in FFmpeg's names. Playlists and manifests are left out, because they can point to other computers. */
const FORMATS = "mov,mp3,wav,w64,ogg,aac,flac,matroska,amr,amrnb,amrwb,caf,asf";

export interface VoiceConfig {
  /** Program followed by any fixed arguments. */
  ffmpeg: string[];
  whisper: string[];
  model: string;
  tempDir: string;
}

export const voiceReady = (c: VoiceConfig) => [c.ffmpeg.at(-1)!, c.whisper.at(-1)!, c.model].every(existsSync);

export class VoiceError extends Error {}

function run(command: string[], args: string[], signal: AbortSignal, onText?: (s: string) => void): Promise<{ code: number | null; log: string }> {
  return new Promise((done, fail) => {
    const child = spawn(command[0]!, [...command.slice(1), ...args], { stdio: ["ignore", "ignore", "pipe"], windowsHide: true, signal });
    let log = "";
    child.stderr.setEncoding("utf8").on("data", (s: string) => { log = (log + s).slice(-20_000); onText?.(s); });
    child.on("error", (e) => fail(signal.aborted ? signal.reason : new VoiceError(`Voice tools couldn’t start: ${e.message}`)));
    child.on("close", (code) => (signal.aborted ? fail(signal.reason) : done({ code, log })));
  });
}

/** Removes sound labels and the line breaks Whisper puts between segments. */
export function cleanTranscript(segments: string[]): string {
  return segments
    .map((s) => s.replace(/\[[^\]]*\]|\([^)]*\)|♪+|\*[^*]*\*/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    // Whisper can get stuck repeating one line; keep it at most twice in a row.
    .filter((s, i, all) => !(s === all[i - 1] && s === all[i - 2]))
    .join(" ");
}

/** Removes working files that a crash or power cut left behind. */
export function clearLeftovers(tempDir: string) {
  if (!existsSync(tempDir)) return;
  for (const f of readdirSync(tempDir)) {
    if (!/^(voice-[A-Za-z0-9]{6}|backup-[0-9a-f-]{36}\.db(-journal)?)$/.test(f)) continue;
    // A voice tool that outlived the app may still hold one. The next start tries again.
    try { rmSync(join(tempDir, f), { recursive: true, force: true, maxRetries: 5 }); } catch (e) { console.error(e); }
  }
}

export async function transcribe(file: string, c: VoiceConfig, signal: AbortSignal, onProgress: (percent: number) => void = () => {}): Promise<string> {
  if (!voiceReady(c)) throw new VoiceError("The voice tools aren’t set up yet.");
  const dir = mkdtempSync(join(c.tempDir, "voice-"));
  try {
    const wav = join(dir, "audio.wav");
    const converted = await run(c.ffmpeg, [
      "-nostdin", "-hide_banner", "-protocol_whitelist", "file", "-format_whitelist", FORMATS, "-i", file, "-map", "0:a:0", "-af", "volumedetect",
      "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-y", wav,
    ], signal);
    if (converted.code !== 0 || !existsSync(wav)) throw new VoiceError("This recording couldn’t be read. It may be damaged or not audio.");
    // Whisper invents words for silence, so silence never reaches it.
    const peak = /max_volume: (-?[\d.]+|-inf) dB/.exec(converted.log)?.[1];
    if (!peak || peak === "-inf" || Number(peak) < -50) throw new VoiceError("I couldn’t hear anything in this recording.");

    const out = join(dir, "out");
    const heard = await run(c.whisper, ["-m", c.model, "-f", wav, "-l", "auto", "-t", "8", "-sns", "-oj", "-of", out, "-pp"], signal, (s) => {
      const p = [...s.matchAll(/progress\s*=\s*(\d+)%/g)].at(-1);
      if (p) onProgress(Number(p[1]));
    });
    if (heard.code !== 0 || !existsSync(`${out}.json`)) throw new VoiceError("Transcribing stopped unexpectedly. Try again.");
    const { transcription } = JSON.parse(readFileSync(`${out}.json`, "utf8")) as { transcription: { text: string }[] };
    const text = cleanTranscript(transcription.map((t) => t.text));
    if (!text) throw new VoiceError("I couldn’t make out any words in this recording.");
    return text;
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
