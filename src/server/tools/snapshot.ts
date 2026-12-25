import { z } from "zod";

import type { Tool, ToolDeps } from "../registry.js";
import {
  getSessionOrThrow,
  jsonSchemaFor,
  MaxLines,
  SessionId,
  snapshotYaml,
  textResponse,
} from "./helpers.js";

const InputSchema = z.object({
  session_id: SessionId,
  include_styles: z.boolean().optional().describe("Add colours, bold and the like for each row"),
  max_lines: MaxLines,
  since_last: z
    .boolean()
    .optional()
    .describe("Start at the first row that changed since the last snapshot"),
});

export function makeSnapshotTool(deps: ToolDeps): Tool {
  return {
    name: "terminal_snapshot",
    description:
      "Capture the current screen state as YAML with stable line refs. Use this after every state-changing call (type, press, resize) to observe what the terminal looks like. Pass since_last: true to start at the first row that changed since the last snapshot. A row keeps its ref for as long as it's in the history.",
    annotations: { readOnlyHint: true },
    inputSchema: jsonSchemaFor(InputSchema),
    handler: async (input) => {
      const parsed = InputSchema.parse(input);
      const session = getSessionOrThrow(deps.manager, parsed.session_id);
      const yaml = snapshotYaml(session, deps.config, {
        includeStyles: parsed.include_styles,
        maxLines: parsed.max_lines,
        sinceLast: parsed.since_last,
      });
      session.markSnapshot();
      return textResponse(yaml);
    },
  };
}
