import { MAX_OUTCOMES } from "./outcomes.ts";
import { z } from "zod";
import { MAX_MESSAGE_CHARS } from "./chat.ts";
import { MAX_NAME_CHARS, type Edit } from "./edits.ts";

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
const name = z.string().max(MAX_NAME_CHARS);
const score = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.null()]);
const edits = z.discriminatedUnion("type", [
  z.object({ type: z.literal("title"), title: name }),
  z.object({ type: z.literal("reviewed") }),
  z.object({ type: z.literal("gut"), optionId: id.nullable() }),
  z.object({ type: z.literal("weight"), factorId: id, weight: z.number() }),
  z.object({ type: z.literal("dealbreaker"), factorId: id, on: z.boolean() }),
  z.object({ type: z.literal("score"), optionId: id, factorId: id, value: score }),
  z.object({ type: z.literal("split-option"), id, outcomes: z.array(z.object({ id, name })).max(MAX_OUTCOMES) }),
  z.object({ type: z.enum(["add-outcome", "rename-outcome"]), optionId: id, id, name }),
  z.object({ type: z.literal("remove-outcome"), optionId: id, id }),
  z.object({ type: z.literal("chance"), optionId: id, outcomeId: id, chance: z.number().nullable() }),
  z.object({ type: z.literal("outcome-score"), optionId: id, outcomeId: id, factorId: id, value: score }),
  z.object({ type: z.enum(["rename-option", "rename-factor", "add-option", "add-factor"]), id, name }),
  z.object({ type: z.enum(["remove-option", "remove-factor"]), id }),
  z.object({ type: z.enum(["merge-options", "merge-factors"]), from: id, into: id }),
  z.object({ type: z.literal("keep-apart"), a: id, b: id }),
]);
export const EditSchema: z.ZodType<Edit> = edits;
/** Fails to compile when a kind of edit is missing above, because the server would refuse to save it. */
export const everyEdit: [Exclude<Edit["type"], z.infer<typeof edits>["type"]>] extends [never] ? true : never = true;
/** Without text, the last unanswered message is tried again. */
export const ChatBody = z.object({ text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS).optional() });
export const EditsBody = z.object({ edits: z.array(EditSchema).max(500) });
export interface Status {
  model: "ready" | "offline" | "missing-model";
  voice: boolean;
  inbox: { path: string; problems: { name: string; reason: string }[] } | null;
}
/** The decision being opened, so the AI gets room for its conversation. */
export const WakeBody = z.object({ decision: id.optional() });
export const RantBody = z.object({ text: z.string().max(200_000), source: z.enum(["typed", "spoken"]).default("typed") });
/** `was` is the saved text the change started from, so words added since aren't overwritten. */
export const RantTextBody = RantBody.pick({ text: true }).extend({ was: z.string().optional() });
