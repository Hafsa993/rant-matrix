import { useEffect, useRef, useState } from "react";
import { useRecorder } from "./useRecorder.ts";

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** Audio that isn't saved yet: being recorded, being sent, or kept because sending it failed. */
export type Held = "recording" | "sending" | "kept" | null;
/** Asked before anything that throws away a recording. */
export const mayDrop = () => confirm("Your recording hasn’t been added yet. Carry on without it?");

/** Record or add an audio file. A recording that fails to upload is kept so nothing you said is lost. */
export function VoiceInput({ onAudio, onHold, disabled }: { onHold: (held: Held) => void; onAudio: (audio: Blob, name: string, spoken: boolean) => Promise<void>; disabled: boolean }) {
  const [kept, setKept] = useState<{ audio: Blob; name: string; spoken: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const send = async (audio: Blob, name: string, spoken: boolean) => {
    setSending(true);
    setError(null);
    try { await onAudio(audio, name, spoken); setKept(null); } catch (e) { setError((e as Error).message); if (spoken) setKept({ audio, name, spoken }); } finally { setSending(false); }
  };
  const mic = useRecorder((b) => void send(b, b.type.includes("mp4") ? "mic.m4a" : b.type.includes("ogg") ? "mic.ogg" : "mic.webm", true));
  const held: Held = mic.state !== "idle" ? "recording" : sending ? "sending" : kept ? "kept" : null;
  useEffect(() => { onHold(held); return () => onHold(null); }, [held, onHold]);

  if (mic.state !== "idle")
    return (
      <div className="flex flex-wrap items-center gap-4 bg-mark px-4 py-3 text-on-mark" role="group" aria-label="Recording">
        <span className={`size-3 rounded-full ${mic.state === "recording" ? "animate-pulse bg-[#b3261e] motion-reduce:animate-none" : "bg-on-mark/50"}`} aria-hidden />
        <span className="font-display text-xl font-semibold" role="status">{mic.state === "recording" ? "Listening" : "Paused"}</span>
        <span className="font-display text-xl tabular-nums">{clock(mic.seconds)}</span>
        {mic.state === "recording" ? <button className="btn border-on-mark! text-on-mark hover:bg-on-mark/10!" onClick={mic.pause}>Pause</button> : <button className="btn border-on-mark! text-on-mark hover:bg-on-mark/10!" onClick={mic.resume}>Carry on</button>}
        <button className="btn-main border-on-mark! bg-on-mark! text-white!" onClick={mic.stop}>Done talking</button>
      </div>
    );
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn" disabled={disabled || sending} onClick={() => { if (!kept || mayDrop()) void mic.start(); }}><span className="size-2.5 rounded-full bg-bad" aria-hidden />Talk instead</button>
        <button className="btn" disabled={disabled || sending} onClick={() => picker.current?.click()}>Add a voice memo</button>
        {!disabled && !sending && <span className="text-sm text-soft [@media(hover:none)]:hidden">or drop the file anywhere on this page</span>}
        <input ref={picker} type="file" hidden aria-label="Voice memo file" accept="audio/*,.m4a,.mp3,.wav,.ogg,.opus,.aac,.flac,.webm,.mp4,.3gp,.amr,.caf"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f && (!kept || mayDrop())) void send(f, f.name, false); }} />
        {sending && <span className="text-sm text-soft" role="status">Adding your recording…</span>}
      </div>
      {(error ?? mic.error) && <p className="text-sm text-bad" role="alert">{error ?? mic.error}</p>}
      {kept && !sending && <p className="text-sm">Your recording is still here. <button className="link" onClick={() => void send(kept.audio, kept.name, kept.spoken)}>Try again</button> <a className="link" download={kept.name} href={URL.createObjectURL(kept.audio)}>Save a copy</a></p>}
    </div>
  );
}
