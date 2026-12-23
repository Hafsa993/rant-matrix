import { expect, test } from "./fixture.ts";

for (const width of [360, 1280])
  test(`an option can go several ways, and stays that way after a reload, at ${width}px`, async ({ page, rig }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(rig.url);
    await page.getByRole("button", { name: "See an example" }).click();
    await page.getByRole("button", { name: "Northwind offer could go different ways" }).click();
    const ways = page.getByRole("group", { name: "Northwind offer, outcomes" });
    await expect(ways).toBeInViewport();
    await page.getByRole("button", { name: "Team depends on how Northwind offer goes" }).click();
    await page.getByLabel("Northwind offer, Goes well: Team").selectOption("5");
    await page.getByLabel("Northwind offer, Goes badly: Team").selectOption("1");
    const chance = page.getByLabel("Chance of Goes well, Northwind offer");
    await expect(chance).toHaveAttribute("aria-valuetext", "not said");
    await chance.focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
    await expect(chance).toHaveAttribute("aria-valuetext", "70%");
    const ranking = page.getByRole("list", { name: "Ranking" });
    await expect(ranking).toContainText("Goes badly");
    await expect(ranking).toContainText("(30%)");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    const before = await ranking.innerText();
    await page.reload();
    await expect(chance).toHaveAttribute("aria-valuetext", "70%");
    await expect(page.getByLabel("Northwind offer, Goes badly: Team")).toHaveValue("1");
    expect(await ranking.innerText()).toBe(before);
  });
