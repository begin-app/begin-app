/**
 * Path of the realtime endpoint on the API. Mirrors REALTIME_PATH in @begin/validators
 * (a unit test keeps them equal); not imported so this server-only module stays free of
 * the shared schema package.
 */
export const REALTIME_PATH = '/api/v1/realtime';

/** Server-only configuration for the SSR web server (Node). */
export interface WebConfig {
  /** Origin of the Begin API (the Hono Worker), e.g. http://localhost:8787. */
  apiUrl: string;
  /**
   * WebSocket URL of the realtime endpoint, given to the browser. Defaults to the API origin
   * (ws/wss) + /api/v1/realtime. In production, set REALTIME_URL to the same origin the app
   * is served from (with /api/* routed to the Worker) so the session cookie is sent.
   */
  realtimeUrl: string;
}

let cached: WebConfig | undefined;

export function getWebConfig(): WebConfig {
  if (cached) return cached;
  const raw = process.env.API_URL?.trim() || 'http://localhost:8787';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`API_URL must be an absolute URL, received "${raw}"`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('API_URL must use http or https');
  }
  cached = { apiUrl: url.origin, realtimeUrl: realtimeUrlFrom(url) };
  return cached;
}

function realtimeUrlFrom(apiUrl: URL): string {
  const explicit = process.env.REALTIME_URL?.trim();
  if (explicit) {
    let url: URL;
    try {
      url = new URL(explicit);
    } catch {
      throw new Error(`REALTIME_URL must be an absolute URL, received "${explicit}"`);
    }
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') {
      throw new Error('REALTIME_URL must use ws or wss');
    }
    return url.toString();
  }
  const scheme = apiUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${apiUrl.host}${REALTIME_PATH}`;
}

/** Test hook: forget the cached configuration. */
export function resetWebConfig() {
  cached = undefined;
}
