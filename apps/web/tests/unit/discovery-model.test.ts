import { describe, expect, it, vi } from 'vitest';
import { countryOptions } from '~/features/people/LocationDialog';
import {
  discoverQuery,
  distanceLabel,
  locationSummary,
  reasonsLine,
  setupNeeded,
  toMatch,
  type DiscoverParams,
} from '~/features/people/discovery';
import {
  GEO_MESSAGES,
  GeoFailure,
  readPosition,
  statusForErrorCode,
} from '~/features/people/geolocation';
import { ApiError } from '~/lib/api-error';
import type { DiscoveredPerson, MyLocation } from '~/types/api';

const base: DiscoverParams = {
  scope: 'auto',
  radiusKm: null,
  skills: [],
  interests: [],
  needSkills: [],
  hours: null,
  teammates: false,
  ventures: false,
  sort: 'relevance',
};

function discovered(over: Partial<DiscoveredPerson> = {}): DiscoveredPerson {
  return {
    userId: 'u1',
    username: 'dev_patel',
    name: 'Dev Patel',
    image: null,
    headline: 'Design · 3rd year',
    skills: ['figma'],
    interests: ['film'],
    areaLabel: 'Koramangala',
    approxDistanceKm: 2,
    intent: null,
    hoursPerWeek: null,
    buildingVenture: false,
    score: 0.6,
    reasons: [],
    connection: 'none',
    ...over,
  };
}

function location(over: Partial<MyLocation> = {}): MyLocation {
  return {
    countryCode: null,
    region: null,
    city: null,
    locality: null,
    campus: null,
    coordinates: null,
    coordinatesUpdatedAt: null,
    stale: false,
    changesRemainingToday: 10,
    updatedAt: null,
    ...over,
  };
}

describe('discoverQuery', () => {
  it('sends only what is set, and lets the server pick the scope on auto', () => {
    expect(discoverQuery(base)).toEqual({ limit: '20', sort: 'relevance' });
  });

  it('normalises and de-duplicates lists and maps toggles onto query flags', () => {
    expect(
      discoverQuery(
        {
          ...base,
          scope: 'nearby',
          radiusKm: 5,
          skills: [' Figma ', 'figma', 'React'],
          interests: ['Film'],
          needSkills: ['node', ''],
          hours: 10,
          teammates: true,
          ventures: true,
          sort: 'distance',
        },
        10,
      ),
    ).toEqual({
      limit: '10',
      sort: 'distance',
      scope: 'nearby',
      radiusKm: '5',
      skills: 'figma,react',
      interests: 'film',
      needSkills: 'node',
      hours: '10',
      intent: 'teammates',
      ventures: 'true',
    });
  });
});

describe('distance and reasons', () => {
  it('only ever shows approximate distances', () => {
    expect(distanceLabel(null)).toBeNull();
    expect(distanceLabel(0)).toBe('Under 1 km away');
    expect(distanceLabel(15)).toBe('About 15 km away');
  });

  it('builds one readable line from the server reasons', () => {
    expect(reasonsLine(discovered({ reasons: ['skill:figma', 'skill:motion'] }))).toBe(
      'Dev can help with figma and motion.',
    );
    expect(reasonsLine(discovered({ reasons: ['interest:film', 'same_campus'] }))).toBe(
      "You're both into film, same campus.",
    );
    expect(reasonsLine(discovered({ reasons: ['open_to_join', 'nearby'] }))).toBe(
      'Dev is open to join.',
    );
    expect(reasonsLine(discovered({ reasons: [] }))).toBe('Dev is on Begin near you.');
  });

  it('keeps the line short: at most two parts', () => {
    const line = reasonsLine(
      discovered({ reasons: ['skill:figma', 'interest:film', 'same_city', 'building_venture'] }),
    );
    expect(line).toBe("Dev can help with figma, you're both into film.");
  });

  it('maps a discovered person onto the existing card model without coordinates', () => {
    const match = toMatch(discovered({ reasons: ['interest:film', 'skill:figma'] }));
    expect(match.reason).toBe('figma');
    expect(match.person.location).toBe('Koramangala');
    expect(match.person.head.year).toBe('3rd');
    expect(JSON.stringify(match)).not.toMatch(/latitude|longitude/);
  });
});

