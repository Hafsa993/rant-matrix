import { PET_RANT } from "../script.ts";
import { expect, test } from "./fixture.ts";
type Page = import("@playwright/test").Page;

const example = async (page: Page, url: string) => {
  await page.goto(url);
  await page.getByRole("button", { name: "See an example" }).click();
  await expect(page.getByRole("region", { name: "Result" })).toBeVisible();
};
const title = (page: Page) => page.getByRole("heading", { level: 1 });
const talk = (page: Page) => page.getByRole("region", { name: "Talk it through" });

test("your hope is asked for before the result, then compared with it", async ({ page, rig }) => {
  await page.goto(`${rig.url}/#/new`);
  await page.getByRole("textbox").fill(PET_RANT);
  await page.getByRole("button", { name: "Build my matrix" }).click();
  await page.getByRole("button", { name: /Looks right/ }).click();
  await expect(title(page)).toContainText("hoping for");
  await expect(page.getByRole("region", { name: "Result" })).toHaveCount(0);
  await page.getByRole("button", { name: "Cat", exact: true }).click();
  await expect(title(page)).toContainText("Dog");
  await expect(page.getByText("You were hoping for Cat.")).toBeVisible();
  await page.getByLabel("Add what’s missing").fill("Allergies");
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Weight of Allergies", { exact: true })).toHaveValue("5");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("You were hoping for Cat.")).toBeVisible();
});

test("answering the question that matters changes the winner", async ({ page, rig }) => {
  await example(page, rig.url);
  const gaps = page.getByRole("region", { name: "Worth finding out" });
  await expect(gaps.getByRole("listitem")).toHaveCount(2);
  await gaps.getByLabel("Answer: Go freelance, Health insurance").selectOption("5");
  await expect(title(page)).toContainText(/Go freelance|Too close/);
  await expect(gaps.getByText("Go freelance: Health insurance")).toHaveCount(0);
  await expect(page.getByRole("region", { name: "How solid" })).toContainText("of 10 versions");
});

test("either/or questions suggest weights, and only change them if you say so", async ({ page, rig }) => {
  await example(page, rig.url);
  const box = page.getByRole("region", { name: "Check your weights" });
  const run = async () => {
    await box.getByRole("button", { name: "Ask me 2 questions" }).click();
    await box.getByRole("button", { name: /Pay: very good/ }).click();
    await box.getByRole("button", { name: "Skip" }).click();
  };
  await run();
  await expect(box).toContainText("These weights match your answers");
  await box.getByRole("button", { name: "Keep mine" }).click();
  await expect(page.getByLabel("Weight of Pay")).toHaveValue("8");
  await run();
  await box.getByRole("button", { name: "Use these weights" }).click();
  // Pay now has to pull harder than the commute: 3 × Pay > 4 × Commute.
  const [pay, commute] = await Promise.all(["Pay", "Commute"].map((n) => page.getByLabel(`Weight of ${n}`).inputValue().then(Number)));
  expect(3 * pay!).toBeGreaterThan(4 * commute!);
  await run();
  await expect(box).toContainText("already match");
});

