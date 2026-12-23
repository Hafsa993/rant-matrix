import { useState } from "react";

/** A page you can drop recordings on. Says so clearly while a file is held over it. */
export function DropArea({ onFiles, className, children }: { onFiles: (files: File[]) => void; className: string; children: React.ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <main
      className={className}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(e) => {
        setOver(false);
        const files = [...e.dataTransfer.files];
        if (files.length) { e.preventDefault(); onFiles(files); }
      }}
    >
      {children}
      {over && (
        <div className="pointer-events-none fixed inset-4 z-10 grid place-items-center bg-mark text-on-mark" role="status">
          <p className="title px-6 text-center">Drop your voice memo</p>
        </div>
      )}
    </main>
  );
}
