import { useEffect, useState } from "react";
import { DecisionScreen } from "./DecisionScreen.tsx";
import { Home } from "./Home.tsx";
import { RantScreen } from "./RantScreen.tsx";

export const go = (path: string) => { location.hash = path; };

export function App() {
  const [path, setPath] = useState(location.hash.slice(1) || "/");
  useEffect(() => {
    const on = () => { setPath(location.hash.slice(1) || "/"); window.scrollTo(0, 0); };
    // A file dropped in the wrong place must not make the browser leave the app to open it.
    const stay = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); };
    addEventListener("hashchange", on);
    addEventListener("dragover", stay);
    addEventListener("drop", stay);
    return () => { removeEventListener("hashchange", on); removeEventListener("dragover", stay); removeEventListener("drop", stay); };
  }, []);
  const [, section, id] = path.split("/");
  return (
    <>
      <header className="sticky top-0 z-20 bg-bg">
        <nav className={`${section === "decision" ? "px-4 sm:px-8" : "page"} flex h-16 items-center justify-between`}>
          <a href="#/" className="font-display text-2xl font-bold tracking-[-.01em]">Rant Matrix</a>
          {section !== "new" && <a href="#/new" className="btn">New rant</a>}
        </nav>
      </header>
      {section === "new" ? <RantScreen key="new" />
        : section === "rant" && id ? <RantScreen key={id} id={id} />
        : section === "decision" && id ? <DecisionScreen key={id} id={id} />
        : <Home />}
    </>
  );
}
