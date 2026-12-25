import type { Availability } from '@begin/validators';
import { TEAMMATE_AVAILABILITY } from '@begin/validators';

/**
 * Relevance ranking. Each signal is a separate function returning a score in [0, 1], or
 * `null` when it says nothing for this viewer (for example shared interests when the
 * viewer listed none). The final score is the weighted mean of the signals that apply, so
 * changing a weight never needs a change to the search code.
 */
export interface RankingWeights {
  proximity: number;
  interests: number;
  skills: number;
  ventures: number;
  availability: number;
}

export const DEFAULT_WEIGHTS: RankingWeights = {
  proximity: 0.35,
  interests: 0.25,
  skills: 0.2,
  ventures: 0.15,
  availability: 0.05,
};

/**
 * Score for something the candidate has not filled in. Low enough that real matches always
 * rank higher, but not zero, so a short profile is not buried below clear mismatches.
 */
export const UNKNOWN_SCORE = 0.2;

export interface RankingViewer {
  skills: readonly string[];
  interests: readonly string[];
  /** Skills the viewer is looking for (an open call, "someone who designs"). */
  needSkills: readonly string[];
  hours: number | null;
  intent: Availability | null;
  /** The viewer leads a venture with open calls, so they are recruiting. */
  recruiting: boolean;
  radiusKm: number;
  /** Whether the viewer has any location to compare with. */
  hasLocation: boolean;
}

export interface RankingCandidate {
  userId: string;
  skills: readonly string[];
  interests: readonly string[];
  intent: Availability | null;
  hours: number | null;
  /** Approximate (bucketed) distance, never the exact one. */
  approxDistanceKm: number | null;
  sameCampus: boolean;
  sameLocality: boolean;
  sameCity: boolean;
  buildingVenture: boolean;
}

export interface Ranked<T extends RankingCandidate> {
  candidate: T;
  score: number;
  reasons: string[];
}

interface Signal {
  score: number | null;
  reasons: string[];
}

const norm = (s: string) => s.trim().toLowerCase();

export function proximitySignal(viewer: RankingViewer, c: RankingCandidate): Signal {
  if (!viewer.hasLocation) return { score: null, reasons: [] };
  const reasons: string[] = [];
  let area = 0;
  if (c.sameCampus) {
    area = 1;
    reasons.push('same_campus');
  } else if (c.sameLocality) {
    area = 0.8;
    reasons.push('same_locality');
  } else if (c.sameCity) {
    area = 0.5;
    reasons.push('same_city');
  }
  let distance = 0;
  if (c.approxDistanceKm !== null) {
    distance = Math.max(0, 1 - c.approxDistanceKm / Math.max(1, viewer.radiusKm));
    if (c.approxDistanceKm <= viewer.radiusKm) reasons.push('nearby');
  }
  const known = c.approxDistanceKm !== null || c.sameCampus || c.sameLocality || c.sameCity;
  return { score: known ? Math.max(area, distance) : UNKNOWN_SCORE, reasons };
}

export function interestsSignal(viewer: RankingViewer, c: RankingCandidate): Signal {
  if (viewer.interests.length === 0) return { score: null, reasons: [] };
  if (c.interests.length === 0) return { score: UNKNOWN_SCORE, reasons: [] };
  const mine = new Set(viewer.interests.map(norm));
  const shared = [...new Set(c.interests.map(norm))].filter((i) => mine.has(i));
  // Cosine similarity of the two sets: fair to people with long and short lists alike.
  const score = shared.length / Math.sqrt(mine.size * new Set(c.interests.map(norm)).size);
  return { score: Math.min(1, score), reasons: shared.slice(0, 2).map((i) => `interest:${i}`) };
}

