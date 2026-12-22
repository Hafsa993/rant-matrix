import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";

/**
 * Starts the bundled Ollama when nothing is answering at `url`, and stops only
 * the copy it started. It listens on this computer alone.
 */
export class LocalAi {
  private child: ChildProcess | null = null;
  constructor(private url: string, private command: string[]) {}

  private async up() {
    try { return (await fetch(`${this.url}/api/version`, { signal: AbortSignal.timeout(1_000) })).ok; } catch { return false; }
  }
  /** True once the AI answers. */
  async start(waitMs = 30_000): Promise<boolean> {
    if (await this.up()) return true;
    if (!existsSync(this.command.at(-1)!)) return false;
    const args = this.command.length > 1 ? this.command.slice(1) : ["serve"];
    const child = spawn(this.command[0]!, args, {
      stdio: "ignore", windowsHide: true,
      // The built-in graphics chip is off by default in Ollama, and is about 3x faster at reading.
      env: { ...process.env, OLLAMA_HOST: new URL(this.url).host, OLLAMA_IGPU_ENABLE: "1", OLLAMA_NO_CLOUD: "1" },
    });
    let ended = false;
    child.on("error", () => { ended = true; }).on("exit", () => { ended = true; });
    this.child = child;
    for (const end = Date.now() + waitMs; Date.now() < end && !ended; ) {
      if (await this.up()) return true;
      await new Promise((r) => setTimeout(r, 200));
    }
    this.stop();
    return false;
  }
  stop() {
    const pid = this.child?.pid;
    if (pid && this.child!.exitCode === null) {
      // On Windows the model runs in a child process that must be stopped too.
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
      else this.child!.kill();
    }
    this.child = null;
  }
}
