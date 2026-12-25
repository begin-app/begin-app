import { describe, expect, it } from 'vitest';
import {
  availabilitySignal,
  DEFAULT_WEIGHTS,
  interestsSignal,
  proximitySignal,
  rankCandidates,
  scoreCandidate,
  skillsSignal,
  UNKNOWN_SCORE,
  validateWeights,
  venturesSignal,
  type RankingCandidate,
  type RankingViewer,
} from '../../src/modules/discovery/ranking';

const viewer = (over: Partial<RankingViewer> = {}): RankingViewer => ({
  skills: ['react'],
  interests: ['film', 'hostel life'],
  needSkills: [],
  hours: null,
  intent: null,
  recruiting: false,
  radiusKm: 10,
  hasLocation: true,
  ...over,
});

const person = (userId: string, over: Partial<RankingCandidate> = {}): RankingCandidate => ({
  userId,
  skills: [],
  interests: [],
  intent: null,
  hours: null,
  approxDistanceKm: null,
  sameCampus: false,
  sameLocality: false,
  sameCity: false,
  buildingVenture: false,
  ...over,
});

describe('weights', () => {
  it('default to the product weights and sum to 1', () => {
    expect(DEFAULT_WEIGHTS).toEqual({
      proximity: 0.35,
      interests: 0.25,
      skills: 0.2,
      ventures: 0.15,
      availability: 0.05,
    });
    const sum = Object.values<number>({ ...DEFAULT_WEIGHTS }).reduce((a, b) => a + b, 0);
    expect(sum).toBeCloseTo(1, 10);
  });

  it('reject negative, non-finite or all-zero weights', () => {
    expect(() => validateWeights({ ...DEFAULT_WEIGHTS, skills: -1 })).toThrow();
    expect(() => validateWeights({ ...DEFAULT_WEIGHTS, skills: Number.NaN })).toThrow();
    expect(() =>
      validateWeights({ proximity: 0, interests: 0, skills: 0, ventures: 0, availability: 0 }),
    ).toThrow();
  });

  it('change the order without touching the search code', () => {
    const near = person('near', { approxDistanceKm: 1 });
    const fan = person('fan', { approxDistanceKm: 9, interests: ['film', 'hostel life'] });
    const byDistance = rankCandidates(viewer(), [fan, near], {
      ...DEFAULT_WEIGHTS,
      proximity: 1,
      interests: 0,
    });
    const byInterest = rankCandidates(viewer(), [fan, near], {
      ...DEFAULT_WEIGHTS,
      proximity: 0,
      interests: 1,
    });
    expect(byDistance[0]?.candidate.userId).toBe('near');
    expect(byInterest[0]?.candidate.userId).toBe('fan');
  });
});

