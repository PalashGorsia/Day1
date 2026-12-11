// Runtime Context registry. Every sub-folder with an index.js exporting an environment
// definition is discovered automatically — adding a new business needs no core changes.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ToolRegistry } from '../core/toolRegistry.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const REQUIRED = ['id', 'businessName', 'capability', 'assistantName', 'description', 'instructions', 'tools', 'setupSchema', 'seed'];

export async function loadEnvironments({ only } = {}) {
  const dirs = fs.readdirSync(here, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(here, d.name, 'index.js')))
    .map((d) => d.name)
    .sort();

  const envs = new Map();
  for (const dir of dirs) {
    const mod = (await import(pathToFileURL(path.join(here, dir, 'index.js')).href)).default;
    for (const field of REQUIRED) if (!mod[field]) throw new Error(`Environment "${dir}" is missing "${field}"`);
    if (only && !only.includes(mod.id)) continue;
    envs.set(mod.id, { ...mod, registry: new ToolRegistry(mod.tools) });
  }
  return envs;
}

/** Create tables and seed demo data for each environment (idempotent). */
export function prepareEnvironments(envs, db, clock, { reset = false } = {}) {
  for (const env of envs.values()) {
    env.setupSchema(db);
    env.seed(db, clock, { reset });
  }
}
