import type { RealtimeBackend } from './types';

/**
 * Used when the app is created without a realtime backend. Upgrades get 503 and publishing
 * fails loudly (the caller logs it), so a missing binding is visible, never silent.
 */
export const unconfiguredRealtime: RealtimeBackend = {
  accept() {
    return Promise.resolve(
      Response.json(
        {
          success: false,
          error: { code: 'INTERNAL_SERVER_ERROR', message: 'Realtime messaging is not configured' },
        },
        { status: 503 },
      ),
    );
  },
  publish() {
    return Promise.reject(new Error('Realtime backend is not configured'));
  },
};
