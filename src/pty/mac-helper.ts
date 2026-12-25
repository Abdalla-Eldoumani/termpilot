import { chmodSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import * as logger from "../util/logger.js";

// node-pty 1.1.0 ships the program it starts terminals with on a Mac, but without
// permission to run it.
export function makeHelperRunnable(): void {
  if (process.platform !== "darwin") return;
  const pkg = dirname(createRequire(import.meta.url).resolve("node-pty/package.json"));
  const helper = join(pkg, "prebuilds", `darwin-${process.arch}`, "spawn-helper");
  try {
    chmodSync(helper, 0o755);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn(`can't make node-pty's helper runnable, try: sudo chmod 755 ${helper}`, {
      message,
    });
  }
}
