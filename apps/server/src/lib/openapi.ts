import { OpenAPIHono, z } from '@hono/zod-openapi';
import type { PageMeta } from './pagination';
import type { AppEnv } from './context';
import { ERROR_CODES, type ErrorDetail } from './errors';

export function formatZodIssues(issues: readonly z.core.$ZodIssue[]): ErrorDetail[] {
  return issues.map((issue) => ({
    path: issue.path.map(String).join('.') || '(root)',
    message: issue.message,
  }));
}

/** Router factory: request validation failures become VALIDATION_ERROR responses. */
export function createRouter() {
  return new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(
          {
            success: false as const,
            error: {
              code: 'VALIDATION_ERROR' as const,
              message: 'Request validation failed',
              details: formatZodIssues(result.error.issues),
            },
          },
          400,
        );
      }
      return undefined;
    },
  });
}

export const ErrorResponseSchema = z
  .object({
    success: z.literal(false),
    error: z.object({
      code: z.enum(ERROR_CODES),
      message: z.string(),
      details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
    }),
  })
  .openapi('ErrorResponse');

export const PageMetaSchema = z
  .object({
    page: z.number().int(),
    pageSize: z.number().int(),
    total: z.number().int(),
    totalPages: z.number().int(),
  })
  .openapi('PageMeta');

export const envelope = <T extends z.ZodType>(data: T) =>
  z.object({ success: z.literal(true), data, meta: z.null() });

export const pagedEnvelope = <T extends z.ZodType>(item: T) =>
  z.object({ success: z.literal(true), data: z.array(item), meta: PageMetaSchema });

export const CursorMetaSchema = z
  .object({ nextCursor: z.string().nullable() })
  .openapi('CursorMeta');

/** Keyset-paginated list: pass `meta.nextCursor` back as `cursor` for the next page. */
export const cursorEnvelope = <T extends z.ZodType>(item: T) =>
  z.object({ success: z.literal(true), data: z.array(item), meta: CursorMetaSchema });

export const cursorPaged = <T>(page: { items: T[]; nextCursor: string | null }) => ({
  success: true as const,
  data: page.items,
  meta: { nextCursor: page.nextCursor },
});

export const ok = <T>(data: T) => ({ success: true as const, data, meta: null });

export const paged = <T>(page: { items: T[]; meta: PageMeta }) => ({
  success: true as const,
  data: page.items,
  meta: page.meta,
});

export const jsonBody = <T extends z.ZodType>(schema: T) => ({
  body: { content: { 'application/json': { schema } }, required: true },
});

export const jsonResponse = <T extends z.ZodType>(schema: T, description: string) => ({
  content: { 'application/json': { schema } },
  description,
});

const errorDescriptions = {
  400: 'Validation error',
  401: 'Authentication required',
  403: 'Forbidden',
  404: 'Resource not found',
  409: 'Conflict',
  429: 'Rate limited',
} as const;
type ErrorStatus = keyof typeof errorDescriptions;

/** Documents error responses for a route. Errors are thrown, never returned by handlers. */
export function errorResponses<S extends ErrorStatus>(...statuses: S[]) {
  const all = [...new Set<ErrorStatus>([400, 401, ...statuses])];
  return Object.fromEntries(
    all.map((s) => [s, jsonResponse(ErrorResponseSchema, errorDescriptions[s])]),
  ) as Record<400 | 401 | S, ReturnType<typeof jsonResponse<typeof ErrorResponseSchema>>>;
}

export const deletedSchema = z.object({ deleted: z.literal(true) });
export const deleted = () => ok({ deleted: true as const });

/** Path parameter helper: `params({ projectId: idSchema })`. */
export const uuidParam = (name: string) =>
  z
    .uuid()
    .openapi({ param: { name, in: 'path' }, example: '3f6c1c9e-2f1e-4b8a-9d55-0b8f8a0a9b1a' });
