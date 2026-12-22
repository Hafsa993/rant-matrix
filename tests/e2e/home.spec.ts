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
