// A business-rule failure the agent should explain to the user (e.g. slot taken, out of stock).
// `details` can carry alternatives so the LLM can suggest them.
export class BusinessError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.name = 'BusinessError';
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends BusinessError {
  constructor(errors) {
    super('INVALID_INPUT', `Invalid input: ${errors.join('; ')}`, { errors });
    this.name = 'ValidationError';
  }
}
