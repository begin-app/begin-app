import { z } from '@hono/zod-openapi';
import {
  connectionViewSchema,
  createConnectionSchema,
  listConnectionsQuerySchema,
} from '@begin/validators';
import { uuidParam } from '../../lib/openapi';

export const ConnectionSchema = connectionViewSchema.openapi('Connection');
export const CreateConnectionBodySchema = createConnectionSchema.openapi('CreateConnectionBody');
export const ListConnectionsQuery = listConnectionsQuerySchema;
export const ConnectionParamsSchema = z.object({ connectionId: uuidParam('connectionId') });
