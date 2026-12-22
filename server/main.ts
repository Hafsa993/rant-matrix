import { existsSync } from "node:fs";
import { join } from "node:path";
import { buildApp } from "./app.ts";
import { defaultModel } from "./ollama.ts";
import { serveScreens } from "./static.ts";
import { Store } from "./store.ts";

const root = join(import.meta.dirname, "..");
const port = Number(process.env.PORT ?? 4317);
const store = new Store(process.env.RANT_DB ?? join(root, "data", "rants.db"));
const { app } = buildApp({ store, model: defaultModel, ports: [port, 5173] });
if (existsSync(join(root, "dist"))) serveScreens(app, join(root, "dist"));

for (const s of ["SIGINT", "SIGTERM"] as const) process.once(s, () => void app.close().then(() => process.exit(0)));
await app.listen({ host: "127.0.0.1", port });
console.log(`Rant Matrix is running at http://127.0.0.1:${port}`);
