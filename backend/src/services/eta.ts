import { logger } from '../config/logger';
import { getDriverLocation } from './geo';
import { haversineKm } from './fare';

const AVG_SPEED_KMH = 25;

export function computeEtaMinutes(distanceKm: number): number {
  const minutes = (distanceKm / AVG_SPEED_KMH) * 60;
  return Math.max(1, Math.ceil(minutes));
}

// Returns 0 as a sentinel for "unknown" — the driver isn't in the GEO index, or
// Redis is unreachable. UI treats 0 as a hidden ETA rather than a real one.
export async function computeBidEta(
  driverId: string,
  pickupLat: number,
  pickupLng: number,
): Promise<number> {
  let loc: { lat: number; lng: number } | null;
  try {
    loc = await getDriverLocation(driverId);
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err), driverId },
      'computeBidEta: getDriverLocation failed',
    );
    return 0;
  }
  if (!loc) return 0;
  const distanceKm = haversineKm(loc, { lat: pickupLat, lng: pickupLng });
  return computeEtaMinutes(distanceKm);
}
