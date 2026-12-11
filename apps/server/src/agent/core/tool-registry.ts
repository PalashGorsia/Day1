import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import type { Stage } from '@booking/shared';
import type { ConversationState } from '../../models/index.js';
import type { DomainDefinition, DomainId } from '../../domains/types.js';
import type { AvailabilityService } from '../../services/availability.service.js';
import type { BookingService } from '../../services/booking.service.js';
import type { CatalogService } from '../../services/catalog.service.js';

export interface Services {
  availability: AvailabilityService;
  catalog: CatalogService;
  booking: BookingService;
}

export interface ToolContext {
  conv: ConversationState;
  domain: DomainDefinition | null;
  services: Services;
  /** Today's date in the business timezone (YYYY-MM-DD). */
  today: string;
  tz: string;
  now: Date;
  /** Set by confirm_and_book when a booking is created in this turn. */
  bookingRef?: string;
}

/** Thrown by handlers to return a structured, model-recoverable error. */
export class ToolError extends Error {
  constructor(
    public code: string,
    message: string,
    public hint?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export interface ToolDef<I extends z.ZodTypeAny = z.ZodTypeAny> {
  name: string;
  description: string;
  input: I;
  /** Stages in which the model may call this tool. */
  stages: Stage[] | 'any';
  /** Domains this tool belongs to; 'any' = also available when no domain is active. */
  domains: DomainId[] | 'any';
  /** Override the JSON schema (e.g. generated from the active domain's fields). */
  parameters?: (domain: DomainDefinition | null) => Record<string, unknown>;
  timeoutMs?: number;
  handler: (args: z.infer<I>, ctx: ToolContext) => Promise<Record<string, unknown>>;
}

/** Typed at the definition site (handler args are inferred from `input`), erased for the registry. */
export function defineTool<I extends z.ZodTypeAny>(def: ToolDef<I>): ToolDef {
  return def as unknown as ToolDef;
}

const registry = new Map<string, ToolDef>();

export function registerTools(...defs: ToolDef[]): void {
  for (const d of defs) {
    if (registry.has(d.name)) throw new Error(`Duplicate tool: ${d.name}`);
    registry.set(d.name, d);
  }
}

export function getTool(name: string): ToolDef | undefined {
  return registry.get(name);
}

export function isToolAllowed(tool: ToolDef, stage: Stage, domain: DomainDefinition | null): boolean {
  const stageOk = tool.stages === 'any' || tool.stages.includes(stage);
  const domainOk =
    tool.domains === 'any' ? true : domain !== null && tool.domains.includes(domain.id);
  // 'any'-domain tools are available in the general (no domain) mode as well.
  return stageOk && domainOk;
}

/** Tools the model may see right now. */
export function toolsFor(stage: Stage, domain: DomainDefinition | null): ToolDef[] {
  return [...registry.values()].filter((t) => isToolAllowed(t, stage, domain));
}

export function toToolSpec(tool: ToolDef, domain: DomainDefinition | null) {
  const parameters = tool.parameters
    ? tool.parameters(domain)
    : (zodToJsonSchema(tool.input, { $refStrategy: 'none', target: 'jsonSchema7' }) as Record<string, unknown>);
  delete parameters.$schema;
  return { name: tool.name, description: tool.description, parameters };
}

/** Test helper. */
export function __resetRegistryForTests(): void {
  registry.clear();
}
