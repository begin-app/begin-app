import type { ClientResponse } from '@begin/api';
import { describe, expect, it } from 'vitest';
import {
  ApiError,
  describeError,
  MissingApiError,
  toApiError,
  unwrap,
  unwrapPage,
} from '~/lib/api-error';

function response(status: number, body: unknown): Promise<ClientResponse<unknown>> {
  const res = new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  return Promise.resolve(res as unknown as ClientResponse<unknown>);
}

describe('api errors', () => {
  it('reads the error envelope', () => {
    const err = toApiError(422, {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid',
        details: [{ path: 'name', message: 'Too long' }, { bad: true }],
      },
    });
    expect(err).toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 422,
      details: [{ path: 'name', message: 'Too long' }],
    });
    expect(toApiError(400, { error: { code: 'WHAT', message: 3 } })).toMatchObject({
      code: 'UNKNOWN',
      message: 'Something went wrong',
    });
    expect(toApiError(503, 'nope').code).toBe('INTERNAL_SERVER_ERROR');
    expect(toApiError(400, null).code).toBe('UNKNOWN');
  });

  it('exposes status helpers', () => {
    expect(new ApiError('RESOURCE_NOT_FOUND', 'x', 404).isNotFound).toBe(true);
    expect(new ApiError('CONFLICT', 'x', 409).isConflict).toBe(true);
    expect(new ApiError('UNAUTHORIZED', 'x', 401).isUnauthorized).toBe(true);
  });

  it('unwraps success envelopes and pages', async () => {
    await expect(unwrap(response(200, { success: true, data: { id: 1 } }))).resolves.toEqual({
      id: 1,
    });
    await expect(
      unwrapPage(
        response(200, {
          success: true,
          data: [1],
          meta: { page: 1, pageSize: 1, total: 1, totalPages: 1 },
        }),
      ),
    ).resolves.toEqual({ items: [1], meta: { page: 1, pageSize: 1, total: 1, totalPages: 1 } });
  });

  it('throws ApiError for failures, bad JSON and network errors', async () => {
    await expect(
      unwrap(
        response(404, { success: false, error: { code: 'RESOURCE_NOT_FOUND', message: 'Gone' } }),
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_FOUND' });
    await expect(unwrap(response(200, '<html>'))).rejects.toBeInstanceOf(ApiError);
    await expect(unwrap(Promise.reject(new TypeError('fetch failed')))).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      status: 0,
    });
    const original = new ApiError('FORBIDDEN', 'no', 403);
    await expect(unwrap(Promise.reject(original))).rejects.toBe(original);
  });

  it('describes every error as a sentence', () => {
    const d = (
      code: ConstructorParameters<typeof ApiError>[0],
      details: { path: string; message: string }[] = [],
    ) => describeError(new ApiError(code, 'Server says', 400, details));
    expect(d('VALIDATION_ERROR', [{ path: 'a', message: 'Name is too long' }])).toBe(
      'Name is too long',
    );
    expect(d('VALIDATION_ERROR')).toBe('Some details need another look.');
    expect(d('UNAUTHORIZED')).toMatch(/session ended/);
    expect(d('FORBIDDEN')).toMatch(/permission/);
    expect(d('RESOURCE_NOT_FOUND')).toMatch(/couldn't find/);
    expect(d('CONFLICT')).toBe('Server says');
    expect(d('RATE_LIMITED')).toMatch(/Too many/);
    expect(d('NETWORK_ERROR')).toBe('Server says');
    expect(d('INTERNAL_SERVER_ERROR')).toMatch(/our side/);
    expect(describeError(new Error('stack'))).toBe('Something went wrong. Try again.');
  });

  it('says honestly when the backend has no endpoint for something', () => {
    const error = new MissingApiError('Sending invoices');
    expect(describeError(error)).toBe("Sending invoices isn't available on this server yet.");
  });
});

describe('invite code errors', () => {
  it('reads a wrong or expired code as one sentence', async () => {
    const { inviteCodeError } = await import('~/features/requests/api');
    const sentence = "That code doesn't match an open invite. Check it, or ask for a new one.";
    expect(
      inviteCodeError(
        new ApiError('VALIDATION_ERROR', 'Too small: expected string to have >=32 characters', 400),
      ),
    ).toBe(sentence);
    expect(inviteCodeError(new ApiError('RESOURCE_NOT_FOUND', 'Invitation not found', 404))).toBe(
      sentence,
    );
    expect(inviteCodeError(new ApiError('RATE_LIMITED', 'x', 429))).toMatch(/Too many/);
  });
});
