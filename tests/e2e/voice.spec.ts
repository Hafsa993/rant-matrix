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

/** Drags files over the page and lets go, as from a folder window. Returns whether the browser was kept from opening them. */
const dropFiles = (page: import("@playwright/test").Page, files: [name: string, words: string][], target = "main") => page.evaluate(async ([files, target]) => {
  const dataTransfer = new DataTransfer();
  for (const [name, words] of files) dataTransfer.items.add(new File([words], name));
  const send = (type: string) => !document.querySelector(target)!.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
  send("dragover");
  await new Promise((r) => setTimeout(r, 100));
  const shown = document.body.innerText.includes("Drop your voice memo");
  return { shown, kept: send("drop") };
}, [files, target] as const);

test("dropping a file on a rant adds its words", async ({ page, rig }) => {
  await page.goto(`${rig.url}/#/new`);
  await expect(page.getByText("or drop the file anywhere on this page")).toBeVisible();
  await box(page).fill("Typed first.");
  await dropFiles(page, [["a.m4a", "One."], ["b.m4a", "Two."]]);
  await expect(page.getByRole("alert")).toContainText("One at a time");
  expect(await dropFiles(page, [["a.m4a", "Dropped after."]])).toEqual({ shown: true, kept: true });
  await expect(box(page)).toHaveValue("Typed first.\nDropped after.");
  await expect(page.getByText("Drop your voice memo")).toHaveCount(0);
});

test("dropping on the home page: one opens, several are listed", async ({ page, rig }) => {
  await page.goto(rig.url);
  await expect(page.getByText("Drop recordings anywhere")).toBeVisible();
  expect(await dropFiles(page, [["a.m4a", "Just the one."]])).toEqual({ shown: true, kept: true });
  await expect(box(page)).toHaveValue("Just the one.");
  await page.goto(`${rig.url}/#/`);
  await expect(page.getByRole("heading", { name: "Your rants" })).toBeVisible();
  await dropFiles(page, [["b.m4a", "Second memo."], ["c.m4a", "Third memo."]]);
  await expect(page.getByRole("link", { name: /Second memo/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Third memo/ })).toBeVisible();
  expect(rig.store.rants()).toHaveLength(3);
});

test("a file dropped outside the drop area doesn’t close the app", async ({ page, rig }) => {
  await page.goto(rig.url);
  expect(await dropFiles(page, [["a.m4a", "x"]], "header")).toEqual({ shown: false, kept: true });
  expect(rig.store.rants()).toHaveLength(0);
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
  test("dropping a mix keeps the good ones and names the bad one", async ({ page, rig }) => {
    await page.goto(rig.url);
    await expect(page.getByText("Drop recordings anywhere")).toBeVisible();
    await dropFiles(page, [["notes.pdf", "x"], ["b.m4a", "Good memo."]]);
    await expect(page.getByRole("alert")).toContainText("notes.pdf: That file type isn’t supported");
    await expect(page.getByRole("link", { name: /Good memo/ })).toBeVisible();
  });
  test("a file of the wrong type is refused", async ({ page, rig }) => {
    await page.goto(`${rig.url}/#/new`);
    await page.getByLabel("Voice memo file").setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("x") });
    await expect(page.getByRole("alert")).toContainText("isn’t supported");
  });
});
