import { COORDINATE_DECIMALS, type Coordinates } from '@begin/validators';

/** Mean Earth radius (IUGG), in kilometres. */
export const EARTH_RADIUS_KM = 6371.0088;

const toRad = (deg: number) => (deg * Math.PI) / 180;
const toDeg = (rad: number) => (rad * 180) / Math.PI;

/** Great-circle distance between two points, in kilometres (Haversine formula). */
export function haversineKm(a: Coordinates, b: Coordinates): number {
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  // min() guards against values a hair above 1 from floating-point error.
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface BoundingBox {
  minLat: number;
  maxLat: number;
  /** One range normally; two when the box crosses the antimeridian (±180°). */
  lngRanges: [number, number][];
}

/**
 * The smallest latitude/longitude box that contains every point within `radiusKm` of
 * `center`. It is a cheap, index-friendly pre-filter: everything inside the circle is inside
 * the box, and the exact Haversine check then drops the corners.
 */
export function boundingBox(center: Coordinates, radiusKm: number): BoundingBox {
  const angular = radiusKm / EARTH_RADIUS_KM;
  const lat = toRad(center.latitude);
  let minLat = lat - angular;
  let maxLat = lat + angular;
  const poleLimit = Math.PI / 2;

  if (minLat <= -poleLimit || maxLat >= poleLimit) {
    // The circle contains a pole: every longitude is possible.
    minLat = Math.max(minLat, -poleLimit);
    maxLat = Math.min(maxLat, poleLimit);
    return { minLat: toDeg(minLat), maxLat: toDeg(maxLat), lngRanges: [[-180, 180]] };
  }

  const dLng = Math.asin(Math.min(1, Math.sin(angular) / Math.cos(lat)));
  const minLng = center.longitude - toDeg(dLng);
  const maxLng = center.longitude + toDeg(dLng);
  let lngRanges: [number, number][];
  if (minLng < -180)
    lngRanges = [
      [minLng + 360, 180],
      [-180, maxLng],
    ];
  else if (maxLng > 180)
    lngRanges = [
      [minLng, 180],
      [-180, maxLng - 360],
    ];
  else lngRanges = [[minLng, maxLng]];
  return { minLat: toDeg(minLat), maxLat: toDeg(maxLat), lngRanges };
}

export function isInBox(point: Coordinates, box: BoundingBox): boolean {
  return (
    point.latitude >= box.minLat &&
    point.latitude <= box.maxLat &&
    box.lngRanges.some(([min, max]) => point.longitude >= min && point.longitude <= max)
  );
}

// ---------------------------------------------------------------------------------------
// Geohash: the spatial cell stored with each location. Cells sharing a prefix are close,
// so a nearby search becomes a few indexed string-range scans.
// ---------------------------------------------------------------------------------------

const BASE32 = '0123456789bcdefghjkmnpqrstuvwxyz';
export const STORED_GEOHASH_PRECISION = 7;
/** A nearby search never scans more cells than this; it picks a coarser precision instead. */
export const MAX_COVERING_CELLS = 16;

export function encodeGeohash(point: Coordinates, precision = STORED_GEOHASH_PRECISION): string {
  let latMin = -90;
  let latMax = 90;
  let lngMin = -180;
  let lngMax = 180;
  let hash = '';
  let bits = 0;
  let value = 0;
  let evenBit = true;
  while (hash.length < precision) {
    if (evenBit) {
      const mid = (lngMin + lngMax) / 2;
      if (point.longitude >= mid) {
        value = value * 2 + 1;
        lngMin = mid;
      } else {
        value *= 2;
        lngMax = mid;
      }
    } else {
      const mid = (latMin + latMax) / 2;
      if (point.latitude >= mid) {
        value = value * 2 + 1;
        latMin = mid;
      } else {
        value *= 2;
        latMax = mid;
      }
    }
    evenBit = !evenBit;
    bits += 1;
    if (bits === 5) {
      hash += BASE32.charAt(value);
      bits = 0;
      value = 0;
    }
  }
  return hash;
}

/** Width and height of one geohash cell at a precision, in degrees. */
export function geohashCellSize(precision: number): { lat: number; lng: number } {
  const totalBits = precision * 5;
  const lngBits = Math.ceil(totalBits / 2);
  const latBits = Math.floor(totalBits / 2);
  return { lat: 180 / 2 ** latBits, lng: 360 / 2 ** lngBits };
}

function cellsAt(box: BoundingBox, precision: number, limit: number): string[] | null {
  const size = geohashCellSize(precision);
  const cells = new Set<string>();
  const firstLat = Math.floor((box.minLat + 90) / size.lat) * size.lat - 90;
  for (let lat = firstLat; lat <= box.maxLat; lat += size.lat) {
    const centerLat = Math.min(89.999999, lat + size.lat / 2);
    for (const [minLng, maxLng] of box.lngRanges) {
      const firstLng = Math.floor((minLng + 180) / size.lng) * size.lng - 180;
      for (let lng = firstLng; lng <= maxLng; lng += size.lng) {
        const centerLng = Math.min(179.999999, lng + size.lng / 2);
        cells.add(encodeGeohash({ latitude: centerLat, longitude: centerLng }, precision));
        if (cells.size > limit) return null;
      }
    }
  }
  return [...cells].sort();
}

/**
 * The geohash prefixes that together cover a bounding box: the finest precision (at most
 * 6) whose cell count stays within `MAX_COVERING_CELLS`. Every stored geohash inside the
 * box starts with one of them.
 */
export function coveringGeohashes(box: BoundingBox, maxCells = MAX_COVERING_CELLS): string[] {
  for (let precision = 6; precision >= 1; precision -= 1) {
    const cells = cellsAt(box, precision, maxCells);
    if (cells) return cells;
  }
  // A box spanning most of the globe: precision 1 has only 32 cells.
  return cellsAt(box, 1, BASE32.length) ?? [];
}

// ---------------------------------------------------------------------------------------
// Privacy helpers
// ---------------------------------------------------------------------------------------

/** Rounds stored coordinates (4 decimals ≈ 11 m): enough for km-level discovery, no more. */
export function roundCoordinates(point: Coordinates): Coordinates {
  const factor = 10 ** COORDINATE_DECIMALS;
  return {
    latitude: Math.round(point.latitude * factor) / factor,
    longitude: Math.round(point.longitude * factor) / factor,
  };
}

/**
 * The only distance other people ever see: 0 means "under 1 km", then whole kilometres up
 * to 10, 5 km steps up to 50 and 10 km steps beyond. Ranking uses this value too, so a
 * relevance score cannot be inverted into a precise distance.
 */
export function approximateDistanceKm(distanceKm: number): number {
  if (distanceKm < 1) return 0;
  if (distanceKm < 10) return Math.round(distanceKm);
  if (distanceKm < 50) return Math.round(distanceKm / 5) * 5;
  return Math.round(distanceKm / 10) * 10;
}
