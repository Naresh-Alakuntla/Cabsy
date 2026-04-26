import { and, eq, gte, isNull, ne, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { driverOnlineSessions, drivers, rides } from '../../db/schema';
import {
  ConflictError,
  DriverOfflineError,
  ForbiddenError,
  NotFoundError,
} from '../../errors';
import { addDriverLocation, removeDriverLocation } from '../../services/geo';
import type { Driver, LatLng } from '../../shared/types';
import type { OnboardDriverInput } from '../../shared/schemas';

export interface EarningsDto {
  todayPaise: number;
  todayRides: number;
  todayMinutesOnline: number;
  weekPaise: number;
  weekRides: number;
}

type DriverRow = typeof drivers.$inferSelect;

function toDriver(row: DriverRow): Driver {
  return {
    id: row.id,
    userId: row.userId,
    licenseNo: row.licenseNo,
    vehicleNo: row.vehicleNo,
    vehicleModel: row.vehicleModel,
    status: row.status,
    rating: Number(row.rating),
    kycVerified: row.kycVerified,
  };
}

async function findDriverRowByUserId(userId: string): Promise<DriverRow | undefined> {
  const rows = await db
    .select()
    .from(drivers)
    .where(eq(drivers.userId, userId))
    .limit(1);
  return rows[0];
}

export async function onboard(
  userId: string,
  input: OnboardDriverInput,
): Promise<Driver> {
  const existing = await findDriverRowByUserId(userId);
  if (existing) {
    throw new ConflictError('Already onboarded');
  }

  try {
    const inserted = await db
      .insert(drivers)
      .values({
        userId,
        licenseNo: input.licenseNo,
        vehicleNo: input.vehicleNo,
        vehicleModel: input.vehicleModel,
        status: 'offline',
        kycVerified: false,
      })
      .returning();

    const row = inserted[0];
    if (!row) throw new Error('failed to insert driver');
    return toDriver(row);
  } catch (err) {
    // Two concurrent onboarding requests for the same user race the INSERT;
    // recover from the unique-constraint violation by treating it as a conflict.
    const refetched = await findDriverRowByUserId(userId);
    if (refetched) {
      throw new ConflictError('Already onboarded');
    }
    throw err;
  }
}

export async function getDriverByUserId(userId: string): Promise<Driver | null> {
  const row = await findDriverRowByUserId(userId);
  return row ? toDriver(row) : null;
}

// goOnline only flips the DB status; it does NOT add the driver to the Redis
// GEO set because no coordinate is available here. The driver enters the GEO
// index on the first updateLocation heartbeat that follows.
export async function goOnline(userId: string): Promise<void> {
  const row = await findDriverRowByUserId(userId);
  if (!row) {
    throw new NotFoundError('Driver not found');
  }
  if (row.status === 'on_ride') {
    throw new ConflictError('Driver is on a ride');
  }

  await db.transaction(async (tx) => {
    const updated = await tx
      .update(drivers)
      .set({ status: 'online' })
      .where(and(eq(drivers.id, row.id), ne(drivers.status, 'on_ride')))
      .returning({ id: drivers.id });

    if (updated.length === 0) {
      throw new ConflictError('Driver is on a ride');
    }

    // Defensively close any leaked open session before opening a new one.
    await tx
      .update(driverOnlineSessions)
      .set({ endedAt: sql`NOW()` })
      .where(
        and(
          eq(driverOnlineSessions.driverId, row.id),
          isNull(driverOnlineSessions.endedAt),
        ),
      );

    await tx.insert(driverOnlineSessions).values({ driverId: row.id });
  });
}

export async function goOffline(userId: string): Promise<void> {
  const row = await findDriverRowByUserId(userId);
  if (!row) {
    throw new NotFoundError('Driver not found');
  }

  await db.transaction(async (tx) => {
    await tx
      .update(drivers)
      .set({ status: 'offline' })
      .where(eq(drivers.id, row.id));

    await tx
      .update(driverOnlineSessions)
      .set({ endedAt: sql`NOW()` })
      .where(
        and(
          eq(driverOnlineSessions.driverId, row.id),
          isNull(driverOnlineSessions.endedAt),
        ),
      );
  });

  await removeDriverLocation(row.id);
}

function startOfTodayUtc(): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

function sevenDaysAgoUtc(): Date {
  return new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
}

export async function getEarnings(userId: string): Promise<EarningsDto> {
  const driverRow = await findDriverRowByUserId(userId);
  if (!driverRow) {
    throw new ForbiddenError('Only drivers can view earnings');
  }

  const todayStart = startOfTodayUtc();
  const weekStart = sevenDaysAgoUtc();

  const aggregateRows = await db
    .select({
      todayPaise: sql<string>`coalesce(sum(${rides.finalFare}) filter (where ${rides.completedAt} >= ${todayStart}), 0)`,
      todayRides: sql<string>`count(*) filter (where ${rides.completedAt} >= ${todayStart})`,
      weekPaise: sql<string>`coalesce(sum(${rides.finalFare}) filter (where ${rides.completedAt} >= ${weekStart}), 0)`,
      weekRides: sql<string>`count(*) filter (where ${rides.completedAt} >= ${weekStart})`,
    })
    .from(rides)
    .where(
      and(
        eq(rides.assignedDriverId, driverRow.id),
        eq(rides.status, 'completed'),
        gte(rides.completedAt, weekStart),
      ),
    );

  const row = aggregateRows[0];
  const todayPaise = row ? Number(row.todayPaise) : 0;
  const todayRides = row ? Number(row.todayRides) : 0;
  const weekPaise = row ? Number(row.weekPaise) : 0;
  const weekRides = row ? Number(row.weekRides) : 0;

  // GREATEST clamps a session that began before today to today's start;
  // LEAST clamps an open session's effective end to NOW(). Together they
  // measure only the slice of each session that falls inside today.
  const minutesResult = await db.execute<{ minutes_online: number | string }>(sql`
    SELECT COALESCE(
      SUM(
        EXTRACT(EPOCH FROM (
          LEAST(COALESCE(ended_at, NOW()), NOW())
          - GREATEST(started_at, ${todayStart})
        )) / 60
      ), 0
    )::int AS minutes_online
    FROM driver_online_sessions
    WHERE driver_id = ${driverRow.id}
      AND started_at < NOW()
      AND COALESCE(ended_at, NOW()) > ${todayStart}
  `);
  const minutesRow = minutesResult.rows[0];
  const todayMinutesOnline = minutesRow ? Number(minutesRow.minutes_online) : 0;

  return {
    todayPaise,
    todayRides,
    todayMinutesOnline,
    weekPaise,
    weekRides,
  };
}

export async function updateLocation(userId: string, coords: LatLng): Promise<void> {
  const row = await findDriverRowByUserId(userId);
  if (!row) {
    throw new NotFoundError('Driver not found');
  }
  if (row.status === 'offline') {
    throw new DriverOfflineError();
  }

  await addDriverLocation(row.id, coords.lat, coords.lng);
}
