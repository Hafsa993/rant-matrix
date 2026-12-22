import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PET_RANT } from "../script.ts";
import { expect, test } from "./fixture.ts";

test.use({
  permissions: ["microphone"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});
const startTalking = async (page: import("@playwright/test").Page) => {
  await page.getByRole("button", { name: "Talk instead" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Listening" })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1300); // long enough to have captured something
};
const box = (page: import("@playwright/test").Page) => page.getByRole("textbox", { name: /going round/ });

test("a phone memo dropped in the inbox becomes a matrix", async ({ page, rig }) => {
  await page.goto(rig.url);
  await expect(page.getByLabel("Phone recordings")).toContainText("inbox");
  writeFileSync(join(rig.inbox, "Memo 12.m4a"), PET_RANT);
  await page.getByRole("link", { name: /Cat or dog/ }).click({ timeout: 15_000 });
  await expect(box(page)).toHaveValue(PET_RANT);
  await expect(page.getByText("Check for misheard words")).toBeVisible();
  await page.screenshot({ path: "test-results/transcript.png", fullPage: true });
  await page.getByRole("button", { name: "Build my matrix" }).click();
  await expect(page.getByRole("heading", { name: "Did I hear that right?" })).toBeVisible();
});

test("choosing a file adds its words after typed text", async ({ page, rig }) => {
  await page.goto(`${rig.url}/#/new`);
  await box(page).fill("Typed first.");
  await page.getByLabel("Voice memo file").setInputFiles({ name: "x.m4a", mimeType: "audio/mp4", buffer: Buffer.from("Spoken after.") });
  await expect(box(page)).toHaveValue("Typed first.\nSpoken after.");
  await box(page).fill("Typed first.\nSpoken after. And more.");
  await page.waitForTimeout(1200); // a refresh must not undo typing
  await expect(box(page)).toHaveValue("Typed first.\nSpoken after. And more.");
});

test("a damaged file says so and can be retried; a wrong type is refused", async ({ page, rig }) => {
  test.info().annotations.push({ type: "note", description: "400 responses are logged by the browser" });
  await page.goto(`${rig.url}/#/new`);
  await page.getByLabel("Voice memo file").setInputFiles({ name: "x.m4a", mimeType: "audio/mp4", buffer: Buffer.from("DAMAGED") });
  await expect(page.getByRole("alert")).toContainText("couldn’t be read");
  await expect(page.getByRole("button", { name: "Try the recording again" })).toBeVisible();
});

test("talking: record, pause, carry on, finish", async ({ page, rig }) => {
  await page.goto(`${rig.url}/#/new`);
  await startTalking(page);
  await page.screenshot({ path: "test-results/recording.png", fullPage: true });
  await page.getByRole("button", { name: "Pause" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Paused" })).toBeVisible();
  await page.getByRole("button", { name: "Carry on" }).click();
  const upload = page.waitForRequest(/\/api\/audio/);
  await page.getByRole("button", { name: "Done talking" }).click();
  const sent = await upload;
  expect(sent.url()).toContain("name=mic.webm&spoken=1");
  await expect.poll(() => rig.store.rants()[0]).toMatchObject({ source: "spoken", job: { type: "transcribe", state: "done" } });
});

test("losing the microphone keeps what was said", async ({ page, rig }) => {
  await page.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => { const s = await real(c); (window as unknown as { mic: MediaStream }).mic = s; return s; };
  });
  await page.goto(`${rig.url}/#/new`);
  await startTalking(page);
  await page.evaluate(() => (window as unknown as { mic: MediaStream }).mic.getTracks().forEach((t) => t.stop()));
  await expect.poll(() => rig.store.rants().length).toBe(1);
});

test.describe("when things go wrong", () => {
  test.use({ allowErrors: true });
  test("a recording that can’t be sent is kept and can be sent again", async ({ page, rig }) => {
    await page.route("**/api/audio*", (r) => r.abort());
    await page.goto(`${rig.url}/#/new`);
    await startTalking(page);
    await page.getByRole("button", { name: "Done talking" }).click();
    await expect(page.getByText("Your recording is still here.")).toBeVisible();
    await page.unroute("**/api/audio*");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect.poll(() => rig.store.rants().length).toBe(1);
  });
  test("a blocked microphone is explained and typing still works", async ({ page, rig }) => {
    await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("no", "NotAllowedError"); }; });
    await page.goto(`${rig.url}/#/new`);
    await page.getByRole("button", { name: "Talk instead" }).click();
    await expect(page.getByRole("alert")).toContainText("microphone is blocked");
    await box(page).fill("typing");
    await expect(page.getByRole("button", { name: "Build my matrix" })).toBeEnabled();
  });
  test("a file of the wrong type is refused", async ({ page, rig }) => {
    await page.goto(`${rig.url}/#/new`);
    await page.getByLabel("Voice memo file").setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") });
    await expect(page.getByRole("alert")).toContainText("isn’t supported");
  });
});
