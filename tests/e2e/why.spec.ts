import type { Decision, ScoreValue } from "../../shared/types.ts";
import { make } from "../helpers.ts";
import { expect, test, type Rig } from "./fixture.ts";

const NOTE = "Drive forty minutes, up at 4am, not morning person. So bad.";
/** Bakery or library, where "Rent" is "Pay" said again. */
function bakery(rig: Rig): string {
  const d = make([7, 6, 8], [[5, 5, 1], [2, 2, 5]]);
  const cite = [[0], [0], [2], [1], [1], []];
  const notes = ["The bakery pays a lot more.", "", NOTE, "", "", "Not mentioned."];
  const made: Decision = {
    ...d, id: crypto.randomUUID(), title: "Leave the library?", sentences: ["The bakery pays a lot more and my rent went up.", "The library pays badly.", "I’d have to get up at four and drive forty minutes."],
    options: d.options.map((o, i) => ({ ...o, name: ["Bakery", "Library"][i]! })),
    factors: d.factors.map((f, i) => ({ ...f, name: ["Pay", "Rent", "Commute"][i]!, reason: i === 0 ? "You say money really matters now." : "" })),
    scores: d.scores.map((s, i) => ({ ...s, evidence: cite[i]!, ...(i === 5 && { value: null as ScoreValue | null, unbacked: true as const }), ...(notes[i] && { notes: notes[i] }) })),
  };
  return rig.store.saveResult(rig.store.addRant(made.sentences.join(" "), "typed"), made);
}

test("something counted twice can be joined, or kept apart for good", async ({ page, rig }) => {
  const id = bakery(rig);
  rig.store.edit(id, [{ type: "score", optionId: "o1", factorId: "f2", value: 5 }]);
  await page.goto(`${rig.url}/#/decision/${id}`);
  const ask = page.getByRole("region", { name: "Counted twice?" });
  await expect(ask).toContainText("“Pay” and “Rent” rest on the same words.");
  await ask.getByRole("button", { name: "They’re different" }).click();
  await expect(ask).toBeHidden();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Weight of Rent")).toBeVisible();
  await expect(ask).toBeHidden();

  const other = bakery(rig);
  rig.store.edit(other, [{ type: "score", optionId: "o1", factorId: "f2", value: 5 }]);
  await page.goto(`${rig.url}/#/decision/${other}`);
  const promised = /the result becomes: (.+)\.$/.exec(await ask.locator("p").innerText())![1]!;
  await ask.getByRole("button", { name: "Join them" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(promised);
  await expect(page.getByLabel("Weight of Rent")).toHaveCount(0);
});
