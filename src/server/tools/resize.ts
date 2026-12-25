import { z } from "zod";

import type { Tool, ToolDeps } from "../registry.js";
import {
  getSessionOrThrow,
  jsonSchemaFor,
  SessionId,
  SizeFields,
  snapshotYaml,
  textResponse,
} from "./helpers.js";

const InputSchema = z.object({
  session_id: SessionId,
  ...SizeFields,
});

export function makeResizeTool(deps: ToolDeps): Tool {
  return {
    name: "terminal_resize",
    description:
      "Change the dimensions of a session's terminal. Sends SIGWINCH to the foreground process. Returns an updated snapshot.",
    inputSchema: jsonSchemaFor(InputSchema),
    handler: async (input) => {
      const parsed = InputSchema.parse(input);
      const session = getSessionOrThrow(deps.manager, parsed.session_id);
      session.resize(parsed.cols, parsed.rows);
      return textResponse(snapshotYaml(session, deps.config));
    },
  };
}
