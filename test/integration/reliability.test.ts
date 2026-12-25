import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";

import { isWindows, setupTools, type ToolBundle, textOf } from "./helpers.js";

interface Reply {
  session: { id: string; cols: number; rows: number };
  buffer: Array<{ ref: string; text: string }>;
  rows_left_out: number;
}

const rowsOf = (reply: Reply) => reply.buffer.map((line) => line.text);

describe.skipIf(isWindows)("what comes back", () => {
  let tools: ToolBundle;
  beforeEach(() => {
    tools = setupTools({ TERMPILOT_MAX_SESSIONS: "2" });
  });
  afterEach(() => tools.cleanup());

  const call = async (tool: keyof ToolBundle, input: object): Promise<Reply> => {
    const { handler } = tools[tool] as ToolBundle["run"];
    return parse(textOf(await handler(input)));
  };
  const openShell = async () => {
    const env = { PS1: "$ " };
    const { session } = await call("open", { command: "bash", args: ["--norc", "-i"], env });
    await call("waitFor", { session_id: session.id, predicate: { type: "prompt" } });
    return session.id;
  };
  const type = (session_id: string, text: string) =>
    tools.type.handler({ session_id, text, submit: true });

  it("keeps the last line of a report, every time", async () => {
    const script = "for i in $(seq 151); do echo test $i ok; done; echo 1 of 151 failed";
    for (let run = 0; run < 40; run++) {
      const reply = await call("run", { command: "sh", args: ["-c", script] });
      expect(rowsOf(reply).at(-1), `run ${run}`).toBe("1 of 151 failed");
    }
  }, 60_000);

  it("says how many rows it left out", async () => {
    const reply = await call("run", { command: "seq", args: ["500"], max_lines: 20 });
    expect(rowsOf(reply)[0]).toBe("481");
    expect(reply.rows_left_out).toBe(480);
  });

  it("waits for the prompt after the command and not the one before it", async () => {
    const session_id = await openShell();
    await type(session_id, "echo '#include <stdio.h>'");
    const start = Date.now();
    await type(session_id, "sleep 1");
    await call("waitFor", { session_id, predicate: { type: "prompt" } });
    expect(Date.now() - start).toBeGreaterThanOrEqual(1000);
  });

  it("returns only what is new with since_last, under the same refs", async () => {
    const session_id = await openShell();
    await call("snapshot", { session_id });
    await type(session_id, "echo one; echo two");
    await call("waitFor", { session_id, predicate: { type: "prompt" } });

    const fresh = await call("snapshot", { session_id, since_last: true });
    expect(rowsOf(fresh)).toEqual(["$ echo one; echo two", "one", "two", "$ "]);
    const whole = await call("snapshot", { session_id });
    expect(whole.buffer.slice(-4)).toEqual(fresh.buffer);
    expect((await call("snapshot", { session_id, since_last: true })).buffer).toEqual([]);
  });

  it("answers with an error when a prompt pattern never finishes", async () => {
    const script = "sleep 0.5; echo aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!; sleep 5";
    const args = ["-c", script];
    const { session } = await call("open", { command: "sh", args, prompt_regex: "^(a+)+$" });
    const waiting = call("waitFor", { session_id: session.id, predicate: { type: "exit" } });
    await expect(waiting).rejects.toThrow("takes too long");
  });

  it("reports the size it was changed to", async () => {
    const session_id = await openShell();
    const { session } = await call("resize", { session_id, cols: 132, rows: 50 });
    expect([session.cols, session.rows]).toEqual([132, 50]);
  });

  it("gives a finished session's place to the next one", async () => {
    for (let i = 0; i < 4; i++) {
      const { session } = await call("open", { command: "true" });
      const predicate = { type: "exit" };
      await call("waitFor", { session_id: session.id, predicate });
    }
    expect(tools.manager.size()).toBe(2);
  });
});
