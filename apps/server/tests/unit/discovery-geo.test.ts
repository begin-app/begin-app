import { describe, expect, it } from 'vitest';
import {
  approximateDistanceKm,
  boundingBox,
  coveringGeohashes,
  encodeGeohash,
  geohashCellSize,
  haversineKm,
  isInBox,
  MAX_COVERING_CELLS,
  roundCoordinates,
} from '../../src/modules/discovery/geo';

/** A point `north` km north and `east` km east of `from` (small distances). */
function offset(from: { latitude: number; longitude: number }, north: number, east: number) {
  const latitude = from.latitude + north / 111.195;
  const longitude = from.longitude + east / (111.195 * Math.cos((from.latitude * Math.PI) / 180));
  return { latitude, longitude };
}

/** Deterministic pseudo-random numbers, so failures reproduce. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 2 ** 32;
    return s / 2 ** 32;
  };
}

const BENGALURU = { latitude: 12.9716, longitude: 77.5946 };

describe('haversineKm', () => {
  it('is zero for the same point', () => {
    expect(haversineKm(BENGALURU, BENGALURU)).toBe(0);
  });

  it('matches known distances', () => {
    const london = { latitude: 51.5074, longitude: -0.1278 };
    const paris = { latitude: 48.8566, longitude: 2.3522 };
    expect(haversineKm(london, paris)).toBeCloseTo(343.5, 0);
    // One degree of latitude along a meridian.
    expect(haversineKm({ latitude: 0, longitude: 0 }, { latitude: 1, longitude: 0 })).toBeCloseTo(
      111.195,
      2,
    );
  });

  it('is symmetric and handles the antimeridian and antipodes', () => {
    const a = { latitude: 10, longitude: 179.9 };
    const b = { latitude: 10, longitude: -179.9 };
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 10);
    expect(haversineKm(a, b)).toBeLessThan(25);
    const antipode = haversineKm({ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 180 });
    expect(antipode).toBeCloseTo(Math.PI * 6371.0088, 3);
  });
});

describe('boundingBox', () => {
  it('contains every point within the radius and excludes points well outside', () => {
    const rand = random(7);
    const box = boundingBox(BENGALURU, 10);
    for (let i = 0; i < 2000; i += 1) {
      const angle = rand() * 2 * Math.PI;
      const distance = rand() * 9.99;
      const p = offset(BENGALURU, Math.cos(angle) * distance, Math.sin(angle) * distance);
      expect(haversineKm(BENGALURU, p)).toBeLessThanOrEqual(10.05);
      expect(isInBox(p, box)).toBe(true);
    }
    expect(isInBox(offset(BENGALURU, 12, 0), box)).toBe(false);
    expect(isInBox(offset(BENGALURU, 0, -12), box)).toBe(false);
  });

  it('keeps the circle-outside corners for the exact check to drop', () => {
    const box = boundingBox(BENGALURU, 10);
    const corner = offset(BENGALURU, 9.5, 9.5);
    expect(isInBox(corner, box)).toBe(true);
    expect(haversineKm(BENGALURU, corner)).toBeGreaterThan(10);
  });

  it('splits longitude ranges across the antimeridian', () => {
    const box = boundingBox({ latitude: 0, longitude: 179.95 }, 20);
    expect(box.lngRanges).toHaveLength(2);
    expect(isInBox({ latitude: 0, longitude: -179.95 }, box)).toBe(true);
    expect(isInBox({ latitude: 0, longitude: 0 }, box)).toBe(false);
  });

  it('covers all longitudes when the circle contains a pole', () => {
    const box = boundingBox({ latitude: 89.99, longitude: 10 }, 50);
    expect(box.lngRanges).toEqual([[-180, 180]]);
    expect(box.maxLat).toBe(90);
  });
});

describe('geohash', () => {
  it('encodes the reference point from the geohash specification', () => {
    expect(encodeGeohash({ latitude: 57.64911, longitude: 10.40744 }, 11)).toBe('u4pruydqqvj');
  });

  it('gives cell sizes that shrink with precision', () => {
    const p5 = geohashCellSize(5);
    expect(p5.lat).toBeCloseTo(0.0439, 3);
    expect(p5.lng).toBeCloseTo(0.0439, 3);
    expect(geohashCellSize(6).lat).toBeLessThan(p5.lat);
  });

  it('covering cells include the geohash of every point in the box', () => {
    const rand = random(42);
    for (const radius of [1, 5, 25, 100]) {
      const box = boundingBox(BENGALURU, radius);
      const cells = coveringGeohashes(box);
      expect(cells.length).toBeGreaterThan(0);
      expect(cells.length).toBeLessThanOrEqual(MAX_COVERING_CELLS);
      for (let i = 0; i < 500; i += 1) {
        const p = {
          latitude: box.minLat + rand() * (box.maxLat - box.minLat),
          longitude: box.lngRanges[0]![0] + rand() * (box.lngRanges[0]![1] - box.lngRanges[0]![0]),
        };
        const hash = encodeGeohash(p);
        expect(cells.some((c) => hash.startsWith(c))).toBe(true);
      }
    }
  });

  it('covers both sides of the antimeridian', () => {
    const box = boundingBox({ latitude: 0, longitude: 179.99 }, 5);
    const cells = coveringGeohashes(box);
    const east = encodeGeohash({ latitude: 0, longitude: 179.999 });
    const west = encodeGeohash({ latitude: 0, longitude: -179.999 });
    expect(cells.some((c) => east.startsWith(c))).toBe(true);
    expect(cells.some((c) => west.startsWith(c))).toBe(true);
  });
});

describe('privacy helpers', () => {
  it('rounds stored coordinates to 4 decimals', () => {
    expect(roundCoordinates({ latitude: 12.971598765, longitude: 77.594563123 })).toEqual({
      latitude: 12.9716,
      longitude: 77.5946,
    });
  });

  it('buckets distances so they cannot be read precisely', () => {
    expect(approximateDistanceKm(0.2)).toBe(0);
    expect(approximateDistanceKm(0.99)).toBe(0);
    expect(approximateDistanceKm(1.4)).toBe(1);
    expect(approximateDistanceKm(3.6)).toBe(4);
    expect(approximateDistanceKm(12.4)).toBe(10);
    expect(approximateDistanceKm(13)).toBe(15);
    expect(approximateDistanceKm(64)).toBe(60);
    // Nearby points a few hundred metres apart read the same.
    expect(approximateDistanceKm(2.6)).toBe(approximateDistanceKm(3.4));
  });
});
