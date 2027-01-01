import { isSafety, isWays, type Call } from "./fakeOllama.ts";

const isChat = (call: Call) => !!call.messages[0]?.content.includes("think through a decision");
/** A chat reply that depends on the last message. */
const advice = (call: Call) => {
  const said = call.messages.at(-1)!.content;
  if (said.includes("might bite")) return { leaning: { option: "", reasons_for: [], reasons_against: [] }, reply: "That could go either way. How likely do you think it is?", ways: [{ option: "O2", outcomes: [{ name: "It bites", scores: [{ factor: "F2", value: "very bad" }] }, { name: "It behaves", scores: [] }] }], changes: [] };
  if (said.includes("allergic")) return { leaning: { option: "", reasons_for: [], reasons_against: [] }, reply: "That changes things. Northwind offer would be hard to live with.", news: [{ factor: "Allergies", belongs: "new", weight: "9", why: "It rules your days, and only one option sets it off." }], changes: [{ kind: "score", option: "O1", factor: "Allergies", value: "very bad" }, { kind: "score", option: "O1", factor: "F4", value: "okay" }] };
  return { leaning: { option: "", reasons_for: [], reasons_against: [] }, reply: "I’d get the dog. Company matters most to you, but it costs more.", changes: [] };
};

/** Model replies for a simple two-option rant. */
export const answers = (call: Call): object => {
  const ask = call.messages[1]!.content;
  if (isChat(call)) return advice(call);
  if (isSafety(call)) return { at_risk: ask.includes("quietly at risk") };
  if (isWays(call)) return ask.includes("might bite") ? { options: [{ id: "O2", outcomes: [{ name: "It bites", sentences: [1], ratings: [{ id: "F2", rating: "very bad", sentences: [1] }] }, { name: "It behaves", sentences: [1], ratings: [{ id: "F2", rating: "very good", sentences: [2] }] }] }] } : { options: [] };
  if (ask.includes("Find the decision")) {
    if (ask.includes("just venting")) return { kind: "no_decision", title: "", options: [], factors: [] };
    return {
      kind: "decision", title: "Cat or dog?",
      options: [{ name: "Cat", sentences: [0] }, { name: "Dog", sentences: [0] }],
      factors: [{ name: "Cost", must_have: false, sentences: [1] }, { name: "Company", must_have: false, sentences: [2] }],
    };
  }
  if (ask.includes("How much does each")) return { factors: [{ id: "F1", importance: "medium", reason: "" }, { id: "F2", importance: "high", reason: "" }] };
  return ask.includes('only this option: "Cat"')
    ? { ratings: [{ id: "F1", rating: "good", sentences: [1] }, { id: "F2", rating: "okay", sentences: [2] }] }
    : { ratings: [{ id: "F1", rating: "bad", sentences: [1] }, { id: "F2", rating: "very good", sentences: [2] }] };
};
export const PET_RANT = "Cat or dog, help. Cats are cheap and dogs cost a lot. A dog is proper company, a cat is ok.";
