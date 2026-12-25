import type { ContentfulStatusCode } from 'hono/utils/http-status';

export const ERROR_CODES = [
  'UNAUTHORIZED',
  'FORBIDDEN',
  'VALIDATION_ERROR',
  'RESOURCE_NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'INTERNAL_SERVER_ERROR',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ErrorDetail {
  path: string;
  message: string;
}

/** An error that is safe to show to API clients. Anything else becomes a generic 500. */
export class AppError extends Error {
  constructor(
    public readonly code: ErrorCode,
    message: string,
    public readonly status: ContentfulStatusCode,
    public readonly details?: ErrorDetail[],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const unauthorized = (message = 'Authentication required') =>
  new AppError('UNAUTHORIZED', message, 401);

export const forbidden = (message = 'You do not have permission to perform this action') =>
  new AppError('FORBIDDEN', message, 403);

export const notFound = (resource: string) =>
  new AppError('RESOURCE_NOT_FOUND', `${resource} not found`, 404);

export const conflict = (message: string) => new AppError('CONFLICT', message, 409);

export const validationError = (message: string, details?: ErrorDetail[]) =>
  new AppError('VALIDATION_ERROR', message, 400, details);

export const rateLimited = (message = 'Too many requests, please try again later') =>
  new AppError('RATE_LIMITED', message, 429);

/**
 * libSQL reports constraint violations as SQLITE_CONSTRAINT_* codes. Walk the cause chain
 * (Drizzle wraps driver errors) and return the constraint kind, if any.
 */
export function getConstraintViolation(error: unknown): 'unique' | 'foreign_key' | null {
  let current: unknown = error;
  for (let depth = 0; current && depth < 5; depth++) {
    if (typeof current === 'object') {
      const code = 'code' in current ? String(current.code) : '';
      const message = 'message' in current ? String(current.message) : '';
      if (
        code.includes('CONSTRAINT_UNIQUE') ||
        code.includes('CONSTRAINT_PRIMARYKEY') ||
        message.includes('UNIQUE constraint failed')
      ) {
        return 'unique';
      }
      if (code.includes('CONSTRAINT_FOREIGNKEY') || message.includes('FOREIGN KEY constraint')) {
        return 'foreign_key';
      }
      current = 'cause' in current ? current.cause : undefined;
    } else {
      break;
    }
  }
  return null;
}

/** Runs a write and converts a unique-constraint violation into a 409 with a safe message. */
export async function withUniqueConflict<T>(message: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (getConstraintViolation(error) === 'unique') throw conflict(message);
    throw error;
  }
}

/** Throws the error matching a denied permission decision. */
export function assertAllowed(
  decision: { allowed: true } | { allowed: false; reason: string; kind: 'forbidden' | 'conflict' },
): void {
  if (decision.allowed) return;
  throw decision.kind === 'conflict' ? conflict(decision.reason) : forbidden(decision.reason);
}

/**
 * A log-safe description of an error: its class and any driver error code along the cause
 * chain. Never the message: database errors quote the failed SQL with its parameters, which
 * can include message text or other personal data.
 */
export function describeForLog(error: unknown): { error: string; code?: string } {
  const name = error instanceof Error ? error.name : typeof error;
  let current: unknown = error;
  for (let depth = 0; current && typeof current === 'object' && depth < 5; depth++) {
    if ('code' in current && typeof current.code === 'string')
      return { error: name, code: current.code };
    current = 'cause' in current ? current.cause : undefined;
  }
  return { error: name };
}