test("the AI recommends, takes in something new, and changes nothing by itself", async ({ page, rig }) => {
  await example(page, rig.url);
  await page.getByRole("button", { name: "Get the AI’s recommendation" }).click();
  await expect(talk(page)).toContainText("I’d get the dog.");
  await expect(talk(page).getByRole("button", { name: "Send" })).toBeDisabled();
  await page.getByLabel("Your message").fill("I’m allergic");
  await page.keyboard.press("Enter");
  await expect(talk(page)).toContainText("Northwind offer would be hard to live with");
  await expect(page.getByLabel("Your message")).toHaveValue("");
  await expect(page.getByLabel("Weight of Allergies", { exact: true })).toHaveCount(0);
  await expect(talk(page)).toContainText("Worth adding “Allergies”: It rules your days");
  await expect(talk(page)).toContainText("weight 9, Northwind offer: very bad");
  await page.getByRole("button", { name: "Apply: Add what matters: Allergies" }).click();
  await expect(page.getByLabel("Weight of Allergies", { exact: true })).toHaveValue("9");
  await expect(page.getByRole("combobox", { name: /Northwind offer.*Allergies|Allergies.*Northwind offer/ })).toHaveValue("1");
  await expect(talk(page)).toContainText("In your matrix");
  await expect(talk(page)).toContainText("has changed since");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(talk(page)).toContainText("In your matrix");
  page.once("dialog", (d) => void d.accept());
  await talk(page).getByRole("button", { name: "Start over" }).click();
  await expect(talk(page).getByRole("button", { name: "What am I missing?" })).toBeVisible();
  await expect(page.getByLabel("Weight of Allergies", { exact: true })).toHaveValue("9");
  await page.getByLabel("Remove factor Allergies").click();
  await page.getByLabel("Your message").fill("Still allergic");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Apply all 2" }).last().click();
  await expect(page.getByLabel("Weight of Allergies", { exact: true })).toHaveValue("9");
  await expect(page.getByRole("button", { name: /^Apply/ })).toHaveCount(0);
});

test("a slow or failed answer can be stopped and tried again", async ({ page, rig }) => {
  await example(page, rig.url);
  rig.ai.asleep = rig.ai.hold = true;
  await talk(page).getByRole("button", { name: "What am I missing?" }).click();
  await expect(talk(page).getByRole("status")).toContainText("Starting the AI");
  await talk(page).getByRole("button", { name: "Stop" }).click();
  rig.ai.asleep = false;
  await talk(page).getByRole("button", { name: "Try again" }).click();
  await expect(talk(page).getByRole("status")).toContainText("Reading your message");
  await expect(talk(page).getByLabel("Time so far")).toHaveText(/0:0[2-9]/);
  await talk(page).getByRole("button", { name: "Stop" }).click();
  await expect(talk(page)).toContainText("Stopped before it answered");
  rig.ai.hold = false;
  rig.ai.broken = true;
  await talk(page).getByRole("button", { name: "Try again" }).click();
  await expect(talk(page)).toContainText("came back muddled");
  rig.ai.broken = false;
  await talk(page).getByRole("button", { name: "Try again" }).click();
  await expect(talk(page)).toContainText("I’d get the dog.");
});

test("its thinking is shown as it happens, marked as notes, and survives a reload", async ({ page, rig }) => {
  await example(page, rig.url);
  rig.ai.ponder = true;
  await talk(page).getByRole("button", { name: "What am I missing?" }).click();
  await expect(talk(page).getByRole("status")).toContainText("Thinking");
  await expect(talk(page).getByLabel("The AI’s notes")).toHaveText("They love the team.");
  await expect(talk(page)).toContainText("not its answer");
  await page.waitForTimeout(2000);
  await page.reload();
  await expect(talk(page).getByLabel("Time so far")).toHaveText(/0:0[2-9]/);
  await talk(page).getByRole("button", { name: "Stop" }).click();
  await expect(talk(page)).toContainText("Stopped before it answered");
  await expect(talk(page).getByLabel("The AI’s notes")).toHaveCount(0);
});

test("the AI gets ready when a decision is opened, and when you go to write", async ({ page, rig }) => {
  let woken = 0;
  page.on("request", (r) => { if (r.url().endsWith("/api/wake") && (r.postDataJSON() as { decision?: string }).decision === rig.store.rants()[0]!.decisionId) woken++; });
  await page.goto(rig.url);
  expect(woken).toBe(0);
  await example(page, rig.url);
  await expect.poll(() => woken).toBe(1);
  await page.getByLabel("Your message").focus();
  await expect.poll(() => woken).toBe(2);
});

test("someone at risk in the chat sees support, not a matrix", async ({ page, rig }) => {
  await example(page, rig.url);
  await page.getByLabel("Your message").fill("what does it matter, I want to die");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByRole("alert")).toContainText("988");
  await expect(page.getByRole("region", { name: "Result" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("988");
  await page.getByRole("button", { name: "Go back to the matrix" }).click();
  await expect(talk(page)).toContainText("support lines");
});
