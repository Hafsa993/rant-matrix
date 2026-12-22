import { useCallback, useEffect, useRef, useState } from "react";

export type RecorderState = "idle" | "recording" | "paused";

/** Records from the microphone. If the mic is unplugged, whatever was captured is still handed over. */
export function useRecorder(onDone: (recording: Blob) => void) {
  const [state, setState] = useState<RecorderState>("idle");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const discard = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    if (state !== "recording") return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [state]);
  useEffect(() => {
    if (state === "idle") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [state]);
  useEffect(() => () => { discard.current = true; if (recorder.current?.state !== "inactive") recorder.current?.stop(); }, []);

  const start = useCallback(async () => {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) return setError("This browser can’t record. You can type, or add an audio file.");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      return setError((e as DOMException).name === "NotFoundError" ? "No microphone found. You can type, or add an audio file." : "The microphone is blocked. Allow it in your browser’s address bar, or type instead.");
    }
    if (discard.current) return stream.getTracks().forEach((t) => t.stop());
    const chunks: Blob[] = [];
    const r = new MediaRecorder(stream);
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (discard.current) return;
      setState("idle");
      if (chunks.length) done.current(new Blob(chunks, { type: r.mimeType }));
    };
    recorder.current = r;
    r.start(1000);
    setSeconds(0);
    setState("recording");
  }, []);
  return {
    state, seconds, error, start,
    pause: () => { recorder.current?.pause(); setState("paused"); },
    resume: () => { recorder.current?.resume(); setState("recording"); },
    stop: () => recorder.current?.stop(),
  };
}