/** "ui" matches "UI design" but not "arduino": needs match at the start of a word. */
function skillMatches(skill: string, need: string): boolean {
  const escaped = need.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}`, 'i').test(skill);
}

export function skillsSignal(viewer: RankingViewer, c: RankingCandidate): Signal {
  if (c.skills.length === 0) return { score: UNKNOWN_SCORE, reasons: [] };
  if (viewer.needSkills.length > 0) {
    const matched: string[] = [];
    let covered = 0;
    for (const need of viewer.needSkills) {
      const skill = c.skills.find((s) => skillMatches(s, need));
      if (skill) {
        covered += 1;
        if (!matched.includes(skill)) matched.push(skill);
      }
    }
    return {
      score: covered / viewer.needSkills.length,
      reasons: matched.slice(0, 2).map((s) => `skill:${norm(s)}`),
    };
  }
  // No stated need: complementary skills (ones the viewer does not have) make better teams.
  const mine = new Set(viewer.skills.map(norm));
  const fresh = [...new Set(c.skills.map(norm))].filter((s) => !mine.has(s));
  return {
    score: Math.min(1, fresh.length / 3),
    reasons: fresh.slice(0, 1).map((s) => `skill:${s}`),
  };
}

export function venturesSignal(viewer: RankingViewer, c: RankingCandidate): Signal {
  const seeking = viewer.intent !== null && TEAMMATE_AVAILABILITY.includes(viewer.intent);
  if (!viewer.recruiting && !seeking) return { score: null, reasons: [] };
  let score = 0;
  const reasons: string[] = [];
  if (viewer.recruiting) {
    if (c.intent === null) score = UNKNOWN_SCORE;
    else if (TEAMMATE_AVAILABILITY.includes(c.intent)) {
      score = 1;
      reasons.push(c.intent === 'Open to join' ? 'open_to_join' : 'looking_for_cofounder');
    } else score = 0.3;
  }
  if (seeking && c.buildingVenture) {
    score = 1;
    reasons.push('building_venture');
  }
  return { score, reasons };
}

const INTENT_SCORE: Record<Availability, number> = {
  'Open to join': 1,
  'Looking for co-founder': 0.9,
  'Just exploring': 0.4,
};

export function availabilitySignal(viewer: RankingViewer, c: RankingCandidate): Signal {
  const base = c.intent ? INTENT_SCORE[c.intent] : UNKNOWN_SCORE;
  if (viewer.hours === null || c.hours === null) return { score: base, reasons: [] };
  const fit = 1 - Math.min(1, Math.abs(viewer.hours - c.hours) / Math.max(viewer.hours, c.hours));
  return { score: base * (0.5 + 0.5 * fit), reasons: [] };
}

export function validateWeights(weights: RankingWeights): RankingWeights {
  const values = Object.values(weights);
  if (values.some((w) => !Number.isFinite(w) || w < 0) || values.every((w) => w === 0)) {
    throw new Error('Ranking weights must be non-negative numbers and not all zero');
  }
  return weights;
}

/** Scores one candidate. The result is rounded to 4 decimals and lies in [0, 1]. */
export function scoreCandidate(
  viewer: RankingViewer,
  candidate: RankingCandidate,
  weights: RankingWeights = DEFAULT_WEIGHTS,
): { score: number; reasons: string[] } {
  const signals: [number, Signal][] = [
    [weights.proximity, proximitySignal(viewer, candidate)],
    [weights.interests, interestsSignal(viewer, candidate)],
    [weights.skills, skillsSignal(viewer, candidate)],
    [weights.ventures, venturesSignal(viewer, candidate)],
    [weights.availability, availabilitySignal(viewer, candidate)],
  ];
  let total = 0;
  let weightSum = 0;
  const reasons: string[] = [];
  for (const [weight, signal] of signals) {
    if (signal.score === null || weight === 0) continue;
    total += weight * signal.score;
    weightSum += weight;
    reasons.push(...signal.reasons);
  }
  const score = weightSum === 0 ? 0 : total / weightSum;
  return { score: Math.round(score * 10_000) / 10_000, reasons: [...new Set(reasons)] };
}

/** Scores and orders candidates by relevance, highest first; duplicates are dropped. */
export function rankCandidates<T extends RankingCandidate>(
  viewer: RankingViewer,
  candidates: readonly T[],
  weights: RankingWeights = DEFAULT_WEIGHTS,
): Ranked<T>[] {
  validateWeights(weights);
  const seen = new Set<string>();
  const ranked: Ranked<T>[] = [];
  for (const candidate of candidates) {
    if (seen.has(candidate.userId)) continue;
    seen.add(candidate.userId);
    ranked.push({ candidate, ...scoreCandidate(viewer, candidate, weights) });
  }
  return ranked.sort(
    (a, b) => b.score - a.score || (a.candidate.userId < b.candidate.userId ? 1 : -1),
  );
}