describe('setupNeeded', () => {
  it('reads what to set up from a 409', () => {
    const conflict = new ApiError('CONFLICT', 'Pick your campus first', 409, [
      { path: 'campus', message: 'Pick your campus first' },
    ]);
    expect(setupNeeded(conflict)).toEqual({ need: 'campus', message: 'Pick your campus first' });
  });

  it('ignores other errors and unknown paths', () => {
    expect(setupNeeded(new Error('boom'))).toBeNull();
    expect(setupNeeded(new ApiError('VALIDATION_ERROR', 'Bad', 400))).toBeNull();
    expect(
      setupNeeded(new ApiError('CONFLICT', 'x', 409, [{ path: 'other', message: 'x' }])),
    ).toBeNull();
  });
});

describe('locationSummary', () => {
  const ref = (name: string) => ({ id: name, name });

  it('prefers the most specific area and adds the city', () => {
    expect(locationSummary(undefined)).toBeNull();
    expect(locationSummary(location())).toBeNull();
    expect(
      locationSummary(location({ campus: ref('Galotias University'), city: ref('Bengaluru') })),
    ).toBe('Galotias University, Bengaluru');
    expect(locationSummary(location({ city: ref('Bengaluru') }))).toBe('Bengaluru');
  });

  it('never prints coordinates', () => {
    expect(locationSummary(location({ coordinates: { latitude: 12.9, longitude: 77.6 } }))).toBe(
      'Your current area',
    );
  });
});

describe('countryOptions', () => {
  it('lists every country by name, sorted', () => {
    const options = countryOptions();
    expect(options.length).toBeGreaterThan(240);
    expect(options).toContainEqual({ value: 'IN', label: 'India' });
    const labels = options.map((o) => o.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, 'en')));
  });
});

describe('geolocation', () => {
  type Success = (position: GeolocationPosition) => void;
  type Failure = (error: GeolocationPositionError) => void;

  function fakeGeo(run: (ok: Success, fail: Failure) => void) {
    return {
      getCurrentPosition: vi.fn(
        (ok: Success, fail?: Failure | null, _options?: PositionOptions) => {
          run(ok, (e) => fail?.(e));
        },
      ),
    };
  }

  const failWith = (code: number) =>
    fakeGeo((_ok, fail) => {
      fail({ code } as GeolocationPositionError);
    });

  it('maps browser error codes', () => {
    expect(statusForErrorCode(1)).toBe('denied');
    expect(statusForErrorCode(2)).toBe('unavailable');
    expect(statusForErrorCode(3)).toBe('timeout');
  });

  it('reads one coarse position when permission is granted', async () => {
    const geo = fakeGeo((ok) => {
      ok({ coords: { latitude: 12.97, longitude: 77.59 } } as GeolocationPosition);
    });
    await expect(readPosition(geo, 1000)).resolves.toEqual({ latitude: 12.97, longitude: 77.59 });
    expect(geo.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect(geo.getCurrentPosition.mock.calls[0]?.[2]).toMatchObject({
      enableHighAccuracy: false,
      timeout: 1000,
    });
  });

  it.each([
    [1, 'denied'],
    [2, 'unavailable'],
    [3, 'timeout'],
  ] as const)('explains error code %i as %s', async (code, status) => {
    const error = await readPosition(failWith(code)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GeoFailure);
    expect((error as GeoFailure).status).toBe(status);
    expect((error as GeoFailure).message).toBe(GEO_MESSAGES[status]);
  });

  it('fails clearly when the browser has no geolocation', async () => {
    await expect(readPosition(undefined)).rejects.toMatchObject({ status: 'unsupported' });
  });
});
