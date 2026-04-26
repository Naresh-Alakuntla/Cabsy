import { sql } from 'drizzle-orm';
import { db } from '../db/client';
import { logger } from '../config/logger';

// PostGIS coordinate ordering is (longitude, latitude). ST_MakePoint(lng, lat),
// ST_X => lng, ST_Y => lat. Lat/lng confusion is the #1 bug here.

const STALE_INTERVAL = sql`INTERVAL '15 seconds'`;

export async function addDriverLocation(
  driverId: string,
  lat: number,
  lng: number,
): Promise<void> {
  await db.execute(sql`
    UPDATE drivers
    SET location = ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
        last_seen_at = NOW()
    WHERE id = ${driverId}
  `);
}

export async function removeDriverLocation(driverId: string): Promise<void> {
  await db.execute(sql`
    UPDATE drivers
    SET location = NULL,
        last_seen_at = NULL
    WHERE id = ${driverId}
  `);
}

export async function getDriverLocation(
  driverId: string,
): Promise<{ lat: number; lng: number } | null> {
  const result = await db.execute<{ lat: number | string; lng: number | string }>(sql`
    SELECT ST_Y(location::geometry) AS lat,
           ST_X(location::geometry) AS lng
    FROM drivers
    WHERE id = ${driverId}
      AND location IS NOT NULL
  `);
  const row = result.rows[0];
  if (!row) return null;
  const lat = Number(row.lat);
  const lng = Number(row.lng);
  if (Number.isNaN(lat) || Number.isNaN(lng)) return null;
  return { lat, lng };
}

interface GeoSearchEntry {
  driverId: string;
  lat: number;
  lng: number;
  distanceKm: number;
}

interface NearestRow {
  driver_id: string;
  lat: number | string;
  lng: number | string;
  distance_km: number | string;
  [key: string]: unknown;
}

export async function findNearestDrivers(
  lat: number,
  lng: number,
  radiusKm: number,
  limit: number = 20,
): Promise<GeoSearchEntry[]> {
  const radiusMeters = radiusKm * 1000;
  const result = await db.execute<NearestRow>(sql`
    SELECT id AS driver_id,
           ST_Y(location::geometry) AS lat,
           ST_X(location::geometry) AS lng,
           ST_Distance(
             location,
             ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography
           ) / 1000 AS distance_km
    FROM drivers
    WHERE status = 'online'
      AND location IS NOT NULL
      AND last_seen_at > NOW() - ${STALE_INTERVAL}
      AND ST_DWithin(
        location,
        ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography,
        ${radiusMeters}
      )
    ORDER BY distance_km ASC
    LIMIT ${limit}
  `);

  const out: GeoSearchEntry[] = [];
  for (const row of result.rows) {
    const driverId = row.driver_id;
    const entryLat = Number(row.lat);
    const entryLng = Number(row.lng);
    const distanceKm = Number(row.distance_km);
    if (
      !driverId ||
      Number.isNaN(entryLat) ||
      Number.isNaN(entryLng) ||
      Number.isNaN(distanceKm)
    ) {
      continue;
    }
    out.push({ driverId, lat: entryLat, lng: entryLng, distanceKm });
  }
  return out;
}

export async function pruneStaleDrivers(): Promise<number> {
  const removed = await db.transaction(async (tx) => {
    const result = await tx.execute<{ id: string }>(sql`
      UPDATE drivers
      SET location = NULL,
          last_seen_at = NULL,
          status = 'offline'
      WHERE status = 'online'
        AND last_seen_at < NOW() - ${STALE_INTERVAL}
      RETURNING id
    `);
    const count = result.rowCount ?? result.rows.length;
    if (count === 0) return 0;

    const driverIds = result.rows.map((r) => r.id);
    await tx.execute(sql`
      UPDATE driver_online_sessions
      SET ended_at = NOW()
      WHERE driver_id = ANY(${driverIds}::uuid[])
        AND ended_at IS NULL
    `);
    return count;
  });

  if (removed > 0) {
    logger.debug({ removed }, 'pruned stale drivers');
  }
  return removed;
}
