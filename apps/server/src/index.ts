import { createApp } from './app';
import type { Env } from './config/env';
import { durableObjectRealtime } from './realtime/worker/backend';

export { RealtimeHubObject } from './realtime/worker/durable-object';

const app = createApp({ createRealtime: (env) => durableObjectRealtime(env) });

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
