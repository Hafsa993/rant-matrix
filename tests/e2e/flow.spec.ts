import { PET_RANT } from "../script.ts";
import { expect, test } from "./fixture.ts";

const write = async (page: import("@playwright/test").Page, url: string, text = PET_RANT) => {
  await page.goto(`${url}/#/new`);
  await page.getByRole("textbox").fill(text);
};
const build = (page: import("@playwright/test").Page) => page.getByRole("button", { name: "Build my matrix" }).click();

test("a typed rant becomes a reviewed, saved matrix", async ({ page, rig }) => {
  await write(page, rig.url);
  await build(page);
  await expect(page.getByRole("heading", { name: "Did I hear that right?" })).toBeVisible();
  await expect(page.getByText("“A dog is proper company, a cat is ok.”")).toBeVisible();
  await page.screenshot({ path: "test-results/review.png", fullPage: true });
  await page.getByLabel("Cost is a must-have").check();
  await page.getByLabel("Factor name: Company").fill("Friendship");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /Looks right/ }).click();
  await page.getByRole("button", { name: "I don’t know" }).click();
  await expect(page.getByText("Ruled out: Cost")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Cat is the only one left");
  await page.goto(`${rig.url}/#/`);
  await page.getByRole("link", { name: /Cat or dog\?/ }).click();
  await expect(page.getByLabel("Weight of Friendship")).toHaveValue("8");
});

test("the matrix opens even if it was ready before the rant's page had loaded", async ({ page, rig }) => {
  await page.route("**/api/rants/*", async (r) => {
    await expect.poll(() => rig.store.rants()[0]?.job?.state).toBe("done");
    await r.continue();
  });
  await write(page, rig.url);
  await build(page);
  await expect(page.getByRole("heading", { name: "Did I hear that right?" })).toBeVisible();
  await page.goto(`${rig.url}/#/rant/${rig.store.rants()[0]!.id}`);
  await expect(page.getByRole("link", { name: "Back to the matrix" })).toBeVisible(); // opening the rant yourself stays on the rant
});

test("reading again keeps changes and asks for a fresh review", async ({ page, rig }) => {
  await write(page, rig.url);
  await build(page);
  await page.getByLabel("Option name: Cat").fill("Kitten");
  await page.getByRole("button", { name: /Looks right/ }).click();
  await page.getByRole("button", { name: "Kitten" }).click();
  await page.getByLabel("Weight of Cost").fill("9");
  await page.getByLabel("Remove factor Company").click();
  await page.getByRole("link", { name: "Open the rant" }).click();
  await page.getByRole("button", { name: "Read it again" }).click();
  await expect(page.getByRole("heading", { name: "Did I hear that right?" })).toBeVisible();
  await expect(page.getByLabel("Option name: Kitten")).toBeVisible();
  await expect(page.getByLabel("Option name: Cat")).toHaveCount(0);
  await expect(page.getByLabel("Factor name: Company")).toHaveCount(0);
  await page.getByRole("button", { name: /Looks right/ }).click();
  await expect(page.getByLabel("Weight of Cost")).toHaveValue("9");
});

