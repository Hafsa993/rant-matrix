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
