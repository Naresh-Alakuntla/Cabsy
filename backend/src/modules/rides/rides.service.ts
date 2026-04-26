import { and, desc, eq, inArray, lt, or } from 'drizzle-orm';
import { db } from '../../db/client';
import { bids, drivers, rides } from '../../db/schema';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../errors';
import { getIo } from '../../realtime/socket';
import { Rooms, ServerEvents } from '../../shared/events';
import { calculateSuggestedFare, haversineKm } from '../../services/fare';
import { sendNotification } from '../../services/push';
import type {
  Ride,
  RideCancelledPayload,
  RideCompletedPayload,
  RideStartedPayload,
  RideStatus,
} from '../../shared/types';

type RideRow = typeof rides.$inferSelect;
type CreateRideInput = {
  pickup: { lat: number; lng: number; address: string };
  drop: { lat: number; lng: number; address: string };
};

const BIDDING_WINDOW_SECONDS = 60;

function mapRideRow(row: RideRow): Ride {
  return {
    id: row.id,
    riderId: row.riderId,
    pickupLat: row.pickupLat,
    pickupLng: row.pickupLng,
    pickupAddress: row.pickupAddress,
    dropLat: row.dropLat,
    dropLng: row.dropLng,
    dropAddress: row.dropAddress,
    distanceKm: Number(row.distanceKm),
    suggestedFare: row.suggestedFare,
    status: row.status,
    assignedDriverId: row.assignedDriverId,
    finalFare: row.finalFare,
    biddingEndsAt: row.biddingEndsAt
      ? row.biddingEndsAt.toISOString()
      : new Date(0).toISOString(),
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt ? row.startedAt.toISOString() : null,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

async function loadRideRow(rideId: string): Promise<RideRow> {
  const rows = await db.select().from(rides).where(eq(rides.id, rideId)).limit(1);
  const row = rows[0];
  if (!row) {
    throw new NotFoundError('Ride not found');
  }
  return row;
}

async function getDriverByUserId(
  userId: string,
): Promise<{ id: string; userId: string } | null> {
  const rows = await db
    .select({ id: drivers.id, userId: drivers.userId })
    .from(drivers)
    .where(eq(drivers.userId, userId))
    .limit(1);
  return rows[0] ?? null;
}

export interface CreateRideResult {
  rideId: string;
  suggestedFare: number;
  biddingEndsAt: string;
}

export async function createRide(
  riderId: string,
  input: CreateRideInput,
): Promise<CreateRideResult> {
  const distanceKm = haversineKm(
    { lat: input.pickup.lat, lng: input.pickup.lng },
    { lat: input.drop.lat, lng: input.drop.lng },
  );
  const suggestedFare = calculateSuggestedFare(distanceKm);
  const biddingEndsAt = new Date(Date.now() + BIDDING_WINDOW_SECONDS * 1000);

  const inserted = await db
    .insert(rides)
    .values({
      riderId,
      pickupLat: input.pickup.lat,
      pickupLng: input.pickup.lng,
      pickupAddress: input.pickup.address,
      dropLat: input.drop.lat,
      dropLng: input.drop.lng,
      dropAddress: input.drop.address,
      distanceKm: distanceKm.toFixed(2),
      suggestedFare,
      status: 'searching',
      biddingEndsAt,
    })
    .returning();

  const row = inserted[0];
  if (!row) {
    throw new Error('failed to insert ride');
  }

  return {
    rideId: row.id,
    suggestedFare: row.suggestedFare,
    biddingEndsAt: biddingEndsAt.toISOString(),
  };
}

export async function getRideForUser(
  userId: string,
  rideId: string,
): Promise<Ride> {
  const row = await loadRideRow(rideId);

  if (row.riderId === userId) {
    return mapRideRow(row);
  }

  if (row.assignedDriverId) {
    const driver = await getDriverByUserId(userId);
    if (driver && driver.id === row.assignedDriverId) {
      return mapRideRow(row);
    }
  }

  throw new ForbiddenError('Not allowed to view this ride');
}

export interface RideHistoryPage {
  rides: Ride[];
  nextCursor: string | null;
}

const HISTORY_DEFAULT_LIMIT = 20;
const HISTORY_MAX_LIMIT = 50;

export async function getRideHistoryForUser(
  userId: string,
  options: { cursor?: string; limit?: number } = {},
): Promise<RideHistoryPage> {
  const driver = await getDriverByUserId(userId);

  const ownership = driver
    ? or(eq(rides.riderId, userId), eq(rides.assignedDriverId, driver.id))
    : eq(rides.riderId, userId);

  let cursorCreatedAt: Date | null = null;
  if (options.cursor) {
    const cursorRows = await db
      .select({ createdAt: rides.createdAt })
      .from(rides)
      .where(eq(rides.id, options.cursor))
      .limit(1);
    const cursorRow = cursorRows[0];
    if (cursorRow) {
      cursorCreatedAt = cursorRow.createdAt;
    }
    // If the cursor doesn't resolve, fall through and return the first page —
    // safer than 404'ing an infinite scroll mid-session.
  }

  const where = cursorCreatedAt
    ? and(ownership, lt(rides.createdAt, cursorCreatedAt))
    : ownership;

  const requestedLimit = options.limit ?? HISTORY_DEFAULT_LIMIT;
  const limit = Math.min(Math.max(1, requestedLimit), HISTORY_MAX_LIMIT);

  const rows = await db
    .select()
    .from(rides)
    .where(where)
    .orderBy(desc(rides.createdAt))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor =
    hasMore && pageRows.length > 0
      ? pageRows[pageRows.length - 1]!.id
      : null;

  return {
    rides: pageRows.map(mapRideRow),
    nextCursor,
  };
}

const CANCELLABLE_STATUSES: ReadonlySet<RideStatus> = new Set<RideStatus>([
  'searching',
  'bidding',
  'assigned',
]);

export async function cancelRide(
  userId: string,
  rideId: string,
): Promise<{ ride: Ride; cancelledBy: 'rider' | 'driver' }> {
  const row = await loadRideRow(rideId);

  let cancelledBy: 'rider' | 'driver' | null = null;
  if (row.riderId === userId) {
    cancelledBy = 'rider';
  } else if (row.assignedDriverId) {
    const driver = await getDriverByUserId(userId);
    if (driver && driver.id === row.assignedDriverId) {
      cancelledBy = 'driver';
    }
  }

  if (!cancelledBy) {
    throw new ForbiddenError('Not allowed to cancel this ride');
  }

  if (!CANCELLABLE_STATUSES.has(row.status)) {
    throw new ConflictError(
      'Ride is not cancellable in its current state',
      undefined,
      'RIDE_NOT_CANCELLABLE',
    );
  }

  const updated = await db
    .update(rides)
    .set({ status: 'cancelled' })
    .where(eq(rides.id, rideId))
    .returning();

  const updatedRow = updated[0];
  if (!updatedRow) {
    throw new NotFoundError('Ride not found');
  }

  // If a driver was assigned, free them back to online so they can take new rides.
  if (updatedRow.assignedDriverId) {
    await db
      .update(drivers)
      .set({ status: 'online' })
      .where(
        and(eq(drivers.id, updatedRow.assignedDriverId), eq(drivers.status, 'on_ride')),
      );
  }

  const ride = mapRideRow(updatedRow);
  const payload: RideCancelledPayload = { rideId: ride.id, by: cancelledBy };

  const io = getIo();
  io.to(Rooms.ride(ride.id)).emit(ServerEvents.RideCancelled, payload);

  // Also notify the assigned driver's user room directly — they may not have
  // joined the ride room yet (room joining happens when they place a bid).
  if (updatedRow.assignedDriverId) {
    const driverRow = await db
      .select({ userId: drivers.userId })
      .from(drivers)
      .where(eq(drivers.id, updatedRow.assignedDriverId))
      .limit(1);
    const driverUserId = driverRow[0]?.userId;
    if (driverUserId) {
      io.to(Rooms.user(driverUserId)).emit(ServerEvents.RideCancelled, payload);
    }
  }

  // Always notify the rider's user room as a safety net.
  io.to(Rooms.user(updatedRow.riderId)).emit(ServerEvents.RideCancelled, payload);

  return { ride, cancelledBy };
}

export async function startRide(userId: string, rideId: string): Promise<Ride> {
  const driver = await getDriverByUserId(userId);
  if (!driver) {
    throw new ForbiddenError('Only the assigned driver can start a ride');
  }

  const row = await loadRideRow(rideId);

  if (row.assignedDriverId !== driver.id) {
    throw new ForbiddenError('Only the assigned driver can start a ride');
  }

  if (row.status !== 'assigned') {
    throw new ConflictError(
      'Ride is not startable in its current state',
      undefined,
      'RIDE_NOT_STARTABLE',
    );
  }

  const startedAt = new Date();
  const updated = await db
    .update(rides)
    .set({ status: 'started', startedAt })
    .where(eq(rides.id, rideId))
    .returning();

  const updatedRow = updated[0];
  if (!updatedRow) {
    throw new NotFoundError('Ride not found');
  }

  const ride = mapRideRow(updatedRow);
  const payload: RideStartedPayload = {
    rideId: ride.id,
    startedAt: startedAt.toISOString(),
  };

  const io = getIo();
  io.to(Rooms.ride(ride.id)).emit(ServerEvents.RideStarted, payload);
  io.to(Rooms.user(updatedRow.riderId)).emit(ServerEvents.RideStarted, payload);

  void sendNotification(updatedRow.riderId, {
    title: 'Trip started',
    body: 'Your driver has started the trip.',
    data: { rideId: ride.id },
  });

  return ride;
}

export async function completeRide(userId: string, rideId: string): Promise<Ride> {
  const driver = await getDriverByUserId(userId);
  if (!driver) {
    throw new ForbiddenError('Only the assigned driver can complete a ride');
  }

  const row = await loadRideRow(rideId);

  if (row.assignedDriverId !== driver.id) {
    throw new ForbiddenError('Only the assigned driver can complete a ride');
  }

  if (row.status !== 'started') {
    throw new ConflictError(
      'Ride is not completable in its current state',
      undefined,
      'RIDE_NOT_COMPLETABLE',
    );
  }

  const acceptedBidRows = await db
    .select({ amount: bids.amount })
    .from(bids)
    .where(and(eq(bids.rideId, rideId), eq(bids.status, 'accepted')))
    .limit(1);
  const acceptedBid = acceptedBidRows[0];
  if (!acceptedBid) {
    throw new ConflictError(
      'Ride has no accepted bid to settle',
      undefined,
      'RIDE_NO_ACCEPTED_BID',
    );
  }

  const completedAt = new Date();
  const updated = await db
    .update(rides)
    .set({
      status: 'completed',
      completedAt,
      finalFare: acceptedBid.amount,
    })
    .where(eq(rides.id, rideId))
    .returning();

  const updatedRow = updated[0];
  if (!updatedRow) {
    throw new NotFoundError('Ride not found');
  }

  // Free the driver back to online.
  await db
    .update(drivers)
    .set({ status: 'online' })
    .where(and(eq(drivers.id, driver.id), eq(drivers.status, 'on_ride')));

  const ride = mapRideRow(updatedRow);
  const payload: RideCompletedPayload = {
    rideId: ride.id,
    completedAt: completedAt.toISOString(),
    finalFare: acceptedBid.amount,
  };

  const io = getIo();
  io.to(Rooms.ride(ride.id)).emit(ServerEvents.RideCompleted, payload);
  io.to(Rooms.user(updatedRow.riderId)).emit(ServerEvents.RideCompleted, payload);

  void sendNotification(updatedRow.riderId, {
    title: 'Trip complete',
    body: 'Please rate your driver.',
    data: { rideId: ride.id },
  });

  return ride;
}

// Exported for the dispatch service so it can stay consistent with REST-shaped rides.
export const rideMapper = {
  mapRow: mapRideRow,
};

// Internal helper exposed for dispatch (avoids duplicating the driver-id -> userId join).
export async function getDriverUserIds(
  driverIds: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (driverIds.length === 0) return map;
  const rows = await db
    .select({ id: drivers.id, userId: drivers.userId })
    .from(drivers)
    .where(inArray(drivers.id, driverIds));
  for (const r of rows) {
    map.set(r.id, r.userId);
  }
  return map;
}

export async function loadRideById(rideId: string): Promise<Ride> {
  const row = await loadRideRow(rideId);
  return mapRideRow(row);
}

export async function setRideStatus(
  rideId: string,
  status: RideStatus,
): Promise<Ride> {
  const updated = await db
    .update(rides)
    .set({ status })
    .where(eq(rides.id, rideId))
    .returning();
  const row = updated[0];
  if (!row) {
    throw new NotFoundError('Ride not found');
  }
  return mapRideRow(row);
}