test("joining two options in review", async ({ page, rig }) => {
  await write(page, rig.url);
  await build(page);
  await page.getByLabel("Same thing as Dog").selectOption("Cat");
  await expect(page.getByLabel("Option name: Dog")).toHaveCount(0);
  await page.getByRole("button", { name: /Looks right/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Add another option");
});

test("progress can be cancelled without losing the rant", async ({ page, rig }) => {
  rig.ai.hold = true;
  await write(page, rig.url);
  await build(page);
  await expect(page.getByRole("heading", { name: /Finding your options/ })).toBeVisible();
  await page.screenshot({ path: "test-results/working.png", fullPage: true });
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("textbox")).toHaveValue(PET_RANT);
  rig.ai.hold = false;
  await build(page);
  await expect(page.getByRole("heading", { name: "Did I hear that right?" })).toBeVisible();
});

test("a failed analysis explains itself and allows filling in by hand", async ({ page, rig }) => {
  rig.ai.broken = true;
  await write(page, rig.url);
  await build(page);
  await expect(page.getByRole("alert")).toContainText("Your rant is saved");
  await page.getByRole("button", { name: "Fill it in by hand" }).click();
  for (const [box, name] of [["Add an option", "A"], ["Add an option", "B"], ["Add a factor", "F"]] as const) {
    await page.getByLabel(box).fill(name);
    await page.keyboard.press("Enter");
  }
  await page.getByLabel("A: F").selectOption("5");
  await page.getByLabel("B: F").selectOption("1");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("A comes out ahead");
});

test("venting and crisis are answered with care, not a matrix", async ({ page, rig }) => {
  await write(page, rig.url, "I am just venting today.");
  await build(page);
  await expect(page.getByRole("status").first()).toContainText("letting off steam");
  await write(page, rig.url, "I want to die.");
  await build(page);
  await expect(page.getByRole("alert")).toContainText("988");
  await expect(page.getByText("What’s going round in your head?")).toHaveCount(0);
  await expect(page.getByLabel("What you wrote")).toBeVisible();
  await page.screenshot({ path: "test-results/crisis.png", fullPage: true });
});

test("filling in by hand shows support first when the rant says it outright", async ({ page, rig }) => {
  await write(page, rig.url, "I want to die.");
  await page.getByRole("button", { name: "Fill it in by hand" }).click();
  await expect(page.getByRole("alert")).toContainText("988");
  await expect(page.getByLabel("What you wrote")).toHaveValue("I want to die.");
  // False alarms happen, so there is a way on, but it doesn't stand out.
  const byHand = page.getByRole("button", { name: "Fill it in by hand" });
  await expect(byHand).toHaveCSS("border-top-width", "0px");
  await page.screenshot({ path: "test-results/crisis-by-hand.png", fullPage: true });
  await byHand.click();
  await expect(page.getByLabel("Add an option")).toBeVisible();
});

test("an unsent draft survives a reload, and is cleared once saved", async ({ page, rig }) => {
  await write(page, rig.url, "half a thought");
  await page.reload();
  await expect(page.getByRole("textbox")).toHaveValue("half a thought");
  await page.getByRole("button", { name: "Fill it in by hand" }).click();
  await expect(page.getByLabel("Add an option")).toBeVisible();
  await page.goto(`${rig.url}/#/new`);
  await expect(page.getByRole("textbox")).toHaveValue("");
});

test("edits made just before leaving are saved", async ({ page, rig }) => {
  await page.goto(rig.url);
  await page.getByRole("button", { name: "See an example" }).click();
  await page.getByLabel("Weight of Team").fill("1");
  await page.reload();
  await expect(page.getByLabel("Weight of Team")).toHaveValue("1");
});

test("deleting asks first", async ({ page, rig }) => {
  await write(page, rig.url);
  await page.getByRole("button", { name: "Fill it in by hand" }).click();
  await page.getByRole("link", { name: "Open the rant" }).click();
  page.once("dialog", (d) => d.dismiss());
  await page.getByRole("button", { name: "Delete" }).click();
  expect(rig.store.rants()).toHaveLength(1);
  page.once("dialog", (d) => d.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("heading", { name: /Stuck on something/ })).toBeVisible();
  expect(rig.store.rants()).toHaveLength(0);
});

test("text in a rant is shown as text, never run", async ({ page, rig }) => {
  await write(page, rig.url, `<img src=x onerror="document.title='hacked'"> tea or coffee`);
  await page.getByRole("button", { name: "Fill it in by hand" }).click();
  await page.getByLabel("Add an option").fill("Tea");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Why: Tea" }).click();
  await expect(page.getByLabel("Your words")).toContainText("<img src=x");
  expect(await page.title()).toBe("Rant Matrix");
});

test.describe("when the app stops", () => {
  test.use({ allowErrors: true });
  test("edits stay on screen, are marked unsaved, and can be retried", async ({ page, rig }) => {
    await page.goto(rig.url);
    await page.getByRole("button", { name: "See an example" }).click();
    await expect(page.getByLabel("Weight of Pay")).toBeVisible();
    await page.route("**/edits", (r) => r.abort());
    await page.getByLabel("Weight of Pay").fill("3");
    await expect(page.getByRole("alert")).toContainText("Not saved");
    await expect(page.getByLabel("Weight of Pay")).toHaveValue("3");
    await page.unroute("**/edits");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Weight of Pay")).toHaveValue("3");
  });
});
