import { useEffect, useState } from "react";
import { DecisionScreen } from "./DecisionScreen.tsx";
import { Home } from "./Home.tsx";
import { RantScreen } from "./RantScreen.tsx";

export const go = (path: string) => { location.hash = path; };

export function App() {
  const [path, setPath] = useState(location.hash.slice(1) || "/");
  useEffect(() => {
    const on = () => { setPath(location.hash.slice(1) || "/"); window.scrollTo(0, 0); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  const [, section, id] = path.split("/");
  return (
    <>
      <header className="border-b border-line">
        <nav className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3 sm:px-8">
          <a href="#/" className="font-bold">Rant Matrix</a>
          <a href="#/new" className="btn">New rant</a>
        </nav>
      </header>
      {section === "new" ? <RantScreen key="new" />
        : section === "rant" && id ? <RantScreen key={id} id={id} />
        : section === "decision" && id ? <DecisionScreen key={id} id={id} />
        : <Home />}
    </>
  );
}
