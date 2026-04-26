import { and, eq, lt, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { bids, rides } from '../db/schema';
import { logger } from '../config/logger';
import { getIo } from '../realtime/socket';
import { Rooms, ServerEvents } from '../shared/events';
import type { RideExpiredPayload } from '../shared/types';
import { sendNotification } from '../services/push';

interface ExpiredRide {
  rideId: string;
  riderId: string;
  bidCount: number;
}

export async function expireBiddingRidesOnce(): Promise<number> {
  logger.debug('bidWindow tick start');

  const now = new Date();
  const due = await db
    .select({ id: rides.id, riderId: rides.riderId })
    .from(rides)
    .where(and(eq(rides.status, 'bidding'), lt(rides.biddingEndsAt, now)));

  if (due.length === 0) {
    logger.debug({ expired: 0 }, 'bidWindow tick end');
    return 0;
  }

  const expired: ExpiredRide[] = [];

  for (const candidate of due) {
    try {
      const flipped = await db.transaction(async (tx) => {
        // Re-check status under the transaction to avoid racing with rider:acceptBid
        // (which sets status=assigned) or with any other expiry tick.
        const fresh = await tx
          .select({ id: rides.id, status: rides.status, riderId: rides.riderId })
          .from(rides)
          .where(eq(rides.id, candidate.id))
          .limit(1);
        const row = fresh[0];
        if (!row || row.status !== 'bidding') return null;

        // Count bids inside the same tx so the no_bids/no_acceptance reason
        // accurately reflects the world at expiry time.
        const countRows = await tx
          .select({ c: sql<number>`count(*)::int` })
          .from(bids)
          .where(eq(bids.rideId, candidate.id));
        const bidCount = countRows[0]?.c ?? 0;

        await tx.update(rides).set({ status: 'expired' }).where(eq(rides.id, candidate.id));
        await tx
          .update(bids)
          .set({ status: 'expired' })
          .where(and(eq(bids.rideId, candidate.id), eq(bids.status, 'active')));

        return { rideId: row.id, riderId: row.riderId, bidCount };
      });

      if (flipped) expired.push(flipped);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn({ err: message, rideId: candidate.id }, 'failed to expire ride');
    }
  }

  if (expired.length > 0) {
    try {
      const io = getIo();
      for (const e of expired) {
        const reason: RideExpiredPayload['reason'] =
          e.bidCount === 0 ? 'no_bids' : 'no_acceptance';
        const payload: RideExpiredPayload = { rideId: e.rideId, reason };
        io.to(Rooms.ride(e.rideId)).emit(ServerEvents.RideExpired, payload);
        io.to(Rooms.user(e.riderId)).emit(ServerEvents.RideExpired, payload);

        void sendNotification(e.riderId, {
          title: reason === 'no_bids' ? 'No drivers available' : 'Bidding ended',
          body:
            reason === 'no_bids'
              ? 'Please try again.'
              : 'No bid was accepted in time.',
          data: { rideId: e.rideId },
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn({ err: message }, 'failed to broadcast ride expiry');
    }
  }

  logger.debug({ expired: expired.length }, 'bidWindow tick end');
  return expired.length;
}

export function startBidWindowJob(intervalMs: number = 5000): NodeJS.Timeout {
  return setInterval(() => {
    const startedAt = Date.now();
    void expireBiddingRidesOnce()
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        logger.warn({ err: message }, 'bidWindow tick failed');
      })
      .finally(() => {
        const took = Date.now() - startedAt;
        if (took > intervalMs) {
          logger.warn({ took, intervalMs }, 'bidWindow tick exceeded interval');
        }
      });
  }, intervalMs);
}

export function stopBidWindowJob(handle: NodeJS.Timeout): void {
  clearInterval(handle);
}
