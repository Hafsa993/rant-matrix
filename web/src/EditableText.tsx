import { useEffect, useState } from "react";

/** Text you can edit in place. Saves on Enter or when you leave; Escape or empty text restores it. */
export function EditableText(p: { value: string; label: string; onSave: (v: string) => void; className?: string }) {
  const [text, setText] = useState(p.value);
  useEffect(() => setText(p.value), [p.value]);
  const save = () => {
    const next = text.trim();
    if (next && next !== p.value) p.onSave(next);
    else setText(p.value);
  };
  return (
    <input
      className={`bare ${p.className ?? ""}`}
      aria-label={p.label}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setText(p.value);
      }}
    />
  );
}
