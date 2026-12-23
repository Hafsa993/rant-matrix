import { z } from "zod";
import { MAX_MESSAGE_CHARS } from "./chat.ts";
import type { Edit } from "./edits.ts";

export type Source = "typed" | "spoken" | "file" | "inbox";
export type JobState = "queued" | "running" | "done" | "failed" | "cancelled";
export interface JobView { id: string; type: "analyze" | "transcribe" | "chat"; state: JobState; done: number; total: number; label: string; error: string | null }
export interface RantView {
  id: string;
  text: string;
  source: Source;
  createdAt: number;
  outcome: "decision" | "no-decision" | "crisis" | null;
  decisionId: string | null;
  title: string | null;
  /** A recording is still waiting to be turned into text. */
  hasAudio: boolean;
  job: JobView | null;
}

const id = z.string().min(1).max(100);
const name = z.string().max(200);
export const EditSchema: z.ZodType<Edit> = z.discriminatedUnion("type", [
  z.object({ type: z.literal("title"), title: name }),
  z.object({ type: z.literal("reviewed") }),
  z.object({ type: z.literal("gut"), optionId: id.nullable() }),
  z.object({ type: z.literal("weight"), factorId: id, weight: z.number() }),
  z.object({ type: z.literal("dealbreaker"), factorId: id, on: z.boolean() }),
  z.object({ type: z.literal("score"), optionId: id, factorId: id, value: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.null()]) }),
  z.object({ type: z.enum(["rename-option", "rename-factor", "add-option", "add-factor"]), id, name }),
  z.object({ type: z.enum(["remove-option", "remove-factor"]), id }),
  z.object({ type: z.enum(["merge-options", "merge-factors"]), from: id, into: id }),
]);
/** Without text, the last unanswered message is tried again. */
export const ChatBody = z.object({ text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS).optional() });
export const EditsBody = z.object({ edits: z.array(EditSchema).max(500) });
export interface Status {
  model: "ready" | "offline" | "missing-model";
  voice: boolean;
  inbox: { path: string; problems: { name: string; reason: string }[] } | null;
}
export const RantBody = z.object({ text: z.string().max(200_000), source: z.enum(["typed", "spoken"]).default("typed") });
