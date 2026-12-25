/**
 * Browser geolocation, asked for only when the person presses "Use my location". Nothing
 * here runs in the background or watches the position: one reading, then it is done.
 */
export type GeoStatus =
  'idle' | 'asking' | 'granted' | 'denied' | 'unavailable' | 'timeout' | 'unsupported';

export interface GeoReading {
  latitude: number;
  longitude: number;
}

export class GeoFailure extends Error {
  constructor(public readonly status: Exclude<GeoStatus, 'idle' | 'asking' | 'granted'>) {
    super(GEO_MESSAGES[status]);
    this.name = 'GeoFailure';
  }
}

export const GEO_MESSAGES: Record<Exclude<GeoStatus, 'idle' | 'granted'>, string> = {
  asking: 'Waiting for your browser…',
  denied:
    'Location permission is turned off for Begin. Allow it in your browser’s site settings, or choose your area from the list instead.',
  unavailable:
    'Your device could not work out where you are. Try again near a window or on Wi-Fi, or choose your area from the list.',
  timeout: 'Finding your location took too long. Try again, or choose your area from the list.',
  unsupported: 'This browser cannot share a location. Choose your area from the list instead.',
};

/** Maps a GeolocationPositionError code (1, 2, 3) to a status. */
export function statusForErrorCode(code: number): GeoFailure['status'] {
  if (code === 1) return 'denied';
  if (code === 3) return 'timeout';
  return 'unavailable';
}

export const GEO_TIMEOUT_MS = 15_000;

/**
 * Reads the position once. Coarse accuracy is plenty for km-level discovery and is faster
 * and kinder to batteries; a cached reading up to 5 minutes old is fine.
 */
export function readPosition(
  geolocation: Pick<Geolocation, 'getCurrentPosition'> | undefined,
  timeoutMs = GEO_TIMEOUT_MS,
): Promise<GeoReading> {
  if (!geolocation) return Promise.reject(new GeoFailure('unsupported'));
  return new Promise((resolve, reject) => {
    geolocation.getCurrentPosition(
      (position) => {
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
      },
      (error) => {
        reject(new GeoFailure(statusForErrorCode(error.code)));
      },
      { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 5 * 60_000 },
    );
  });
}

export function browserGeolocation(): Geolocation | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return 'geolocation' in navigator ? navigator.geolocation : undefined;
}
