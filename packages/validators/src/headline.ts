/**
 * The public one-line headline, e.g. `CSE · 2nd year · 3 h a week · Open to join`.
 * Availability and weekly hours live in it (there are no dedicated columns), so the web app
 * writes it and the discovery ranking on the server reads it with the same functions.
 */
export const AVAILABILITY = ['Open to join', 'Looking for co-founder', 'Just exploring'] as const;
export type Availability = (typeof AVAILABILITY)[number];

/** Availabilities that mean "wants to join a team": the "looking for teammates" filter. */
export const TEAMMATE_AVAILABILITY: readonly Availability[] = [
  'Open to join',
  'Looking for co-founder',
];

/** What a person shows in the one-line headline other students see in search results. */
export interface HeadlineParts {
  branch: string;
  year: string;
  hours: number | null;
  availability: Availability | null;
}

const SEPARATOR = ' · ';
const HOURS = /^(\d{1,2}) h a week$/i;
const YEAR = /^(.+) year$/i;

/**
 * Composes the public headline. Hidden fields (privacy settings) are left out, so they
 * really are not shared.
 */
export function composeHeadline(
  parts: HeadlineParts,
  privacy: { hideYear: boolean; hideBranch: boolean } = { hideYear: false, hideBranch: false },
): string | null {
  const out: string[] = [];
  const branch = parts.branch.trim();
  const year = parts.year.trim().replace(/\s*year$/i, '');
  if (branch && !privacy.hideBranch) out.push(branch.replaceAll(SEPARATOR.trim(), '-'));
  if (year && !privacy.hideYear) out.push(`${year} year`);
  if (parts.hours !== null && parts.hours > 0) out.push(`${parts.hours} h a week`);
  if (parts.availability) out.push(parts.availability);
  const text = out.join(SEPARATOR);
  return text ? text.slice(0, 120) : null;
}

export function parseHeadline(headline: string | null | undefined): HeadlineParts {
  const result: HeadlineParts = { branch: '', year: '', hours: null, availability: null };
  if (!headline) return result;
  const rest: string[] = [];
  for (const raw of headline.split('·')) {
    const part = raw.trim();
    if (!part) continue;
    const hours = HOURS.exec(part);
    const year = YEAR.exec(part);
    const availability = AVAILABILITY.find((a) => a.toLowerCase() === part.toLowerCase());
    if (hours?.[1]) result.hours = Number(hours[1]);
    else if (availability) result.availability = availability;
    else if (year?.[1] && !result.year) result.year = year[1];
    else rest.push(part);
  }
  result.branch = rest.join(', ');
  return result;
}
