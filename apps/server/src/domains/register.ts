import { registerTools } from '../agent/core/tool-registry.js';
import { commonTools } from './common-tools/tools.js';
import { checkClinicAvailability, listDoctors } from './clinic/tools.js';
import { checkDeliveryAvailability, searchCatalog } from './florist/tools.js';

let done = false;

/** Registers every tool exactly once (safe to call repeatedly). */
export function registerAllTools(): void {
  if (done) return;
  registerTools(
    ...commonTools,
    listDoctors,
    checkClinicAvailability,
    searchCatalog,
    checkDeliveryAvailability,
  );
  done = true;
}
