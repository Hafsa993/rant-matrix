import { expect, test } from "@playwright/test";

test("sample matrix works by keyboard and shows no errors", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  const slider = page.getByLabel("Weight of Pay");
  await expect(slider).toHaveValue("8");
  const before = await page.getByLabel("Ranking").innerText();
  await slider.focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowLeft");
  await expect(slider).toHaveValue("0");
  expect(await page.getByLabel("Ranking").innerText()).not.toBe(before);
  expect(errors).toEqual([]);
});

for (const width of [375, 1280])
  test(`page does not scroll sideways at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/");
    await expect(page.getByLabel("Weight of Pay")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `test-results/matrix-${width}.png`, fullPage: true });
  });
