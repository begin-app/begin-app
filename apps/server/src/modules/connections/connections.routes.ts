import { createRoute } from '@hono/zod-openapi';
import {
  createRouter,
  cursorEnvelope,
  deletedSchema,
  envelope,
  errorResponses,
  jsonBody,
  jsonResponse,
} from '../../lib/openapi';
import * as controller from './connections.controller';
import {
  ConnectionParamsSchema,
  ConnectionSchema,
  CreateConnectionBodySchema,
  ListConnectionsQuery,
} from './connections.schema';

const tags = ['Connections'];

export const listConnectionsRoute = createRoute({
  method: 'get',
  path: '/connections',
  tags,
  summary: 'Your connections (status=accepted) or requests (status=pending), newest first',
  request: { query: ListConnectionsQuery },
  responses: {
    200: jsonResponse(cursorEnvelope(ConnectionSchema), 'Connections'),
    ...errorResponses(),
  },
});

export const requestConnectionRoute = createRoute({
  method: 'post',
  path: '/connections',
  tags,
  summary: 'Ask to connect with a person (asking someone who asked you connects you both)',
  request: jsonBody(CreateConnectionBodySchema),
  responses: {
    200: jsonResponse(envelope(ConnectionSchema), 'Existing request or connection'),
    201: jsonResponse(envelope(ConnectionSchema), 'Request sent'),
    ...errorResponses(404, 409),
  },
});

export const acceptConnectionRoute = createRoute({
  method: 'post',
  path: '/connections/{connectionId}/accept',
  tags,
  summary: 'Accept a request sent to you',
  request: { params: ConnectionParamsSchema },
  responses: {
    200: jsonResponse(envelope(ConnectionSchema), 'Connected'),
    ...errorResponses(404),
  },
});

export const declineConnectionRoute = createRoute({
  method: 'post',
  path: '/connections/{connectionId}/decline',
  tags,
  summary: 'Decline a request sent to you (the sender is not told)',
  request: { params: ConnectionParamsSchema },
  responses: {
    200: jsonResponse(envelope(ConnectionSchema), 'Declined'),
    ...errorResponses(404, 409),
  },
});

export const removeConnectionRoute = createRoute({
  method: 'delete',
  path: '/connections/{connectionId}',
  tags,
  summary: 'Withdraw a request you sent, or remove a connection',
  request: { params: ConnectionParamsSchema },
  responses: {
    200: jsonResponse(envelope(deletedSchema), 'Removed'),
    ...errorResponses(404),
  },
});

export const connectionsRouter = createRouter()
  .openapi(listConnectionsRoute, controller.list)
  .openapi(requestConnectionRoute, controller.request)
  .openapi(acceptConnectionRoute, controller.accept)
  .openapi(declineConnectionRoute, controller.decline)
  .openapi(removeConnectionRoute, controller.remove);
