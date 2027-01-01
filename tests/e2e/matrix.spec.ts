import { expect, test } from "./fixture.ts";

test("example matrix works by keyboard and survives a reload", async ({ page, rig }) => {
  await page.goto(rig.url);
  await page.getByRole("button", { name: "See an example" }).click();
  const slider = page.getByLabel("Weight of Pay");
  await expect(slider).toHaveValue("8");
  const before = await page.getByLabel("Ranking").innerText();
  await slider.focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowLeft");
  await expect(slider).toHaveValue("0");
  expect(await page.getByLabel("Ranking").innerText()).not.toBe(before);
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(slider).toHaveValue("0");
});

test("a very long name is cut, so later changes can still be saved", async ({ page, rig }) => {
  await page.goto(rig.url);
  await page.getByRole("button", { name: "See an example" }).click();
  for (const box of ["Decision title", "Add a factor"]) {
    await page.getByLabel(box, { exact: true }).selectText();
    await page.keyboard.insertText("n".repeat(250));
    await page.keyboard.press("Enter");
  }
  await page.getByLabel("Weight of Pay").fill("3");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Weight of Pay")).toHaveValue("3");
  await expect(page.getByLabel("Decision title")).toHaveValue("n".repeat(200));
});

for (const width of [375, 1280])
  test(`no screen scrolls sideways at ${width}px`, async ({ page, rig }) => {
    await page.setViewportSize({ width, height: 800 });
    const check = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), name).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `test-results/${name}-${width}.png`, fullPage: true });
    };
    await page.goto(rig.url);
    await expect(page.getByRole("heading", { name: /Stuck on something/ })).toBeVisible();
    await check("home-empty");
    await page.getByRole("button", { name: "See an example" }).click();
    await expect(page.getByLabel("Weight of Pay")).toBeVisible();
    await check("matrix");
    await page.goto(`${rig.url}/#/new`);
    await expect(page.getByRole("textbox")).toBeVisible();
    await check("rant");
    await page.goto(`${rig.url}/#/`);
    await expect(page.getByRole("list", { name: "Your rants" })).toBeVisible();
    await check("home");
  });

for (const width of [390, 1280])
  test(`"why" brings your words into view at ${width}px`, async ({ page, rig }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(rig.url);
    await page.getByRole("button", { name: "See an example" }).click();
    const why = page.getByRole("button", { name: "Why: Northwind offer, Commute" });
    await why.click();
    await expect(page.locator("mark")).toHaveText("But the commute is over an hour each way and I hate that.");
    await expect(page.locator("mark")).toBeInViewport({ ratio: 1 });
    if (width === 390) await page.getByRole("button", { name: "Back to the matrix" }).click();
    await expect(why).toBeInViewport();
  });

test("a phone shows every option without sideways scrolling", async ({ page, rig }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(rig.url);
  await page.getByRole("button", { name: "See an example" }).click();
  for (const o of ["Northwind offer", "Stay put", "Go freelance"]) {
    const box = (await page.getByLabel(`${o}: Pay`).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
  }
});
