import { z } from '@hono/zod-openapi';
import {
  blockUserSchema,
  blockViewSchema,
  reportUserSchema,
  userIdSchema,
} from '@begin/validators';

export const BlockSchema = blockViewSchema.openapi('BlockedPerson');
export const BlockBodySchema = blockUserSchema.openapi('BlockUserBody');
export const ReportBodySchema = reportUserSchema.openapi('ReportUserBody');
export const BlockedUserParamsSchema = z.object({
  userId: userIdSchema.openapi({ param: { name: 'userId', in: 'path' } }),
});
export const BlockResultSchema = z
  .object({ userId: z.string(), blocked: z.literal(true) })
  .openapi('BlockResult');
export const ReportResultSchema = z
  .object({ userId: z.string(), reported: z.literal(true) })
  .openapi('ReportResult');
