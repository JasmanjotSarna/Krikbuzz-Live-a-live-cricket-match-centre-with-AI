import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { logger } from './logger.js';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly details?: unknown;
  public readonly retryAfterSeconds?: number;

  constructor(
    statusCode: number,
    message: string,
    options?: { details?: unknown; retryAfterSeconds?: number }
  ) {
    super(message);
    this.statusCode = statusCode;
    this.details = options?.details;
    this.retryAfterSeconds = options?.retryAfterSeconds;
  }
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    if (err.retryAfterSeconds !== undefined) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
    }
    return res.status(err.statusCode).json({
      error: err.message,
      ...(err.details ? { details: err.details } : {}),
    });
  }

  if (err instanceof ZodError) {
    return res.status(400).json({
      error: 'Validation failed',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }

  const pgErr = err as { code?: string; message?: string };
  if (pgErr?.code === '23505') {
    return res.status(409).json({ error: 'Duplicate resource' });
  }

  logger.error('Unhandled error', {
    path: req.path,
    method: req.method,
    error: err instanceof Error ? err.message : String(err),
  });

  return res.status(500).json({ error: 'Internal server error' });
}