describe('signals', () => {
  it('proximity prefers campus over locality over city, and closer over farther', () => {
    const v = viewer();
    expect(proximitySignal(v, person('a', { sameCampus: true })).score).toBe(1);
    expect(proximitySignal(v, person('a', { sameLocality: true })).score).toBe(0.8);
    expect(proximitySignal(v, person('a', { sameCity: true })).score).toBe(0.5);
    const close = proximitySignal(v, person('a', { approxDistanceKm: 1 })).score ?? 0;
    const far = proximitySignal(v, person('a', { approxDistanceKm: 8 })).score ?? 0;
    expect(close).toBeGreaterThan(far);
    expect(proximitySignal(v, person('a', { approxDistanceKm: 50 })).score).toBe(0);
    expect(proximitySignal(viewer({ hasLocation: false }), person('a')).score).toBeNull();
    expect(proximitySignal(v, person('a')).score).toBe(UNKNOWN_SCORE);
  });

  it('interests use cosine similarity and are skipped when the viewer has none', () => {
    expect(
      interestsSignal(viewer(), person('a', { interests: ['Film', 'hostel life'] })).score,
    ).toBe(1);
    const half = interestsSignal(viewer(), person('a', { interests: ['film', 'chess'] }));
    expect(half.score).toBeCloseTo(0.5, 5);
    expect(half.reasons).toEqual(['interest:film']);
    expect(
      interestsSignal(viewer({ interests: [] }), person('a', { interests: ['x'] })).score,
    ).toBeNull();
    expect(interestsSignal(viewer(), person('a')).score).toBe(UNKNOWN_SCORE);
  });

  it('skills match a stated need at word starts, else reward complementary skills', () => {
    const need = viewer({ needSkills: ['design', 'ui'] });
    const designer = skillsSignal(need, person('a', { skills: ['UI design', 'figma'] }));
    expect(designer.score).toBe(1);
    expect(designer.reasons).toContain('skill:ui design');
    expect(skillsSignal(need, person('a', { skills: ['arduino'] })).score).toBe(0);
    expect(skillsSignal(viewer(), person('a', { skills: ['react'] })).score).toBe(0);
    expect(skillsSignal(viewer(), person('a', { skills: ['go', 'rust', 'sql'] })).score).toBe(1);
    expect(skillsSignal(need, person('a')).score).toBe(UNKNOWN_SCORE);
  });

  it('ventures match recruiters with people who want to join, and the other way round', () => {
    const recruiter = viewer({ recruiting: true });
    expect(venturesSignal(recruiter, person('a', { intent: 'Open to join' })).score).toBe(1);
    expect(venturesSignal(recruiter, person('a', { intent: 'Just exploring' })).score).toBe(0.3);
    expect(venturesSignal(recruiter, person('a')).score).toBe(UNKNOWN_SCORE);
    const joiner = viewer({ intent: 'Open to join' });
    expect(venturesSignal(joiner, person('a', { buildingVenture: true })).score).toBe(1);
    expect(venturesSignal(joiner, person('a')).score).toBe(0);
    expect(venturesSignal(viewer(), person('a', { buildingVenture: true })).score).toBeNull();
  });

  it('availability combines intent with how close the weekly hours are', () => {
    expect(availabilitySignal(viewer(), person('a', { intent: 'Open to join' })).score).toBe(1);
    const exact = availabilitySignal(
      viewer({ hours: 4 }),
      person('a', { intent: 'Open to join', hours: 4 }),
    );
    const off = availabilitySignal(
      viewer({ hours: 4 }),
      person('a', { intent: 'Open to join', hours: 12 }),
    );
    expect(exact.score).toBe(1);
    expect(off.score).toBeLessThan(1);
    expect(availabilitySignal(viewer(), person('a')).score).toBe(UNKNOWN_SCORE);
  });
});

describe('scoreCandidate and rankCandidates', () => {
  it('normalises to [0, 1] over the signals that apply', () => {
    const best = scoreCandidate(
      viewer({ needSkills: ['design'], recruiting: true }),
      person('a', {
        sameCampus: true,
        interests: ['film', 'hostel life'],
        skills: ['design'],
        intent: 'Open to join',
      }),
    );
    expect(best.score).toBe(1);
    const worst = scoreCandidate(
      viewer({ needSkills: ['design'] }),
      person('b', {
        approxDistanceKm: 99,
        interests: ['chess'],
        skills: ['law'],
        intent: 'Just exploring',
      }),
    );
    expect(worst.score).toBeGreaterThanOrEqual(0);
    expect(worst.score).toBeLessThan(0.1);
  });

  it('ranks a sparse profile below real matches but above clear mismatches', () => {
    const v = viewer({ needSkills: ['design'] });
    const ranked = rankCandidates(v, [
      person('mismatch', {
        approxDistanceKm: 9,
        interests: ['chess'],
        skills: ['law'],
        intent: 'Just exploring',
      }),
      person('sparse'),
      person('match', {
        approxDistanceKm: 1,
        interests: ['film'],
        skills: ['design'],
        intent: 'Open to join',
      }),
    ]);
    expect(ranked.map((r) => r.candidate.userId)).toEqual(['match', 'sparse', 'mismatch']);
  });

  it('drops duplicates and orders ties deterministically', () => {
    const ranked = rankCandidates(viewer(), [person('b'), person('a'), person('b')]);
    expect(ranked.map((r) => r.candidate.userId)).toEqual(['b', 'a']);
  });

  it('collects the reasons shown on cards', () => {
    const { reasons } = scoreCandidate(
      viewer({ needSkills: ['figma'], recruiting: true }),
      person('a', {
        sameCampus: true,
        interests: ['film'],
        skills: ['figma'],
        intent: 'Open to join',
      }),
    );
    expect(reasons).toEqual(
      expect.arrayContaining(['same_campus', 'interest:film', 'skill:figma', 'open_to_join']),
    );
  });
});
