import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { buildRegistry } from "../../src/server/registry.js";
import { setupTools } from "./helpers.js";

const ENTRY = fileURLToPath(new URL("../../src/index.ts", import.meta.url));

describe("the server process", () => {
  it("answers --version and stops", () => {
    const out = execFileSync(process.execPath, ["--import", "tsx", ENTRY, "--version"]);
    expect(out.toString()).toMatch(/^\d+\.\d+\.\d+/);
  });

  // One that ended but wasn't collected yet shows as Z.
  const isRunning = (pid: number): boolean => {
    try {
      return !execFileSync("ps", ["-o", "stat=", "-p", String(pid)])
        .toString()
        .startsWith("Z");
    } catch {
      return false;
    }
  };

  it.skipIf(process.platform === "win32")("ends what it started when the pipe closes", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", ENTRY],
      stderr: "ignore",
    });
    const client = new Client({ name: "tests", version: "0.0.1" });
    await client.connect(transport);
    const call = async (name: string, args: Record<string, unknown>) => {
      const { content } = await client.callTool({ name, arguments: args });
      return parse((content as [{ text: string }])[0].text);
    };

    const { session } = await call("terminal_open", { command: "bash", args: ["--norc", "-i"] });
    const type = (text: string) =>
      call("terminal_type", { session_id: session.id, text, submit: true });
    // One in the background ignores the hang-up that a closing terminal sends.
    await type("(trap '' HUP; exec sleep 300) & echo job=$!");
    const { buffer } = await call("terminal_wait_for", {
      session_id: session.id,
      predicate: { type: "regex", pattern: "job=\\d+" },
    });
    const text = buffer.map((line: { text: string }) => line.text).join("\n");
    const job = Number(text.match(/job=(\d+)/)?.[1]);
    expect(isRunning(job)).toBe(true);

    // Only the pipe. close() follows up with a signal, which hides a server that ignores it.
    (transport as unknown as { _process: { stdin: { end(): void } } })._process.stdin.end();
    await expect.poll(() => isRunning(job), { timeout: 15_000 }).toBe(false);
    expect(isRunning(session.pid)).toBe(false);
  });
});

describe("the tool list", () => {
  const tools = buildRegistry(setupTools());

  it("names no schema draft and explains every field", () => {
    expect(JSON.stringify(tools)).not.toContain("$schema");
    for (const tool of tools) {
      const { properties = {} } = tool.inputSchema as { properties?: object };
      for (const [name, field] of Object.entries(properties)) {
        expect(field, `${tool.name}.${name}`).toHaveProperty("description");
      }
    }
  });

  it("puts a limit on every number", async () => {
    for (const tool of tools) {
      const { properties = {} } = tool.inputSchema as { properties?: object };
      for (const [name, field] of Object.entries(properties)) {
        if (field.type !== "integer") continue;
        expect(field.maximum, `${tool.name}.${name}`).toBeLessThanOrEqual(3_600_000);
      }
    }
    const wide = setupTools().open.handler({ command: "sh", cols: 1_000_000 });
    await expect(wide).rejects.toThrow("cols");
  });
});
