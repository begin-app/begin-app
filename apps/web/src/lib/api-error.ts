import type { ClientResponse } from '@begin/api';

/** Error codes the Begin API returns in its error envelope (see docs/api.md). */
export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'RESOURCE_NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'INTERNAL_SERVER_ERROR'
  | 'NETWORK_ERROR'
  | 'UNKNOWN';

export interface ApiErrorDetail {
  path: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    public readonly code: ApiErrorCode,
    message: string,
    public readonly status: number,
    public readonly details: ApiErrorDetail[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }

  get isNotFound() {
    return this.code === 'RESOURCE_NOT_FOUND';
  }

  get isConflict() {
    return this.code === 'CONFLICT';
  }

  get isUnauthorized() {
    return this.code === 'UNAUTHORIZED';
  }
}

/**
 * Raised when the design calls for something the backend does not offer yet. UI that reaches
 * one shows an honest explanation instead of pretending the action worked.
 */
export class MissingApiError extends Error {
  constructor(public readonly capability: string) {
    super(`${capability} isn't available on this server yet.`);
    this.name = 'MissingApiError';
  }
}

type BodyOf<R> = R extends ClientResponse<infer B, infer _S, infer _F> ? B : never;
type SuccessBody<R> = Extract<BodyOf<R>, { success: true }>;
export type DataOf<R> = SuccessBody<R> extends { data: infer D } ? D : never;
export type MetaOf<R> = SuccessBody<R> extends { meta: infer M } ? M : never;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const KNOWN_CODES = new Set<string>([
  'VALIDATION_ERROR',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'RESOURCE_NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'INTERNAL_SERVER_ERROR',
]);

export function toApiError(status: number, body: unknown): ApiError {
  if (isRecord(body) && isRecord(body.error)) {
    const { code, message, details } = body.error;
    const safeCode = typeof code === 'string' && KNOWN_CODES.has(code) ? code : 'UNKNOWN';
    return new ApiError(
      safeCode as ApiErrorCode,
      typeof message === 'string' ? message : 'Something went wrong',
      status,
      Array.isArray(details)
        ? details.filter(
            (d): d is ApiErrorDetail =>
              isRecord(d) && typeof d.path === 'string' && typeof d.message === 'string',
          )
        : [],
    );
  }
  return new ApiError(
    status >= 500 ? 'INTERNAL_SERVER_ERROR' : 'UNKNOWN',
    'Something went wrong',
    status,
  );
}

async function readEnvelope(res: ClientResponse<unknown>): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok || !isRecord(body) || body.success !== true) {
    throw toApiError(res.status, body);
  }
  return body;
}

/** Resolves a Hono RPC call to its envelope `data`, or throws an {@link ApiError}. */
export async function unwrap<R extends ClientResponse<unknown>>(
  call: Promise<R>,
): Promise<DataOf<R>> {
  const res = await guardNetwork(call);
  const body = await readEnvelope(res);
  return body.data as DataOf<R>;
}

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/** Like {@link unwrap} for paginated endpoints: returns the items and pagination meta. */
export async function unwrapPage<R extends ClientResponse<unknown>>(
  call: Promise<R>,
): Promise<{ items: DataOf<R>; meta: PageMeta }> {
  const res = await guardNetwork(call);
  const body = await readEnvelope(res);
  return { items: body.data as DataOf<R>, meta: body.meta as PageMeta };
}

/** Like {@link unwrap} for keyset-paginated endpoints: the items and the next cursor. */
export async function unwrapCursorPage<R extends ClientResponse<unknown>>(
  call: Promise<R>,
): Promise<{ items: DataOf<R>; nextCursor: string | null }> {
  const res = await guardNetwork(call);
  const body = await readEnvelope(res);
  const meta = isRecord(body.meta) ? body.meta : {};
  return {
    items: body.data as DataOf<R>,
    nextCursor: typeof meta.nextCursor === 'string' ? meta.nextCursor : null,
  };
}

/** A success envelope's data together with its typed meta (for lists with extra meta). */
export async function unwrapWithMeta<R extends ClientResponse<unknown>>(
  call: Promise<R>,
): Promise<{ data: DataOf<R>; meta: MetaOf<R> }> {
  const res = await guardNetwork(call);
  const body = await readEnvelope(res);
  return { data: body.data as DataOf<R>, meta: body.meta as MetaOf<R> };
}

async function guardNetwork<R>(call: Promise<R>): Promise<R> {
  try {
    return await call;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('NETWORK_ERROR', 'Could not reach Begin. Check your connection.', 0);
  }
}

/** A sentence for people, never a stack trace. */
export function describeError(error: unknown): string {
  if (error instanceof MissingApiError) return error.message;
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'VALIDATION_ERROR':
        return error.details[0]?.message ?? 'Some details need another look.';
      case 'UNAUTHORIZED':
        return 'Your session ended. Log in again.';
      case 'FORBIDDEN':
        return "You don't have permission to do that.";
      case 'RESOURCE_NOT_FOUND':
        return "We couldn't find that. It may have been removed.";
      case 'CONFLICT':
        return error.message;
      case 'RATE_LIMITED':
        return 'Too many tries. Wait a minute and try again.';
      case 'NETWORK_ERROR':
        return error.message;
      default:
        return 'Something went wrong on our side. Try again.';
    }
  }
  return 'Something went wrong. Try again.';
}
