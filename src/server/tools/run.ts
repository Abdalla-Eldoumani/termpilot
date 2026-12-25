import { z } from "zod";

import { PredicateSchema } from "../../predicates/matchers.js";
import type { Tool, ToolDeps } from "../registry.js";
import { CommandFields, jsonSchemaFor, MaxLines, TimeoutMs, textResponse } from "./helpers.js";
import { waitForPredicate } from "./wait_for.js";

const InputSchema = z.object({
  ...CommandFields,
  input: z.string().max(100_000).optional().describe("Text to type once it's running, then Enter"),
  wait_for: PredicateSchema.optional().describe("What to wait for before closing (default exit)"),
  timeout_ms: TimeoutMs.describe("How long to wait, up to an hour (default 60000)"),
  max_lines: MaxLines,
});

const DEFAULT_TIMEOUT_MS = 60_000;

export function makeRunTool(deps: ToolDeps): Tool {
  return {
    name: "terminal_run",
    description:
      "Run a program on this computer, as you. Opens a session, optionally types input, waits for a predicate, then closes. Default predicate is exit; default timeout is 60 seconds. Use this for fire-and-forget commands; for interactive multi-step flows use terminal_open with the granular tools instead. rows_left_out in the reply says how many rows didn't fit in max_lines.",
    annotations: { destructiveHint: true, openWorldHint: true },
    inputSchema: jsonSchemaFor(InputSchema),
    handler: async (input) => {
      const parsed = InputSchema.parse(input);
      const session = await deps.manager.open({
        command: parsed.command,
        args: parsed.args,
        cwd: parsed.cwd,
        env: parsed.env,
        cols: parsed.cols,
        rows: parsed.rows,
      });
      try {
        if (parsed.input !== undefined && parsed.input !== "") {
          session.write(`${parsed.input}\r`);
        }
        const predicate = parsed.wait_for ?? { type: "exit" };
        const timeoutMs = parsed.timeout_ms ?? DEFAULT_TIMEOUT_MS;
        const yaml = await waitForPredicate(session, predicate, timeoutMs, deps.config, {
          maxLines: parsed.max_lines,
        });
        return textResponse(yaml);
      } finally {
        await deps.manager.close(session.id);
      }
    },
  };
}
