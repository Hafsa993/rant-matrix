import { createServer, type AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { test as base } from "@playwright/test";
import { buildApp } from "../../server/app.ts";
import { serveScreens } from "../../server/static.ts";
import { Store } from "../../server/store.ts";
import { fakeOllama, isSafety } from "../fakeOllama.ts";
import { fakeVoice } from "../fakeVoice.ts";
import { answers } from "../script.ts";

const freePort = () => new Promise<number>((done) => {
  const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); });
});

export interface Rig { url: string; store: Store; inbox: string; ai: { asleep: boolean; hold: boolean; broken: boolean; ponder: boolean } }

/** Each test gets its own app, empty database and fake AI. Any browser error fails the test. */
export const test = base.extend<{ rig: Rig; allowErrors: boolean }>({
  allowErrors: [false, { option: true }],
  rig: async ({ page, allowErrors }, use) => {
    const ai = { asleep: false, hold: false, broken: false, ponder: false };
    const fake = await fakeOllama((call) => ai.ponder && !isSafety(call) ? (res) => { res.write(`${JSON.stringify({ message: { content: "", thinking: "They love the team. " } })}\n`); } : ai.hold ? () => {} : ai.broken ? "not json" : answers(call), () => ai.asleep);
    const store = new Store(":memory:");
    const v = fakeVoice();
    const port = await freePort();
    const { app } = buildApp({ store, model: { ...fake.config, idleMs: 60_000 }, ports: [port], voice: v.voice, audioDir: join(v.dir, "audio"), inboxDir: join(v.dir, "inbox"), inboxSettleMs: 100 });
    serveScreens(app, resolve(".e2e-dist"));
    await app.listen({ host: "127.0.0.1", port });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
    await use({ url: `http://127.0.0.1:${port}`, store, ai, inbox: join(v.dir, "inbox") });
    await app.close();
    await fake.close();
    v.clean();
    if (!allowErrors) base.expect(errors).toEqual([]);
  },
});
export { expect } from "@playwright/test";
