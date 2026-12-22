import { build } from "vite";
export default async () => { await build({ configFile: "vite.config.ts", logLevel: "error", build: { outDir: "../.e2e-dist" } }); };
