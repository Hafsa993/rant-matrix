import { readFileSync } from "node:fs";
import { expect, test } from "./fixture.ts";

test("search finds words in any order, in titles and text", async ({ page, rig }) => {
  rig.store.addRant("The blue car is too expensive", "typed");
  rig.store.addRant("Move to Lisbon or stay", "typed");
  await page.goto(rig.url);
  const items = page.getByRole("list", { name: "Your rants" }).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await page.getByRole("searchbox").fill("EXPENSIVE blue");
  await expect(items).toHaveCount(1);
  await page.getByRole("searchbox").fill("zebra");
  await expect(page.getByText("Nothing mentions “zebra”.")).toBeVisible();
  await page.getByRole("searchbox").fill("");
  await expect(items).toHaveCount(2);
});

test("backup downloads a real database file", async ({ page, rig }) => {
  rig.store.addRant("keep this", "typed");
  await page.goto(rig.url);
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Save a backup" }).click()]);
  expect(file.suggestedFilename()).toMatch(/^rant-matrix-.*\.db$/);
  expect(readFileSync(await file.path()).subarray(0, 15).toString()).toBe("SQLite format 3");
});

test("home says how a decision came out, but not before you've checked it", async ({ page, rig }) => {
  await page.goto(rig.url);
  await page.getByRole("button", { name: "See an example" }).click();
  await expect(page.getByRole("region", { name: "Result" })).toBeVisible();
  const { decision } = rig.store.decision(rig.store.rants()[0]!.decisionId!)!;
  rig.store.saveResult(rig.store.addRant("Another one", "typed"), { ...decision, id: crypto.randomUUID(), title: "Not checked yet", reviewed: false });
  await page.goto(`${rig.url}/#/`);
  const row = (name: string) => page.getByRole("listitem").filter({ hasText: name });
  await expect(row("Should I take the new job?")).toContainText("Too close to call");
  await expect(row("Not checked yet")).toContainText("Ready for you to check");
  await expect(row("Not checked yet")).not.toContainText("Too close");
});

test("a rant that turns out to be a crisis leads to support, not to its old result", async ({ page, rig }) => {
  await page.goto(rig.url);
  await page.getByRole("button", { name: "See an example" }).click();
  await expect(page.getByRole("region", { name: "Result" })).toBeVisible();
  const { id } = rig.store.rants()[0]!;
  rig.store.setOutcome(id, "crisis"); // as when reading it again finds someone at risk
  await page.goto(`${rig.url}/#/`);
  const row = page.getByRole("list", { name: "Your rants" }).getByRole("listitem");
  await expect(row).toContainText("Support lines are inside");
  await expect(row).not.toContainText("Too close to call");
  await expect(row.locator(".floor")).toHaveCount(0);
  await row.getByRole("link").click();
  await expect(page.getByRole("heading", { name: /really heavy/ })).toBeVisible();
});
