import { useReducer } from "react";
import { applyEdit } from "../../shared/edits.ts";
import { sampleDecision } from "../../shared/sample.ts";
import { Matrix } from "./Matrix.tsx";

export function App() {
  const [decision, edit] = useReducer(applyEdit, sampleDecision);
  return <Matrix decision={decision} onEdit={edit} />;
}
