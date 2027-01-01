import { join } from "node:path";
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

test("“why” shows your words and how the AI got there", async ({ page, rig }) => {
  await page.goto(`${rig.url}/#/decision/${bakery(rig)}`);
  const panel = page.getByRole("region", { name: "How the AI got here" });
  await expect(panel).toBeHidden();
  await page.getByRole("button", { name: "Why: Bakery, Commute" }).click();
  await expect(page.locator("mark")).toHaveText("I’d have to get up at four and drive forty minutes.");
  await expect(panel).toContainText(NOTE);
  await expect(panel).toContainText("They don’t always show everything");

  await page.getByRole("button", { name: "Why: Pay", exact: true }).click();
  await expect(panel).toHaveText("How the AI got hereIts reason for the weight: You say money really matters now.");
  await page.getByLabel("Weight of Pay").fill("3");
  await expect(panel).toBeHidden(); // your weight, so its reason no longer explains it

  await page.getByRole("button", { name: "Why: Library, Commute" }).click();
  await expect(page.getByText("“Library, Commute” is unknown. You didn’t say it clearly.")).toBeVisible();
  await expect(panel).toContainText("no sentence of yours to back a score up");
  await page.getByLabel("Library: Commute").selectOption("5");
  await expect(panel).toBeHidden();
  await expect(page.getByText("You set “Library, Commute” yourself.")).toBeVisible();

  await page.getByRole("button", { name: "Why: Bakery, Rent" }).click();
  await expect(page.locator("mark")).toHaveText("The bakery pays a lot more and my rent went up.");
  await expect(panel).toBeHidden(); // no notes, so no empty heading
});

test("notes are shown as text, never as part of the page", async ({ page, rig }) => {
  const id = bakery(rig);
  const { decision, rantId } = rig.store.decision(id)!;
  rig.store.saveResult(rantId, { ...decision, scores: decision.scores.map((s) => ({ ...s, notes: "<img src=x onerror=alert(1)><b>bold</b>" })) });
  rig.store.edit(id, [{ type: "reviewed" }]);
  await page.goto(`${rig.url}/#/decision/${id}`);
  await page.getByRole("button", { name: "Why: Bakery, Commute" }).click();
  await expect(page.getByRole("region", { name: "How the AI got here" })).toContainText("<b>bold</b>");
  await expect(page.locator("blockquote *")).toHaveCount(0);
});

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

for (const width of [390, 1280])
  test(`with a long rant, your words and the notes are both in view at ${width}px`, async ({ page, rig }) => {
    await page.setViewportSize({ width, height: 800 });
    const id = bakery(rig);
    const { decision, rantId } = rig.store.decision(id)!;
    const filler = Array.from({ length: 120 }, (_, i) => `And another thing, number ${i}, went wrong that week.`);
    for (const at of [0, 60, 120]) {
      const sentences = [...filler.slice(0, at), "The drive is awful.", ...filler.slice(at)];
      rig.store.saveResult(rantId, { ...decision, sentences, scores: decision.scores.map((s) => ({ ...s, evidence: [at], notes: NOTE.repeat(9) })) });
      rig.store.edit(id, [{ type: "reviewed" }]);
      await page.goto(rig.url);
      await page.goto(`${rig.url}/#/decision/${id}`);
      await page.getByRole("button", { name: "Why: Bakery, Commute" }).click();
      await expect(page.locator("mark")).toBeInViewport({ ratio: 0.95 }); // scrolling can stop a fraction of a pixel short
      const notes = page.getByRole("region", { name: "How the AI got here" });
      await expect(notes.getByRole("heading")).toBeInViewport({ ratio: 1 });
      const [mark, panel] = [(await page.locator("mark").boundingBox())!, (await notes.boundingBox())!];
      expect(mark.y + mark.height).toBeLessThanOrEqual(panel.y); // the notes don't cover the words
    }
  });

for (const width of [375, 1280])
  test(`notes and the counted-twice question fit at ${width}px`, async ({ page, rig }) => {
    await page.setViewportSize({ width, height: 800 });
    const id = bakery(rig);
    rig.store.edit(id, [{ type: "score", optionId: "o1", factorId: "f2", value: 5 }]);
    await page.goto(`${rig.url}/#/decision/${id}`);
    await page.getByRole("button", { name: "Why: Bakery, Commute" }).click();
    await expect(page.getByRole("region", { name: "How the AI got here" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    for (const scheme of ["light", "dark"] as const) if (process.env.SHOTS) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.screenshot({ path: join(process.env.SHOTS, `why-${width}-${scheme}.png`), fullPage: true });
    }
  });
