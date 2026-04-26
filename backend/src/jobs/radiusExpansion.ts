import { and, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { db } from '../db/client';
import { rides } from '../db/schema';
import { logger } from '../config/logger';
import { env } from '../config/env';
import { broadcastRideRequest } from '../services/dispatch';
import { rideMapper } from '../modules/rides/rides.service';

const EXPANDED_RADIUS_KM = 10;

export async function expandStalledRidesOnce(): Promise<number> {
  logger.debug('radiusExpansion tick start');

  const now = new Date();
  const cutoff = new Date(now.getTime() - env.DISPATCH_EXPAND_AFTER_MS);

  const due = await db
    .select()
    .from(rides)
    .where(
      and(
        eq(rides.status, 'bidding'),
        isNull(rides.dispatchExpandedAt),
        lt(rides.createdAt, cutoff),
        gt(rides.biddingEndsAt, now),
      ),
    );

  if (due.length === 0) {
    logger.debug({ expanded: 0 }, 'radiusExpansion tick end');
    return 0;
  }

  let expanded = 0;
  for (const row of due) {
    const ride = rideMapper.mapRow(row);
    try {
      const notified = await broadcastRideRequest(ride, EXPANDED_RADIUS_KM);
      logger.info(
        { rideId: ride.id, notified, radiusKm: EXPANDED_RADIUS_KM },
        'radius expanded',
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn({ err: message, rideId: ride.id }, 'radius expansion broadcast failed');
    }

    // Stamp regardless of broadcast outcome so we don't re-attempt every tick.
    try {
      await db
        .update(rides)
        .set({ dispatchExpandedAt: sql`now()` })
        .where(eq(rides.id, ride.id));
      expanded += 1;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn(
        { err: message, rideId: ride.id },
        'failed to set dispatchExpandedAt',
      );
    }
  }

  logger.debug({ expanded }, 'radiusExpansion tick end');
  return expanded;
}

export function startRadiusExpansionJob(intervalMs: number = 5000): NodeJS.Timeout {
  return setInterval(() => {
    const startedAt = Date.now();
    void expandStalledRidesOnce()
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        logger.warn({ err: message }, 'radiusExpansion tick failed');
      })
      .finally(() => {
        const took = Date.now() - startedAt;
        if (took > intervalMs) {
          logger.warn({ took, intervalMs }, 'radiusExpansion tick exceeded interval');
        }
      });
  }, intervalMs);
}

export function stopRadiusExpansionJob(handle: NodeJS.Timeout): void {
  clearInterval(handle);
}
