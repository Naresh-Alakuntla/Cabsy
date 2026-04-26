import { and, avg, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { drivers, ratings, rides, users } from '../../db/schema';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../errors';
import type { Rating } from '../../shared/types';

export interface RatingDto extends Rating {
  createdAt: string;
}

type RatingRow = typeof ratings.$inferSelect;

function toRatingDto(row: RatingRow): RatingDto {
  return {
    id: row.id,
    rideId: row.rideId,
    byUserId: row.byUserId,
    forUserId: row.forUserId,
    stars: row.stars,
    comment: row.comment,
    createdAt: row.createdAt.toISOString(),
  };
}

function roundToOneDecimal(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1);
}

export async function rateRide(
  callerUserId: string,
  rideId: string,
  stars: number,
  comment?: string,
): Promise<RatingDto> {
  const rideRows = await db.select().from(rides).where(eq(rides.id, rideId)).limit(1);
  const ride = rideRows[0];
  if (!ride) {
    throw new NotFoundError('Ride not found');
  }

  if (ride.status !== 'completed') {
    throw new ConflictError('Ride is not completed', undefined, 'RIDE_NOT_COMPLETED');
  }

  let forUserId: string;
  if (callerUserId === ride.riderId) {
    if (!ride.assignedDriverId) {
      throw new ForbiddenError();
    }
    const driverRows = await db
      .select({ userId: drivers.userId })
      .from(drivers)
      .where(eq(drivers.id, ride.assignedDriverId))
      .limit(1);
    const driverRow = driverRows[0];
    if (!driverRow) {
      throw new ForbiddenError();
    }
    forUserId = driverRow.userId;
  } else {
    if (!ride.assignedDriverId) {
      throw new ForbiddenError();
    }
    const driverRows = await db
      .select({ userId: drivers.userId })
      .from(drivers)
      .where(eq(drivers.id, ride.assignedDriverId))
      .limit(1);
    const driverRow = driverRows[0];
    if (!driverRow || driverRow.userId !== callerUserId) {
      throw new ForbiddenError();
    }
    forUserId = ride.riderId;
  }

  const existing = await db
    .select({ id: ratings.id })
    .from(ratings)
    .where(and(eq(ratings.rideId, rideId), eq(ratings.byUserId, callerUserId)))
    .limit(1);
  if (existing[0]) {
    throw new ConflictError('Already rated', undefined, 'ALREADY_RATED');
  }

  const inserted = await db.transaction(async (tx) => {
    const insertedRows = await tx
      .insert(ratings)
      .values({
        rideId,
        byUserId: callerUserId,
        forUserId,
        stars,
        comment: comment ?? null,
      })
      .returning();
    const row = insertedRows[0];
    if (!row) throw new Error('failed to insert rating');

    const avgRows = await tx
      .select({ avg: avg(ratings.stars) })
      .from(ratings)
      .where(eq(ratings.forUserId, forUserId));
    const avgValue = avgRows[0]?.avg;
    const nextRating = avgValue == null ? '5.0' : roundToOneDecimal(Number(avgValue));

    await tx.update(users).set({ rating: nextRating }).where(eq(users.id, forUserId));

    return row;
  });

  return toRatingDto(inserted);
}
