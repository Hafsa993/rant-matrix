import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixture.ts";

// Photographs every screen for a design review:  SHOTS=<folder> npx playwright test shots
const dir = process.env.SHOTS;
test.skip(!dir, "only for design reviews");

test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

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
    await page.screenshot({ path: join(dir!, `${look.name}-2-why.png`) });
    await page.getByRole("button", { name: "Back to the matrix" }).click();
    await page.mouse.move(0, 0);
    await page.evaluate(() => scrollTo(0, 0));
    await page.screenshot({ path: join(dir!, `${look.name}-2-view.png`) });
    await snap("2-matrix");
    await page.getByRole("button", { name: "Northwind offer could go different ways" }).click();
    await page.getByRole("button", { name: "Team depends on how Northwind offer goes" }).click();
    await page.getByLabel("Northwind offer, Goes well: Team").selectOption("5");
    await page.getByLabel("Northwind offer, Goes badly: Team").selectOption("1");
    await snap("2a-ways-open");
    await page.getByLabel("Chance of Goes well, Northwind offer").fill("70");
    await snap("2a-ways");
    await page.getByRole("button", { name: /^Ask me/ }).click();
    await page.getByLabel("Your message").fill("I’m allergic");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: /^Apply: / }).first().waitFor();
    await snap("2b-talk");
    rig.ai.ponder = true;
    await page.getByLabel("Your message").fill("What am I missing?");
    await page.keyboard.press("Enter");
    await page.getByLabel("The AI’s notes").waitFor();
    await snap("2c-thinking");
    await page.getByRole("button", { name: "Stop" }).last().click();
    rig.ai.ponder = false;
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
    await page.getByRole("button", { name: /Looks right/ }).click();
    await snap("5b-hope");
    await page.goto(`${rig.url}/#/new`);
    await page.getByRole("button", { name: "Talk instead" }).click();
    await page.getByText("Listening").waitFor();
    await snap("7-recording");
    await page.goto(`${rig.url}/#/`);
    await page.goto(`${rig.url}/#/new`);
    await page.getByRole("textbox").fill("Everything is too much and I want to kill myself.");
    await page.getByRole("button", { name: "Build my matrix" }).click();
    await page.getByRole("heading", { name: /really heavy/ }).waitFor();
    await snap("8-crisis");
    rig.ai.broken = true;
    await page.goto(`${rig.url}/#/new`);
    await page.getByRole("textbox").fill("Should I sell the car or keep it another year?");
    await page.getByRole("button", { name: "Build my matrix" }).click();
    await page.getByRole("alert").waitFor();
    await snap("9-failed");
    rig.store.addRant("Should I repaint the kitchen or just live with it", "typed");
    await page.goto(`${rig.url}/#/`);
    await expect(page.getByRole("listitem")).toHaveCount(5);
    await snap("6-home");
  });
