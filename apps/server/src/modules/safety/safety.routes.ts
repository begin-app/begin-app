import { createRoute, z } from '@hono/zod-openapi';
import {
  createRouter,
  deletedSchema,
  envelope,
  errorResponses,
  jsonBody,
  jsonResponse,
} from '../../lib/openapi';
import * as controller from './safety.controller';
import {
  BlockBodySchema,
  BlockedUserParamsSchema,
  BlockResultSchema,
  BlockSchema,
  ReportBodySchema,
  ReportResultSchema,
} from './safety.schema';

const tags = ['Safety'];

export const listBlocksRoute = createRoute({
  method: 'get',
  path: '/blocks',
  tags,
  summary: 'People the caller has blocked',
  responses: {
    200: jsonResponse(envelope(z.array(BlockSchema)), 'Blocked people'),
    ...errorResponses(),
  },
});

export const blockRoute = createRoute({
  method: 'post',
  path: '/blocks',
  tags,
  summary: 'Block a person (idempotent); removes any connection between you',
  request: jsonBody(BlockBodySchema),
  responses: {
    200: jsonResponse(envelope(BlockResultSchema), 'Already blocked'),
    201: jsonResponse(envelope(BlockResultSchema), 'Blocked'),
    ...errorResponses(404),
  },
});

export const unblockRoute = createRoute({
  method: 'delete',
  path: '/blocks/{userId}',
  tags,
  summary: 'Unblock a person',
  request: { params: BlockedUserParamsSchema },
  responses: {
    200: jsonResponse(envelope(deletedSchema), 'Unblocked'),
    ...errorResponses(404),
  },
});

export const reportRoute = createRoute({
  method: 'post',
  path: '/reports',
  tags,
  summary: 'Report a person to moderators (reporting again updates your report)',
  request: jsonBody(ReportBodySchema),
  responses: {
    200: jsonResponse(envelope(ReportResultSchema), 'Report updated'),
    201: jsonResponse(envelope(ReportResultSchema), 'Report recorded'),
    ...errorResponses(404),
  },
});

export const safetyRouter = createRouter()
  .openapi(listBlocksRoute, controller.listBlocks)
  .openapi(blockRoute, controller.block)
  .openapi(unblockRoute, controller.unblock)
  .openapi(reportRoute, controller.report);
