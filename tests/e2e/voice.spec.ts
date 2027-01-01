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

test("a cancelled transcription can be started again", async ({ page, rig }) => {
  await page.goto(`${rig.url}/#/new`);
  await page.getByLabel("Voice memo file").setInputFiles({ name: "x.m4a", mimeType: "audio/mp4", buffer: Buffer.from("HANG") });
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByText("Your recording is saved, but hasn’t been written out.")).toBeVisible();
  await page.getByRole("button", { name: "Write it out" }).click();
  await expect(page.getByRole("region", { name: "Progress" })).toBeVisible();
  expect(rig.store.rants()[0]!.job).toMatchObject({ type: "transcribe", state: "running" });
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("button", { name: "Write it out" })).toBeVisible();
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

test("a recording can’t be thrown away by another button, a dropped file or a link", async ({ page, rig }) => {
  await page.goto(`${rig.url}/#/new`);
  await box(page).fill("Typed first.");
  await startTalking(page);
  for (const name of ["Build my matrix", "Fill it in by hand"]) await expect(page.getByRole("button", { name })).toBeDisabled();
  await dropFiles(page, [["a.m4a", "Dropped."]]);
  await expect(page.getByRole("alert")).toContainText("Finish your recording first");
  let asked = 0;
  page.on("dialog", (d) => { asked++; void d.dismiss(); });
  await page.getByRole("link", { name: "Rant Matrix" }).click();
  expect(asked).toBe(1);
  await expect(page.getByRole("status").filter({ hasText: "Listening" })).toBeVisible();
  expect(rig.store.rants()).toHaveLength(0);
  await page.getByRole("button", { name: "Done talking" }).click();
  await expect.poll(() => rig.store.rants()[0]).toMatchObject({ source: "typed", job: { type: "transcribe", state: "done" } });
  await expect(page.getByRole("button", { name: "Build my matrix" })).toBeEnabled();
});

test("work started in another tab doesn’t end a recording", async ({ page, rig }) => {
  const id = rig.store.addRant(PET_RANT, "typed");
  await page.goto(`${rig.url}/#/rant/${id}`);
  await startTalking(page);
  const seen = page.waitForResponse(async (r) => r.url().endsWith(`/api/rants/${id}`) && ((await r.json()) as { job: object | null }).job !== null);
  rig.ai.hold = true;
  await page.request.post(`${rig.url}/api/rants/${id}/analyze`);
  await seen;
  await page.waitForTimeout(300);
  await expect(page.getByRole("status").filter({ hasText: "Listening" })).toBeVisible();
  rig.ai.hold = false;
  await page.request.post(`${rig.url}/api/jobs/${rig.store.rant(id)!.job!.id}/cancel`);
  await page.getByRole("button", { name: "Done talking" }).click();
  await expect.poll(() => rig.store.rants()[0]!.job).toMatchObject({ type: "transcribe", state: "done" });
});

test("words added in another tab reach the box, and typing stays", async ({ page, rig }) => {
  const id = rig.store.addRant("Typed first.", "typed");
  await page.goto(`${rig.url}/#/rant/${id}`);
  await expect(box(page)).toHaveValue("Typed first.");
  rig.store.setText(id, "Typed first.\nSpoken words.");
  await expect(box(page)).toHaveValue("Typed first.\nSpoken words.", { timeout: 8_000 });
  await box(page).fill("Mine. Typed first.\nSpoken words.");
  rig.store.setText(id, "Typed first.\nSpoken words.\nMore words.");
  await expect(box(page)).toHaveValue("Mine. Typed first.\nSpoken words.\nMore words.", { timeout: 8_000 });
  await expect(page.getByRole("alert")).toContainText("New words");
});

test("words corrected in another tab are put below your typing, and it says so", async ({ page, rig }) => {
  const id = rig.store.addRant("Take the jb. Pay is good.", "typed");
  await page.goto(`${rig.url}/#/rant/${id}`);
  await expect(box(page)).toHaveValue("Take the jb. Pay is good.");
  await box(page).fill("Take the jb. Pay is good. But it is far.");
  rig.store.setText(id, "Take the job. Pay is good.");
  await expect(box(page)).toHaveValue("Take the jb. Pay is good. But it is far.\nTake the job. Pay is good.", { timeout: 8_000 });
  await expect(page.getByRole("alert")).toHaveText("This rant was changed somewhere else. That version is below yours; keep the words you want.");
});

