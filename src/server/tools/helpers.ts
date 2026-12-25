import { z } from "zod";

import type { Config } from "../../config/env.js";
import type { SessionManager } from "../../pty/manager.js";
import type { Session } from "../../pty/session.js";
import { buildSnapshot, serializeSnapshotYaml } from "../../render/snapshot.js";
import type { ToolResponse } from "../registry.js";

// Kept without its "$schema" line, because some clients turn a tool down for naming a draft.
export function jsonSchemaFor(schema: z.ZodType): object {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { io: "input" });
  return rest;
}

// The same fields, with the same limits, for every tool that starts or sizes a terminal.
const cols = z.number().int().min(1).max(500);
const rows = z.number().int().min(1).max(200);

export const SessionId = z
  .string()
  .describe("The session's id, from terminal_open or terminal_list");
export const SizeFields = {
  cols: cols.describe("Width in characters (1-500)"),
  rows: rows.describe("Height in rows (1-200)"),
};
export const CommandFields = {
  command: z.string().min(1).describe("The program only. Put its arguments in args."),
  args: z.array(z.string()).optional().describe('Its arguments, one per item, like ["-la", "src"]'),
  cwd: z
    .string()
    .optional()
    .describe("Folder to start in, inside the workspace. Defaults to the workspace root"),
  env: z
    .record(z.string(), z.string())
    .optional()
    .describe("Environment variables to set, on top of the few that are passed on"),
  cols: cols.optional().describe("Width in characters (1-500, default 80)"),
  rows: rows.optional().describe("Height in rows (1-200, default 24)"),
};
export const MaxLines = z
  .number()
  .int()
  .min(1)
  .max(5000)
  .optional()
  .describe("Most rows to return. The newest ones are kept (1-5000, default 200)");
export const TimeoutMs = z.number().int().min(1).max(3_600_000).optional();

export function textResponse(text: string): ToolResponse {
  return { content: [{ type: "text", text }] };
}

export function imageResponse(data: string, mimeType: string): ToolResponse {
  return { content: [{ type: "image", data, mimeType }] };
}

export function getSessionOrThrow(manager: SessionManager, id: string): Session {
  const session = manager.get(id);
  if (!session) {
    throw new Error(`session not found: ${id}`);
  }
  return session;
}

export interface SnapshotRenderOptions {
  includeStyles?: boolean | undefined;
  maxLines?: number | undefined;
  sinceLast?: boolean | undefined;
}

export function snapshotYaml(
  session: Session,
  config: Config,
  options: SnapshotRenderOptions = {},
): string {
  const snapshot = buildSnapshot(session, {
    ...options,
    defaultPromptRegex: config.defaultPromptRegex,
  });
  return serializeSnapshotYaml(snapshot);
}
