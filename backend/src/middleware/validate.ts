import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';

/** Validates and replaces req.body with the parsed (typed, trimmed) value. */
export function validateBody(schema: ZodType): RequestHandler {
  return (req, _res, next) => {
    req.body = schema.parse(req.body); // ZodError → errorHandler → 400
    next();
  };
}