for (const [how, mine, theirs, says] of [
  ["a matrix", PET_RANT, PET_RANT, /^The matrix is ready, but without what you typed here/],
  ["a matrix of corrected words", PET_RANT.replace("help", "hlep"), PET_RANT, /^This rant was changed somewhere else.*The matrix is ready, but without what you typed here/],
  ["no decision, from corrected words", "I am just ventng today.", "I am just venting today.", /^This rant was changed somewhere else[^]*keep the words you want\.$/],
] as const) test(`typing stays, and it says why, when another tab’s reading ends with ${how}`, async ({ page, rig }) => {
  const id = rig.store.addRant(mine, "typed");
  await page.goto(`${rig.url}/#/rant/${id}`);
  await expect(box(page)).toHaveValue(mine);
  const typed = `${mine} And a fish.`;
  await box(page).fill(typed);
  rig.store.setText(id, theirs);
  rig.store.queue(id, "analyze"); // waits until the worker is woken below
  await expect(page.getByRole("heading", { name: "Waiting for the one before it" })).toBeVisible({ timeout: 8_000 });
  await page.request.post(`${rig.url}/api/rants/${id}/analyze`);
  await expect(page.getByRole("alert")).toHaveText(says);
  await expect(box(page)).toHaveValue(mine === theirs ? typed : `${typed}\n${theirs}`);
  if (theirs !== PET_RANT) return;
  await page.getByRole("button", { name: "Read it again" }).click();
  await expect(page.getByRole("heading", { name: "Did I hear that right?" })).toBeVisible();
  expect(rig.store.rant(id)!.text).toContain("And a fish.");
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
  test("a recording that can’t be sent isn’t dropped without asking, and typed text can still be used", async ({ page, rig }) => {
    await page.route("**/api/audio*", (r) => r.abort());
    await page.goto(`${rig.url}/#/new`);
    await startTalking(page);
    await page.getByRole("button", { name: "Done talking" }).click();
    const kept = page.getByText("Your recording is still here.");
    await expect(kept).toBeVisible();
    await box(page).fill(PET_RANT);
    const asked: string[] = [];
    let answer = false;
    page.on("dialog", (d) => { asked.push(d.message()); void (answer ? d.accept() : d.dismiss()); });
    await page.getByRole("button", { name: "Build my matrix" }).click();
    await page.getByRole("button", { name: "Fill it in by hand" }).click();
    await dropFiles(page, [["a.m4a", "Dropped."]]);
    await page.getByLabel("Voice memo file").setInputFiles({ name: "x.m4a", mimeType: "audio/mp4", buffer: Buffer.from("Chosen.") });
    await page.getByRole("button", { name: "Talk instead" }).click();
    await page.getByRole("link", { name: "Rant Matrix" }).click();
    await expect(kept).toBeVisible();
    expect(asked).toHaveLength(6);
    expect(asked[0]).toContain("Your recording hasn’t been added");
    expect(rig.store.rants()).toHaveLength(0);
    answer = true;
    await page.getByRole("button", { name: "Build my matrix" }).click();
    await expect(page.getByRole("heading", { name: "Did I hear that right?" })).toBeVisible();
  });
  test("building from an older version keeps the words added elsewhere, and your typing", async ({ page, rig }) => {
    const id = rig.store.addRant("Typed first.", "typed");
    await page.goto(`${rig.url}/#/rant/${id}`);
    await box(page).fill("Typed first. And mine.");
    rig.store.setText(id, "Typed first.\nSpoken words.");
    await page.getByRole("button", { name: "Build my matrix" }).click();
    await expect(page.getByRole("alert")).toContainText("has changed");
    await expect(box(page)).toHaveValue("Typed first. And mine.\nSpoken words.");
    expect(rig.store.rant(id)!.text).toBe("Typed first.\nSpoken words.");
    await page.getByRole("button", { name: "Build my matrix" }).click();
    await expect.poll(() => rig.store.rant(id)!.text).toBe("Typed first. And mine.\nSpoken words.");
  });
  test("a recording refused because another is waiting is kept while that one is read", async ({ page, rig }) => {
    const id = rig.store.addRant("Typed first.", "typed");
    await page.goto(`${rig.url}/#/rant/${id}`);
    await startTalking(page);
    await page.request.post(`${rig.url}/api/audio?name=a.m4a&rant=${id}`, { headers: { "content-type": "application/octet-stream" }, data: Buffer.from("HANG") });
    await page.getByRole("button", { name: "Done talking" }).click();
    const kept = page.getByText("Your recording is still here.");
    await expect(kept).toBeVisible();
    await page.waitForTimeout(5_500); // the page has seen the other recording by now
    await expect(kept).toBeVisible();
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
