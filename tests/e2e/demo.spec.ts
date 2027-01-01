import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator } from "@playwright/test";
import { expect, test } from "./fixture.ts";

// Records the README's demo from the built-in example:  DEMO=docs/demo.gif npx playwright test demo
const file = process.env.DEMO;
test.skip(!file, "only for recording the demo");

const FPS = 12;

test("demo", async ({ page, rig }, info) => {
  test.setTimeout(120_000);
  // Short enough to leave out the inbox folder on the home page, which names whoever is recording.
  await page.setViewportSize({ width: 1280, height: 740 });
  const frames = info.outputPath("frames");
  mkdirSync(frames, { recursive: true });
  let count = 0;
  const film = async (seconds: number) => {
    for (let i = 0; i < seconds * FPS; i++) writeFileSync(join(frames, `${String(count++).padStart(4, "0")}.png`), await page.screenshot());
  };
  // Screenshots leave out the mouse pointer, so the page gets one of its own.
  let at = { x: 900, y: 620 };
  const pointer = () => page.evaluate(({ x, y }) => {
    const dot = document.getElementById("pointer") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "pointer" }));
    Object.assign(dot.style, { position: "fixed", left: `${x - 11}px`, top: `${y - 11}px`, width: "22px", height: "22px", borderRadius: "50%", background: "rgb(16 33 58 / .35)", border: "2px solid white", zIndex: "99", pointerEvents: "none" });
  }, at);
  const glide = async (x: number, y: number) => {
    const from = at;
    for (let i = 1; i <= 7; i++) {
      const t = (1 - Math.cos((Math.PI * i) / 7)) / 2;
      at = { x: from.x + (x - from.x) * t, y: from.y + (y - from.y) * t };
      await page.mouse.move(at.x, at.y);
      await pointer();
      await film(1 / FPS);
    }
  };
  const click = async (target: Locator) => {
    const box = (await target.boundingBox())!;
    await glide(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.click(at.x, at.y);
  };
  const slide = async (name: string, values: number[]) => {
    const slider = page.getByLabel(`Weight of ${name}`);
    const box = (await slider.boundingBox())!;
    const [min, max] = await slider.evaluate((x: HTMLInputElement) => [Number(x.min), Number(x.max)]);
    const place = (v: number) => box.x + 11 + ((v - min!) / (max! - min!)) * (box.width - 22);
    await glide(place(Number(await slider.inputValue())), box.y + box.height / 2);
    for (const v of values) {
      at = { ...at, x: place(v) };
      await slider.fill(String(v));
      await pointer();
      await film(0.25);
    }
  };

  await page.goto(rig.url);
  const example = page.getByRole("button", { name: "See an example" });
  await example.waitFor();
  await pointer();
  await film(1.5);
  await click(example);
  await expect(page.getByRole("heading", { name: "Too close to call" })).toBeVisible();
  await pointer();
  await film(2);
  await slide("Pay", [7, 6, 5, 4, 3]);
  await film(1.8);
  await slide("Pay", [4, 5, 6, 7, 8, 9, 10]);
  await film(1.8);
  await click(page.getByRole("button", { name: "Why: Pay", exact: true }));
  await page.getByRole("button", { name: "Back to the matrix" }).waitFor();
  await film(3);

  execFileSync(resolve("tools/ffmpeg.exe"), ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(frames, "%04d.png"),
    "-vf", "scale=960:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle", file!]);
});
