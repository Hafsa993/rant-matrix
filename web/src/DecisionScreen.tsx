import { useEffect, useReducer, useRef, useState } from "react";
import { api, DecisionEditor } from "./api.ts";
import { useChat } from "./Chat.tsx";
import { Crisis } from "./Crisis.tsx";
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

  const chat = useChat(id, async () => {
    const e = editor.current;
    await e?.flush();
    if (e?.error) throw new Error(`Your changes aren’t saved yet: ${e.error}`);
  });
  const [dismissed, setDismissed] = useState(0);
  const last = chat.view.messages.at(-1);

  const ed = editor.current;
  if (!ed) return <main className="page py-8">{error ? <p role="alert">{error}</p> : <p className="text-soft">Opening…</p>}</main>;
  if (last?.crisis && last.id !== dismissed)
    return (
      <main className="page max-w-[82rem] pt-4 pb-16 sm:pt-8">
        <div className="max-w-[52rem]"><Crisis /></div>
        <button className="quiet mt-10" onClick={() => setDismissed(last.id)}>Go back to the matrix</button>
      </main>
    );
  const bar = (
    <div className="flex items-center gap-4 text-sm">
      <a className="link" href={`#/rant/${rantId}`}>Open the rant</a>
      <span className="text-soft" role="status">{ed.error ? "" : ed.unsaved ? "Saving…" : "Saved"}</span>
      {ed.error && <span role="alert" className="text-bad">Not saved: {ed.error} <button className="link" onClick={() => void ed.flush()}>Try again</button></span>}
    </div>
  );
  return ed.decision.reviewed ? <Matrix decision={ed.decision} onEdit={ed.edit} chat={chat} bar={bar} /> : <><div className="page">{bar}</div><Review decision={ed.decision} onEdit={ed.edit} /></>;
}
