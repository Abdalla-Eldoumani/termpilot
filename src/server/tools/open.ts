import { z } from "zod";

import type { Tool, ToolDeps } from "../registry.js";
import { CommandFields, jsonSchemaFor, snapshotYaml, textResponse } from "./helpers.js";

const InputSchema = z.object({
  ...CommandFields,
  name: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe("Id for the session, instead of a random one"),
  prompt_regex: z
    .string()
    .max(500)
    .optional()
    .describe(
      "What this program's prompt looks like. The default matches rows ending in $, %, > or #",
    ),
});

export function makeOpenTool(deps: ToolDeps): Tool {
  return {
    name: "terminal_open",
    description:
      "Start a program in a new terminal on this computer. It runs as you, with your files and your network. Use this to start an interactive program (shell, REPL, debugger) when you will send multiple inputs and observe results between them. Returns the session id and an initial snapshot.",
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
        name: parsed.name,
        promptRegex: parsed.prompt_regex,
      });
      return textResponse(snapshotYaml(session, deps.config));
    },
  };
}
