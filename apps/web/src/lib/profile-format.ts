import type { HeadlineParts } from '@begin/validators';
import { readFields, splitList, writeFields } from './text-fields';

// The headline format is shared with the server, whose discovery ranking reads availability
// and weekly hours from it.
export {
  AVAILABILITY,
  composeHeadline,
  parseHeadline,
  type Availability,
  type HeadlineParts,
} from '@begin/validators';

const BIO_KEYS = ['Looking for'] as const;

export function composeBio(about: string, lookingFor: string[]): string | null {
  const text = writeFields(about, { 'Looking for': lookingFor.join(', ') }, BIO_KEYS);
  return text ? text.slice(0, 2000) : null;
}

export function parseBio(bio: string | null | undefined): { about: string; lookingFor: string[] } {
  const { body, fields } = readFields(bio, BIO_KEYS);
  return { about: body, lookingFor: splitList(fields['Looking for']) };
}

/** "cse, Galotias University" — the academic line under a name. */
export function academicLine(
  parts: Pick<HeadlineParts, 'branch' | 'year'>,
  college?: string | null,
) {
  const year = parts.year ? `${parts.year} year` : '';
  return [parts.branch, year, college ?? ''].filter(Boolean).join(', ');
}

export function hoursLabel(hours: number | null, style: 'short' | 'long' = 'short'): string | null {
  if (hours === null || hours <= 0) return null;
  if (style === 'long') return `${hours} ${hours === 1 ? 'hour' : 'hours'} a week`;
  return `${hours} h a week`;
}
