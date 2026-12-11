// Tool Registry: environment-agnostic container for tools.
// A tool is: { name, description, inputSchema, execute(args, ctx), requiresConfirmation?, preview?(args, ctx) }
//  - execute    performs the operation via the backend layer and returns a JSON-serialisable result.
//  - requiresConfirmation + preview: state-changing tools. preview() validates everything a real
//    execution would (without committing) and returns a summary that the user must confirm.
import { validate } from './schema.js';
import { ValidationError } from './errors.js';

export class ToolRegistry {
  constructor(tools = []) {
    this.tools = new Map();
    tools.forEach((t) => this.register(t));
  }

  register(tool) {
    for (const field of ['name', 'description', 'inputSchema', 'execute']) {
      if (!tool[field]) throw new Error(`Tool is missing "${field}"`);
    }
    if (tool.requiresConfirmation && typeof tool.preview !== 'function') {
      throw new Error(`Tool ${tool.name} requires confirmation but has no preview()`);
    }
    if (this.tools.has(tool.name)) throw new Error(`Duplicate tool ${tool.name}`);
    this.tools.set(tool.name, tool);
    return this;
  }

  get(name) {
    return this.tools.get(name);
  }

  list() {
    return [...this.tools.values()];
  }

  /** Tool definitions in the shape the LLM layer sends to the model (stable order => cache-friendly). */
  definitions() {
    return this.list().map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema }));
  }

  /** Validate input against the tool's schema; throws ValidationError. */
  validateInput(name, args) {
    const tool = this.get(name);
    const errors = validate(tool.inputSchema, args ?? {});
    if (errors.length) throw new ValidationError(errors);
  }
}
