import { z } from "zod";

import type { Predicate, SessionState, Snapshot } from "../types.js";
import { testAll } from "../util/regex.js";

const Simple = [
  z.object({ type: z.literal("text"), match: z.string().describe("Text anywhere on the screen") }),
  z.object({
    type: z.literal("regex"),
    pattern: z.string().max(1000).describe("JavaScript regular expression"),
    flags: z.string().optional().describe('Like "i" or "m"'),
  }),
  z.object({
    type: z
      .literal("prompt")
      .describe("The cursor sits at a prompt that came after the last input"),
  }),
  z.object({
    type: z.literal("idle"),
    ms: z.number().int().min(1).max(3_600_000).describe("Nothing printed for this long"),
  }),
  z.object({ type: z.literal("exit").describe("The program ended") }),
] as const;

// Two levels are written out, because clients trip over schemas that refer to themselves.
const Inner = z.array(z.discriminatedUnion("type", [...Simple])).max(20);

export const PredicateSchema = z.discriminatedUnion("type", [
  ...Simple,
  z.object({ type: z.literal("any_of"), predicates: Inner.describe("One of these is enough") }),
  z.object({ type: z.literal("all_of"), predicates: Inner.describe("All of these together") }),
]);

function bufferText(snapshot: Snapshot): string {
  return snapshot.buffer.map((line) => line.text).join("\n");
}

// A program can print something that looks like a prompt on its way to something else, so
// it has to sit still for a moment to count.
const PROMPT_QUIET_MS = 50;

function evaluatePrompt(snapshot: Snapshot, state: SessionState, now: number): boolean {
  // Until something has been printed, the prompt on screen is the one that was typed at.
  if (!snapshot.atPrompt || !state.hasAnswered || state.lastDataAt === null) return false;
  return now - Date.parse(state.lastDataAt) >= PROMPT_QUIET_MS;
}

function evaluateIdle(predicate: { ms: number }, state: SessionState, now: number): boolean {
  if (state.lastDataAt === null) return false;
  return now - Date.parse(state.lastDataAt) >= predicate.ms;
}

export function evaluate(
  snapshot: Snapshot,
  predicate: Predicate,
  state: SessionState,
  now: number = Date.now(),
): boolean {
  switch (predicate.type) {
    case "text":
      return bufferText(snapshot).includes(predicate.match);
    case "regex":
      return testAll(predicate.pattern, predicate.flags, [bufferText(snapshot)])[0] === true;
    case "prompt":
      return evaluatePrompt(snapshot, state, now);
    case "idle":
      return evaluateIdle(predicate, state, now);
    case "exit":
      return state.exit !== null;
    case "any_of":
      return predicate.predicates.some((p) => evaluate(snapshot, p, state, now));
    case "all_of":
      return predicate.predicates.every((p) => evaluate(snapshot, p, state, now));
    default: {
      const exhaustive: never = predicate;
      throw new Error(`unhandled predicate: ${JSON.stringify(exhaustive)}`);
    }
  }
}
