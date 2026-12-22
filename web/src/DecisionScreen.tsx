import { useEffect, useReducer, useRef, useState } from "react";
import { api, DecisionEditor } from "./api.ts";
import { Matrix } from "./Matrix.tsx";
import { Review } from "./Review.tsx";

export function DecisionScreen({ id }: { id: string }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [error, setError] = useState<string | null>(null);
  const [rantId, setRantId] = useState("");
  const editor = useRef<DecisionEditor | null>(null);

  useEffect(() => {
    let gone = false;
    api.decision(id).then((r) => {
      if (gone) return;
      editor.current = new DecisionEditor(r.decision, redraw);
      setRantId(r.rantId);
    }, (e: Error) => setError(e.message));
    const leave = () => void editor.current?.flush(true);
    addEventListener("pagehide", leave);
    return () => { gone = true; removeEventListener("pagehide", leave); leave(); };
  }, [id]);

  const ed = editor.current;
  if (!ed) return <main className="mx-auto max-w-3xl p-8">{error ? <p role="alert">{error}</p> : <p className="text-soft">Opening…</p>}</main>;
  return (
    <>
      <div className="mx-auto flex max-w-6xl items-center gap-4 px-4 pt-4 text-sm sm:px-8">
        <a className="link" href={`#/rant/${rantId}`}>Open the rant</a>
        <span className="text-soft" role="status">{ed.error ? "" : ed.unsaved ? "Saving…" : "Saved"}</span>
        {ed.error && <span role="alert" className="text-bad">Not saved: {ed.error} <button className="link" onClick={() => void ed.flush()}>Try again</button></span>}
      </div>
      {ed.decision.reviewed ? <Matrix decision={ed.decision} onEdit={ed.edit} /> : <Review decision={ed.decision} onEdit={ed.edit} />}
    </>
  );
}
