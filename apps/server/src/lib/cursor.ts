import { validationError } from './errors';

/**
 * Keyset pagination cursor: a position in a list ordered by `(at DESC, id DESC)`.
 * Encoded as base64url JSON so clients treat it as opaque. Decoding validates the shape,
 * so a tampered cursor is a 400, never a query on attacker-chosen values of the wrong type.
 */
export interface Cursor {
  at: number;
  id: string;
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value: string): string {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '='));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

export function encodeCursor(cursor: Cursor): string {
  return toBase64Url(JSON.stringify([cursor.at, cursor.id]));
}

export function decodeCursor(value: string): Cursor {
  try {
    const parsed: unknown = JSON.parse(fromBase64Url(value));
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === 'number' &&
      Number.isSafeInteger(parsed[0]) &&
      typeof parsed[1] === 'string' &&
      parsed[1].length > 0 &&
      parsed[1].length <= 64
    ) {
      return { at: parsed[0], id: parsed[1] };
    }
  } catch {
    // Fall through to the validation error below: the cursor is not ours.
  }
  throw validationError('Invalid cursor', [{ path: 'cursor', message: 'Invalid cursor' }]);
}

/**
 * Splits a `limit + 1` result into the page and the cursor for the next one.
 * `key` returns the ordering position of a row.
 */
export function toCursorPage<T>(rows: T[], limit: number, key: (row: T) => Cursor): CursorPage<T> {
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return {
    items,
    nextCursor: rows.length > limit && last ? encodeCursor(key(last)) : null,
  };
}
