import { getCurrentTaskInput } from '@langchain/langgraph';
import { z } from 'zod';
import type { TravelStateType } from '../agents/agentState';

/**
 * Inside a tool executed by LangGraph's ToolNode, getCurrentTaskInput()
 * returns the graph state that was passed to the tools node. Tools use it to
 * read trusted data (requirements, real offer prices) instead of relying on
 * values the LLM might have mistyped or invented.
 */
export function readAgentState(): TravelStateType | null {
  try {
    return getCurrentTaskInput<TravelStateType>();
  } catch {
    return null; // called outside a graph (e.g. unit tests)
  }
}

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .describe('Date in YYYY-MM-DD format');

/** Factory (not a shared instance): zod v4 metadata on a shared schema would leak between fields. */
export const iataCode = (description: string) =>
  z
    .string()
    .regex(/^[A-Za-z]{3}$/, 'Must be a 3-letter IATA code')
    .describe(description)
    .transform((s) => s.toUpperCase());

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Tools return JSON strings: that is what the LLM reads as the observation. */
export const toJson = (value: unknown) => JSON.stringify(value);

export function toolError(provider: string, message: string) {
  return toJson({ status: 'error', source: 'unavailable', provider, message, fetchedAt: new Date().toISOString() });
}
