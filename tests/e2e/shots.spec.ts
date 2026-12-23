import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixture.ts";

// Photographs every screen for a design review:  SHOTS=<folder> npx playwright test shots
const dir = process.env.SHOTS;
test.skip(!dir, "only for design reviews");

const looks = [
  { name: "light", width: 1280, height: 860, scheme: "light" },
  { name: "dark", width: 1280, height: 860, scheme: "dark" },
  { name: "phone", width: 390, height: 800, scheme: "light" },
] as const;

for (const look of looks)
  test(`${look.name} screens`, async ({ page, rig }) => {
    await page.setViewportSize(look);
    await page.emulateMedia({ colorScheme: look.scheme, reducedMotion: "reduce" });
    const snap = (name: string, p: Page = page) => p.screenshot({ path: join(dir!, `${look.name}-${name}.png`), fullPage: true });
    await page.goto(rig.url);
    await page.getByRole("button", { name: "See an example" }).waitFor();
    await snap("1-empty");
    await page.getByRole("button", { name: "See an example" }).click();
    await page.getByRole("region", { name: "Result" }).waitFor();
    await page.getByRole("button", { name: /^Why: / }).nth(3).click();
    await snap("2-matrix");
    await page.goto(`${rig.url}/#/new`);
    await page.getByRole("textbox").fill("I keep going back and forth on the job offer. The pay is better at Northwind but the commute is awful.");
    await snap("3-new");
    rig.ai.hold = true;
    await page.getByRole("button", { name: "Build my matrix" }).click();
    await page.getByRole("progressbar").waitFor();
    await snap("4-working");
    await page.getByRole("button", { name: "Cancel" }).click();
    rig.ai.hold = false;
    await page.getByRole("button", { name: "Build my matrix" }).click();
    await expect(page.getByRole("heading", { name: "Did I hear that right?" })).toBeVisible();
    await snap("5-review");
    rig.store.addRant("Should I repaint the kitchen or just live with it", "typed");
    await page.goto(`${rig.url}/#/`);
    await expect(page.getByRole("listitem")).toHaveCount(3);
    await snap("6-home");
  });
