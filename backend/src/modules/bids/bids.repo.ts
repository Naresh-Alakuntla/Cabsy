import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { db } from '../../db/client';
import { bids, drivers, rides, users } from '../../db/schema';
import { computeBidEta } from '../../services/eta';
import type { Bid, BidWithDriver, Driver, Ride } from '../../shared/types';

type BidRow = typeof bids.$inferSelect;
type DriverRow = typeof drivers.$inferSelect;
type RideRow = typeof rides.$inferSelect;
type UserRow = typeof users.$inferSelect;

// Drizzle's transaction callback exposes a tx of this shape; using a loose alias
// keeps callers free from importing the deeply-nested generic.
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export function mapBidRow(row: BidRow): Bid {
  return {
    id: row.id,
    rideId: row.rideId,
    driverId: row.driverId,
    amount: row.amount,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function mapDriverRow(row: DriverRow): Driver {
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

export function mapRideRow(row: RideRow): Ride {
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

export async function findDriverByUserId(
  userId: string,
): Promise<DriverRow | undefined> {
  const rows = await db
    .select()
    .from(drivers)
    .where(eq(drivers.userId, userId))
    .limit(1);
  return rows[0];
}

export async function findRideById(rideId: string): Promise<RideRow | undefined> {
  const rows = await db.select().from(rides).where(eq(rides.id, rideId)).limit(1);
  return rows[0];
}

export async function findActiveBidForDriver(
  rideId: string,
  driverId: string,
): Promise<BidRow | undefined> {
  const rows = await db
    .select()
    .from(bids)
    .where(
      and(
        eq(bids.rideId, rideId),
        eq(bids.driverId, driverId),
        eq(bids.status, 'active'),
      ),
    )
    .limit(1);
  return rows[0];
}

export async function insertBid(values: {
  rideId: string;
  driverId: string;
  amount: number;
}): Promise<BidRow> {
  const inserted = await db
    .insert(bids)
    .values({
      rideId: values.rideId,
      driverId: values.driverId,
      amount: values.amount,
      status: 'active',
    })
    .returning();
  const row = inserted[0];
  if (!row) throw new Error('failed to insert bid');
  return row;
}

export async function updateBidAmount(
  bidId: string,
  amount: number,
): Promise<BidRow | undefined> {
  const updated = await db
    .update(bids)
    .set({ amount, updatedAt: new Date() })
    .where(and(eq(bids.id, bidId), eq(bids.status, 'active')))
    .returning();
  return updated[0];
}

export async function setRideStatusIfSearching(rideId: string): Promise<void> {
  await db
    .update(rides)
    .set({ status: 'bidding' })
    .where(and(eq(rides.id, rideId), eq(rides.status, 'searching')));
}

export async function getBidsForRide(rideId: string): Promise<BidWithDriver[]> {
  const rideRows = await db
    .select({ pickupLat: rides.pickupLat, pickupLng: rides.pickupLng })
    .from(rides)
    .where(eq(rides.id, rideId))
    .limit(1);
  const rideLoc = rideRows[0];

  const rows = await db
    .select({
      bid: bids,
      driverName: users.name,
      driverRating: drivers.rating,
      vehicleModel: drivers.vehicleModel,
    })
    .from(bids)
    .innerJoin(drivers, eq(bids.driverId, drivers.id))
    .innerJoin(users, eq(drivers.userId, users.id))
    .where(and(eq(bids.rideId, rideId), eq(bids.status, 'active')))
    .orderBy(asc(bids.amount));

  // Resolve ETA per-bid in parallel from Redis GEO. Each lookup is independent;
  // any failure resolves to 0 (sentinel) inside computeBidEta itself.
  const etas = rideLoc
    ? await Promise.all(
        rows.map((r) =>
          computeBidEta(r.bid.driverId, rideLoc.pickupLat, rideLoc.pickupLng),
        ),
      )
    : rows.map(() => 0);

  return rows.map((r, i) => {
    const bid = mapBidRow(r.bid);
    return {
      ...bid,
      driverName: r.driverName ?? '',
      driverRating: Number(r.driverRating),
      vehicleModel: r.vehicleModel,
      etaMinutes: etas[i] ?? 0,
    };
  });
}

// --- Transactional helpers (acceptBid) -------------------------------------

// SELECT ... FOR UPDATE on rides serializes any concurrent acceptBid calls so
// only one transaction can flip the ride out of `bidding`. The losers see the
// already-updated status when they re-read.
export async function lockRideForUpdate(
  tx: Tx,
  rideId: string,
): Promise<RideRow | undefined> {
  const rows = await tx
    .select()
    .from(rides)
    .where(eq(rides.id, rideId))
    .for('update')
    .limit(1);
  return rows[0];
}

export async function getBidByIdInTx(
  tx: Tx,
  bidId: string,
): Promise<BidRow | undefined> {
  const rows = await tx.select().from(bids).where(eq(bids.id, bidId)).limit(1);
  return rows[0];
}

export async function getDriverByIdInTx(
  tx: Tx,
  driverId: string,
): Promise<DriverRow | undefined> {
  const rows = await tx
    .select()
    .from(drivers)
    .where(eq(drivers.id, driverId))
    .limit(1);
  return rows[0];
}

export async function assignRideInTx(
  tx: Tx,
  rideId: string,
  driverId: string,
  finalFare: number,
): Promise<RideRow | undefined> {
  const updated = await tx
    .update(rides)
    .set({
      status: 'assigned',
      assignedDriverId: driverId,
      finalFare,
      biddingEndsAt: null,
    })
    .where(eq(rides.id, rideId))
    .returning();
  return updated[0];
}

export async function acceptBidInTx(
  tx: Tx,
  bidId: string,
): Promise<BidRow | undefined> {
  const updated = await tx
    .update(bids)
    .set({ status: 'accepted', updatedAt: new Date() })
    .where(eq(bids.id, bidId))
    .returning();
  return updated[0];
}

export async function rejectOtherBidsInTx(
  tx: Tx,
  rideId: string,
  winningBidId: string,
): Promise<BidRow[]> {
  return tx
    .update(bids)
    .set({ status: 'rejected', updatedAt: new Date() })
    .where(
      and(
        eq(bids.rideId, rideId),
        ne(bids.id, winningBidId),
        eq(bids.status, 'active'),
      ),
    )
    .returning();
}

export async function setDriverOnRideInTx(
  tx: Tx,
  driverId: string,
): Promise<void> {
  await tx
    .update(drivers)
    .set({ status: 'on_ride' })
    .where(eq(drivers.id, driverId));
}

// --- Withdraw-all (driver going offline) -----------------------------------

export async function expireDriverActiveBids(driverId: string): Promise<{
  bidId: string;
  rideId: string;
}[]> {
  // Only expire bids attached to rides still in the bidding phase — bids on
  // already-assigned/cancelled rides are not "active" anyway, but we belt-and-suspenders
  // by filtering on the bid's own status too.
  const ridesInBidding = await db
    .select({ id: rides.id })
    .from(rides)
    .where(eq(rides.status, 'bidding'));
  const biddingRideIds = ridesInBidding.map((r) => r.id);
  if (biddingRideIds.length === 0) return [];

  const updated = await db
    .update(bids)
    .set({ status: 'expired', updatedAt: new Date() })
    .where(
      and(
        eq(bids.driverId, driverId),
        eq(bids.status, 'active'),
        inArray(bids.rideId, biddingRideIds),
      ),
    )
    .returning({ id: bids.id, rideId: bids.rideId });

  return updated.map((r) => ({ bidId: r.id, rideId: r.rideId }));
}

// --- Helper for assignment broadcast ---------------------------------------

export async function getDriverWithUser(
  driverId: string,
): Promise<{ driver: DriverRow; user: UserRow } | null> {
  const rows = await db
    .select({ driver: drivers, user: users })
    .from(drivers)
    .innerJoin(users, eq(drivers.userId, users.id))
    .where(eq(drivers.id, driverId))
    .limit(1);
  const row = rows[0];
  return row ? { driver: row.driver, user: row.user } : null;
}

// Enriched join used by the post-accept broadcast: pulls vehicle + phone +
// rating in a single round-trip so RideAssigned can carry everything the
// rider tracking screen needs without follow-up REST calls.
export interface AssignedDriverInfo {
  id: string;
  userId: string;
  name: string;
  phone: string;
  rating: number;
  vehicleModel: string;
  vehicleNo: string;
}

export async function getAssignedDriverInfo(
  driverId: string,
): Promise<AssignedDriverInfo | null> {
  const rows = await db
    .select({
      id: drivers.id,
      userId: drivers.userId,
      vehicleModel: drivers.vehicleModel,
      vehicleNo: drivers.vehicleNo,
      driverRating: drivers.rating,
      name: users.name,
      phone: users.phone,
    })
    .from(drivers)
    .innerJoin(users, eq(drivers.userId, users.id))
    .where(eq(drivers.id, driverId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId,
    name: row.name ?? '',
    phone: row.phone,
    rating: Number(row.driverRating),
    vehicleModel: row.vehicleModel,
    vehicleNo: row.vehicleNo,
  };
}

export async function getDriverUserIdsByIds(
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

// Postgres unique-violation error code.
export function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code: unknown }).code === '23505'
  );
}

// re-exports for service convenience
export type { BidRow, DriverRow, RideRow, UserRow };
