import {
  boolean,
  check,
  customType,
  doublePrecision,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// PostGIS geography(Point, 4326) — Drizzle has no first-class type; opaque
// passthrough is sufficient because all reads/writes go through raw SQL in
// services/geo.ts (ST_MakePoint / ST_X / ST_Y / ST_DWithin).
const geographyPoint = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'geography(Point, 4326)';
  },
});

export const driverStatusEnum = pgEnum('driver_status', ['offline', 'online', 'on_ride']);

export const rideStatusEnum = pgEnum('ride_status', [
  'searching',
  'bidding',
  'assigned',
  'started',
  'completed',
  'cancelled',
  'expired',
]);

export const bidStatusEnum = pgEnum('bid_status', ['active', 'accepted', 'rejected', 'expired']);

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  phone: text('phone').notNull().unique(),
  name: text('name'),
  rating: numeric('rating', { precision: 2, scale: 1 }).default('5.0').notNull(),
  fcmToken: text('fcm_token'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const drivers = pgTable(
  'drivers',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' })
      .unique(),
    licenseNo: text('license_no').notNull(),
    vehicleNo: text('vehicle_no').notNull(),
    vehicleModel: text('vehicle_model').notNull(),
    status: driverStatusEnum('status').default('offline').notNull(),
    rating: numeric('rating', { precision: 2, scale: 1 }).default('5.0').notNull(),
    kycVerified: boolean('kyc_verified').default(false).notNull(),
    location: geographyPoint('location'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    statusIdx: index('drivers_status_idx').on(t.status),
    locationGist: index('drivers_location_gist').using('gist', t.location),
  }),
);

export const rides = pgTable(
  'rides',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    riderId: uuid('rider_id')
      .notNull()
      .references(() => users.id),
    pickupLat: doublePrecision('pickup_lat').notNull(),
    pickupLng: doublePrecision('pickup_lng').notNull(),
    pickupAddress: text('pickup_address').notNull(),
    dropLat: doublePrecision('drop_lat').notNull(),
    dropLng: doublePrecision('drop_lng').notNull(),
    dropAddress: text('drop_address').notNull(),
    distanceKm: numeric('distance_km', { precision: 6, scale: 2 }).notNull(),
    suggestedFare: integer('suggested_fare').notNull(),
    status: rideStatusEnum('status').default('searching').notNull(),
    assignedDriverId: uuid('assigned_driver_id').references(() => drivers.id),
    finalFare: integer('final_fare'),
    biddingEndsAt: timestamp('bidding_ends_at', { withTimezone: true }),
    dispatchExpandedAt: timestamp('dispatch_expanded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => ({
    riderStatusIdx: index('rides_rider_status_idx').on(t.riderId, t.status),
    assignedDriverStatusIdx: index('rides_assigned_driver_status_idx').on(
      t.assignedDriverId,
      t.status,
    ),
  }),
);

export const bids = pgTable(
  'bids',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    rideId: uuid('ride_id')
      .notNull()
      .references(() => rides.id, { onDelete: 'cascade' }),
    driverId: uuid('driver_id')
      .notNull()
      .references(() => drivers.id),
    amount: integer('amount').notNull(),
    status: bidStatusEnum('status').default('active').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    rideDriverUnique: unique('bids_ride_driver_unique').on(t.rideId, t.driverId),
    rideStatusIdx: index('bids_ride_status_idx').on(t.rideId, t.status),
    driverIdx: index('bids_driver_idx').on(t.driverId),
  }),
);

export const driverOnlineSessions = pgTable(
  'driver_online_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    driverId: uuid('driver_id')
      .notNull()
      .references(() => drivers.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
  },
  (t) => ({
    driverActiveIdx: index('driver_online_sessions_driver_active_idx').on(
      t.driverId,
      t.endedAt,
    ),
    startedIdx: index('driver_online_sessions_started_idx').on(t.startedAt),
  }),
);

export const ratings = pgTable(
  'ratings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    rideId: uuid('ride_id')
      .notNull()
      .references(() => rides.id),
    byUserId: uuid('by_user_id')
      .notNull()
      .references(() => users.id),
    forUserId: uuid('for_user_id')
      .notNull()
      .references(() => users.id),
    stars: integer('stars').notNull(),
    comment: text('comment'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    starsRange: check('ratings_stars_range', sql`${t.stars} >= 1 AND ${t.stars} <= 5`),
    rideIdx: index('ratings_ride_idx').on(t.rideId),
    forUserIdx: index('ratings_for_user_idx').on(t.forUserId),
  }),
);

export const schema = {
  users,
  drivers,
  driverOnlineSessions,
  rides,
  bids,
  ratings,
  driverStatusEnum,
  rideStatusEnum,
  bidStatusEnum,
};
