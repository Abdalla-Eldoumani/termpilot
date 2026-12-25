// Runs the cases that are easy to get wrong 40 times each and counts how many came back right.
// node scripts/reliability.mjs [path to another build's dist/index.js]
import os from "node:os";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { parse } from "yaml";

const RUNS = 40;
const TOGETHER = 4;
const server = process.argv[2] ?? fileURLToPath(new URL("../dist/index.js", import.meta.url));

const client = new Client({ name: "reliability", version: "0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [server] }));

async function call(name, args) {
  const { content } = await client.callTool({ name, arguments: args });
  return content[0].text.startsWith("session:") ? parse(content[0].text) : content[0].text;
}
const rowsOf = (reply) => reply.buffer.map((line) => line.text).filter((text) => text.trim() !== "");
const lastRow = async (script) =>
  rowsOf(await call("terminal_run", { command: "sh", args: ["-c", script] })).at(-1);

async function inShell(use) {
  const env = { PS1: "$ " };
  const { session } = await call("terminal_open", { command: "bash", args: ["--norc", "-i"], env });
  const session_id = session.id;
  const type = (text) => call("terminal_type", { session_id, text, submit: true });
  const prompt = () =>
    call("terminal_wait_for", { session_id, predicate: { type: "prompt" }, timeout_ms: 10_000 });
  try {
    await new Promise((resolve) => setTimeout(resolve, 500));
    return await use({ session_id, type, prompt });
  } finally {
    await call("terminal_close", { session_id, signal: "SIGKILL" });
  }
}

async function sleepsFirst({ type, prompt }) {
  const start = performance.now();
  await type("sleep 1");
  await prompt();
  return performance.now() - start >= 1000;
}

const cases = {
  "the last line of a 152-line report": async () =>
    (await lastRow("for i in $(seq 151); do echo test $i ok; done; echo 1 of 151 failed")) ===
    "1 of 151 failed",
  "the last of 3,000 lines": async () => (await lastRow("seq 3000")) === "3000",
  "a prompt wait sent right after sleep 1": () => inShell(sleepsFirst),
  "the same, with a line ending in > above it": () =>
    inShell(async (shell) => {
      await shell.type("echo '#include <stdio.h>'");
      await new Promise((resolve) => setTimeout(resolve, 200));
      return sleepsFirst(shell);
    }),
  "the size after a resize": () =>
    inShell(async ({ session_id }) => {
      const { session } = await call("terminal_resize", { session_id, cols: 132, rows: 50 });
      return session.cols === 132 && session.rows === 50;
    }),
};

const { version } = client.getServerVersion();
console.log(`termpilot ${version}, ${os.cpus()[0].model} x${os.cpus().length}, node ${process.version}`);
for (const [name, run] of Object.entries(cases)) {
  let right = 0;
  let started = 0;
  const worker = async () => {
    while (started++ < RUNS) {
      if (await run().catch(() => false)) right++;
    }
  };
  await Promise.all(Array.from({ length: TOGETHER }, worker));
  console.log(`${String(right).padStart(3)} of ${RUNS}  ${name}`);
}
await client.close();
