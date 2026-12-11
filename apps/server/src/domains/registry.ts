import type { DomainDefinition, DomainId } from './types.js';
import { clinicDomain } from './clinic/definition.js';
import { floristDomain } from './florist/definition.js';

const domains = new Map<DomainId, DomainDefinition>([
  [clinicDomain.id, clinicDomain],
  [floristDomain.id, floristDomain],
]);

export function getDomain(id: DomainId): DomainDefinition {
  const d = domains.get(id);
  if (!d) throw new Error(`Unknown domain: ${id}`);
  return d;
}

export function listDomains(): DomainDefinition[] {
  return [...domains.values()];
}

export function isDomainId(v: unknown): v is DomainId {
  return typeof v === 'string' && domains.has(v as DomainId);
}
