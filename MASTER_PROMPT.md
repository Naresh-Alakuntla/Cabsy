# CABSY — MASTER BUILD PROMPT

You are building **Cabsy**, a ride-hailing app whose differentiator is an **open-bid marketplace**: riders post a trip, nearby drivers bid live, the rider picks a bid, and the ride is assigned. Every decision below is locked. Do not relitigate them. Where a decision is not specified, exercise judgment consistent with the stated personality and quality bar.

---

## 1. Project shape

- **Two mobile apps**: `rider-app`, `driver-app` (React Native CLI, bare workflow — not Expo)
- **One backend**: Node.js + TypeScript + Express + Socket.IO
- **Managed Postgres** via Supabase (DB only — no Supabase auth, realtime, or storage)
- **Redis** for driver geo + pub/sub (Upstash in prod, local in dev)
- **Auth**: Firebase OTP for phone verification → backend issues its own JWT (access + refresh)
- **Monorepo** with pnpm workspaces

---

## 2. Locked tech stack

| Layer | Choice |
|---|---|
| Backend runtime | Node.js 20 + TypeScript (strict) |
| HTTP framework | Express |
| Realtime | Socket.IO (rooms, ack callbacks) |
| ORM | Drizzle |
| DB driver | `pg` (node-postgres) |
| Database | Supabase Postgres + PostGIS extension enabled |
| Cache / GEO / pub-sub | Redis (Upstash) |
| Auth provider | Firebase Auth (phone OTP only) |
| JWT | `jsonwebtoken`, RS256, 15min access / 30d refresh |
| Validation | Zod (shared schemas) |
| Logger | Pino |
| Mobile | React Native CLI 0.74+, TypeScript |
| RN navigation | `@react-navigation/native` (stack + tabs) |
| RN state | Zustand |
| RN maps | `react-native-maps` (Google Maps SDK) |
| RN location | `react-native-geolocation-service` |
| RN push | `@react-native-firebase/messaging` |
| RN socket | `socket.io-client` |
| RN motion | `react-native-reanimated` v3 + `react-native-gesture-handler` |
| RN list | `@shopify/flash-list` |
| RN bottom sheet | `@gorhom/bottom-sheet` |
| Icons | Phosphor (multiple weights) |
| **No UI kit** | Do not use NativeBase, RN Paper, RN Elements, Tamagui defaults |

---

## 3. Repository structure

```
cabsy/
├── backend/
│   ├── src/
│   │   ├── config/        env, db, redis, firebase-admin
│   │   ├── modules/
│   │   │   ├── auth/      Firebase OTP verify → JWT issue/refresh
│   │   │   ├── users/
│   │   │   ├── drivers/   onboarding, online/offline, KYC
│   │   │   ├── rides/     create, dispatch, accept, cancel, complete
│   │   │   ├── bids/      place, revise, list
│   │   │   └── ratings/
│   │   ├── realtime/
│   │   │   ├── socket.ts  Socket.IO server + JWT auth middleware
│   │   │   ├── handlers/  one file per event group
│   │   │   └── rooms.ts   room naming helpers
│   │   ├── services/
│   │   │   ├── dispatch.ts  nearest-driver query + broadcast
│   │   │   ├── fare.ts      suggested fare calc
│   │   │   └── geo.ts       Redis GEO wrappers
│   │   ├── jobs/          bid window expiry, ride timeout
│   │   ├── middleware/
│   │   ├── db/
│   │   │   ├── schema.ts        Drizzle schema
│   │   │   ├── migrations/      generated SQL
│   │   │   └── client.ts        pg Pool + drizzle instance
│   │   └── server.ts
│   └── package.json
│
├── apps/
│   ├── rider-app/
│   └── driver-app/         each: src/{screens,components,store,api,socket,navigation,theme}
│
└── shared/
    ├── types/              Ride, Bid, User, Driver, RideStatus, BidStatus
    ├── events.ts           Socket event name constants — single source of truth
    └── schemas/            Zod validation schemas reused on both ends
```

---

## 4. Database schema (Drizzle, Postgres + PostGIS)

```
users         (id, phone UNIQUE, name, rating NUMERIC(2,1) DEFAULT 5.0, created_at)
drivers       (id, user_id FK, license_no, vehicle_no, vehicle_model,
               status ENUM[offline,online,on_ride] DEFAULT offline,
               rating NUMERIC(2,1) DEFAULT 5.0, kyc_verified BOOL DEFAULT false)
rides         (id, rider_id FK,
               pickup_lat, pickup_lng, pickup_address,
               drop_lat, drop_lng, drop_address,
               distance_km NUMERIC, suggested_fare INT,
               status ENUM[searching,bidding,assigned,started,completed,cancelled,expired],
               assigned_driver_id FK NULLABLE, final_fare INT NULLABLE,
               bidding_ends_at TIMESTAMPTZ,
               created_at, started_at, completed_at)
bids          (id, ride_id FK, driver_id FK, amount INT,
               status ENUM[active,accepted,rejected,expired],
               created_at, updated_at,
               UNIQUE(ride_id, driver_id))
ratings       (id, ride_id FK, by_user_id FK, for_user_id FK,
               stars INT CHECK 1..5, comment TEXT NULLABLE)
```

Driver live locations live in **Redis only**: `GEOADD drivers:online {lng} {lat} {driverId}`. Heartbeat every 4 seconds while online; TTL-evict stale entries after 15s.

---

## 5. Socket.IO event contract

Define all event names as constants in `shared/events.ts`. Both ends import the same module.

**Authentication**: client sends JWT in `socket.handshake.auth.token`. Server verifies on connect, attaches `userId` and `role` to socket.

**Rooms**:
- `user:{userId}` — every authed user joins their own room on connect
- `ride:{rideId}` — joined by rider + all drivers who received the dispatch
- `drivers:area:{geoHash}` — broad broadcast bucket (optional, future use)

**Client → Server**
| Event | Payload | Notes |
|---|---|---|
| `driver:goOnline` | `{}` | Adds driver to Redis GEO |
| `driver:goOffline` | `{}` | Removes from GEO, withdraws active bids |
| `driver:locationUpdate` | `{ lat, lng }` | Heartbeat, every 4s when online |
| `driver:placeBid` | `{ rideId, amount }` | Subject to floor + ceiling validation |
| `driver:reviseBid` | `{ rideId, amount }` | **Downward only**. Reject if amount ≥ current |
| `rider:acceptBid` | `{ rideId, bidId }` | Triggers transactional assignment |
| `rider:cancelRide` | `{ rideId }` | |
| `ride:completeByDriver` | `{ rideId }` | Driver marks ride complete |

**Server → Client**
| Event | Payload | Recipients |
|---|---|---|
| `ride:newRequest` | full ride DTO + suggested fare | dispatched drivers |
| `ride:bidUpdate` | full sorted bid list for the ride | rider + all bidding drivers |
| `ride:assigned` | winning bid + driver DTO + ride DTO | rider + winning driver |
| `ride:bidLost` | `{ rideId }` | losing drivers |
| `ride:expired` | `{ rideId, reason }` | rider |
| `ride:cancelled` | `{ rideId, by }` | counter-party |
| `driver:locationUpdate` | `{ rideId, lat, lng }` | rider, after assignment only |

All write events use ack callbacks for confirmation. Rate-limit `driver:locationUpdate` server-side to 1/second per driver.

---

## 6. REST endpoints (non-realtime)

```
POST   /auth/otp/request          { phone }
POST   /auth/otp/verify           { phone, firebaseIdToken } → { accessToken, refreshToken, user }
POST   /auth/refresh              { refreshToken } → { accessToken }
GET    /me
PATCH  /me                        { name? }
POST   /drivers/onboard           { license, vehicle... }
POST   /rides                     { pickup, drop } → { rideId, suggestedFare, biddingEndsAt }
GET    /rides/:id
GET    /rides/history
POST   /rides/:id/rate            { stars, comment? }
```

JWT required on all except `/auth/*`. Standard error envelope: `{ error: { code, message } }`.

---

## 7. Bid system rules (locked)

- **Bidding window**: 60 seconds from ride creation
- **Search radius**: 5km initial; if zero bids after 30s, expand to 10km and re-broadcast
- **Bid floor**: 70% of suggested fare. Reject below
- **Bid ceiling**: 150% of suggested fare. Reject above
- **One active bid per (driver, ride)** — `UNIQUE(ride_id, driver_id)`
- **Revisions**: downward only. Cannot withdraw once placed
- **Open bids**: drivers see anonymized list of competing bids (`Driver · 4.8★ · ₹240`)
- **No auto-resort** on rider's screen when new lower bid arrives — disorienting. Resort only on user pull-to-refresh or window close
- **Acceptance**: transactional — set ride.status=`assigned`, accepted bid.status=`accepted`, all other bids on the ride → `rejected`. Use SELECT FOR UPDATE to avoid double-accept
- **Window expiry with no acceptance**: ride.status → `expired`, rider notified
- **No bids placed in window**: ride.status → `expired`, rider sees "no drivers available, try again"
- **Payment (MVP)**: cash only. Driver marks complete; rider confirms in-app; rating prompt follows. Online payments deferred to v2

---

## 8. Build order — do not parallelize apps with backend until step 7 is done

1. Backend skeleton: Express + TS + Drizzle + Redis + Socket.IO + health check
2. Auth module: Firebase OTP verify → JWT issue/refresh
3. Driver online/offline + location heartbeat → Redis GEO
4. Ride creation + suggested fare + dispatch (no bidding yet, just push to drivers)
5. Bid place / revise / live broadcast
6. Accept bid transaction + winner/loser notifications
7. Timeouts: 60s bid window job, 30s radius expansion, ride request expiry
8. Rider app: auth → home → book → bid screen → tracking → history
9. Driver app: auth → onboarding → online toggle → incoming ride → bid screen → tracking
10. Live tracking post-assignment + ride start/end + cash collection
11. Ratings + ride history detail
12. Push notifications for backgrounded apps + error/empty states polish

Manually test backend through step 7 with `curl` + a Socket.IO test client before touching RN.

---

## 9. Design system

### Personality
**Calm, confident marketplace.** Not Uber-cold, not Lyft-playful, not auction-frenzy. The bid screen is where users will spend the most emotional energy — design for *deliberation*, not urgency. Think how a thoughtful trading app handles live numbers: data moves, interface doesn't shout.

### Palette — "Dusk" (locked)
```
--bg-primary       #0E1726   deep navy, primary background
--bg-surface       #18233A   raised surfaces (cards, sheets)
--bg-elevated      #1F2D47   modals, hovered states
--ink-primary      #F4EFE6   warm ivory, primary text
--ink-secondary    #B8B5AD   muted text, captions
--ink-tertiary     #6E6B66   disabled, hint text
--accent           #C9A961   muted gold — winning bid, selected, primary CTA
--accent-pressed   #B08F4D
--success          #6FA37F   subtle green, ride completed
--warning          #D4A14A
--danger           #C46A5C   muted terracotta — cancellations only
--divider          rgba(244,239,230,0.08)
```
Light mode: deferred to v2. Ship dark-first.

### Typography
- **Display / numbers**: General Sans (Fontshare, free). Weights: 500, 600, 700. Use **tabular figures** for prices/ETAs
- **Body**: General Sans 400/500. Fall back to system font stack
- **Do NOT use Inter**

Type scale (px / line-height):
```
display-xl   48 / 52   weight 600  — bid amount on rider screen
display-lg   32 / 38   weight 600  — primary fare displays
heading      22 / 28   weight 600
title        18 / 24   weight 500
body         15 / 22   weight 400
caption      13 / 18   weight 500
micro        11 / 14   weight 500   uppercase, tracking 0.06em
```
Price is **always** the largest type on its screen.

### Spacing scale
`4, 8, 12, 16, 20, 24, 32, 40, 56, 80` — pick from this set, no off-scale values.

### Radius
`6` (chips), `10` (inputs), `14` (cards), `20` (sheets). No `rounded-full` except avatars.

### Motion
- Default: 200ms ease-out for state, 350ms ease-out for screen transitions
- New bid arrival: slide-up 16px + fade, 200ms, **no bounce/spring**
- Sheet pulls: gesture-driven via Reanimated, native feel
- **Never spring on numbers.** Prices update with a 120ms cross-fade, not a tick animation
- One spinner allowed: app cold boot. Everywhere else: skeleton shimmer

### Iconography
Phosphor (`phosphor-react-native`). Use `regular` weight by default, `fill` only for selected states. Stroke width consistent across screens.

---

## 10. Key screen specifications

### Rider — Bid screen (the hero)
- Map: top 30%, shows pickup pin and a soft radius indicator
- Bid sheet: bottom 70%, draggable, fully expandable
- **Header inside sheet**: "Choose your driver" + thin progress bar (countdown), no big timer numbers
- **Bid rows** (not cards):
  - Left: 36px avatar, name, rating row underneath
  - Middle: vehicle model + plate + ETA, all in caption type
  - Right: `₹287` in `display-lg`, tabular figures
  - Lowest bid: 2px left edge stripe in `--accent`
- Tap row → expands inline to show: total trip ETA, completed rides, primary "Accept ₹287" button
- New bids slide up from the bottom of the list, do **not** auto-resort
- Empty state (first 8 seconds): "Sent to nearby drivers" with subtle pulsing pickup pin on map
- Use FlashList

### Rider — Booking screen
- Pickup + drop inputs **on top of** the map (floating card), not below
- Recent locations as horizontal chip row below inputs
- Primary action button at bottom is full-width, 56px tall, label is **the price estimate**: `Request bids · est. ₹240–290`. Button is information.

### Driver — Incoming ride (interrupt screen)
- Full-screen takeover, **not** red, no alarm
- Map preview top half showing pickup → drop polyline
- Below: distance to pickup, trip distance, suggested fare, rider rating + name
- Two actions stacked: `Place bid` (primary, gold), `Skip` (tertiary text)
- 15-second decision timer as 2px horizontal bar at top, not a circle

### Driver — Bid screen
- Top strip: pickup → drop summary (icon + address truncated), no full map
- Middle: **bid input as a slider** with snap labels at -10%, suggested, +10%. Tap on the value to type manually
- Below slider: "Lowest bid: ₹240 · You are #3" — flat sentence, no color alarm
- Below: anonymized live list of other bids
- Primary button: `Place bid · ₹260`

### Driver — Home (online)
- Full-screen map with driver's location centered
- Top-right: status pill `Online ●` (gold dot)
- Bottom: today's earnings card (collapsible), ride count, hours online
- Big toggle to go offline at the bottom — easy to find, not buried

---

## 11. Microcopy voice

Calm operator. Not marketer, not chummy.

| Don't write | Do write |
|---|---|
| "Finding drivers near you... 🔍" | "Sent to nearby drivers" |
| "Awesome! Ride confirmed!" | "Confirmed. Driver arriving in 4 min" |
| "Oops! Something went wrong" | "Couldn't reach driver. Try again?" |
| "Place your bid now!" | "Your bid" |
| "You won the ride! 🎉" | "Ride assigned. Head to pickup." |

No exclamation marks. No emojis in UI. Sentence case for all buttons except brand wordmark.

---

## 12. Anti-patterns — actively avoid

- Glassmorphism, frosted gradients, gradient hero headers
- Generic "rounded-2xl shadow-lg bg-white" card spam
- 3D-blob illustrations from undraw/Storyset/similar
- Emojis as UI elements
- Six shades of grey with no system
- Lucide icons (everyone uses them — Phosphor instead)
- Inter as the typeface
- Centered-everything layouts; use the left edge
- Auto-sorting financial lists in real-time
- Spring/bounce animations on prices, ETAs, numbers
- Big circular countdown timers (anxiety-inducing)
- Spinner for anything except cold boot
- Any UI library's default theme — build primitives, do not reach for NativeBase/Paper/Elements
- Modal dialogs for confirmation on common actions — use inline expansion or bottom sheets
- "Decline" wording — use "Skip"
- Lorem-tone copy

---

## 13. Quality bar

- TypeScript strict mode on, no `any` outside justified comments
- Zod-validated boundaries: every REST input, every Socket payload
- Database access only through Drizzle, no raw SQL except migrations and the geo nearest-driver query (which is PostGIS or Redis GEO)
- Indexes on: `rides(rider_id, status)`, `rides(assigned_driver_id, status)`, `bids(ride_id, status)`, `bids(driver_id)`
- All amounts in **integer paise/cents**, never floats
- All timestamps `TIMESTAMPTZ`, all client display in user's local TZ
- Error envelope consistent: `{ error: { code, message, details? } }`
- Connection pooling: small pool (max 10) on Supabase pooled connection (port 6543)
- Migrations use direct connection (port 5432)
- React Native: every screen has loading, empty, and error states. No screen ships without all three
- Accessibility: minimum tap target 44x44, all prices and ETAs have `accessibilityLabel`, color is never the only state indicator

---

## 14. What you decide vs. what is locked

**Locked** (do not change without explicit instruction): tech stack, palette (Dusk), typography family, bid rules (60s, 70%-150%, downward-only revision), open-bid model, dark-first, no UI kit, RN CLI not Expo.

**Your judgment**: file naming within modules, component decomposition, exact animation timings within stated ranges, exact illustration style for empty states (must not be generic 3D blobs), copy variations within the stated voice, error code taxonomy.

---

## 15. Deliverable expectation per phase

When asked to build a phase, deliver:
1. Working code passing TypeScript strict
2. A short test plan describing how to verify the phase manually
3. A list of files added/changed
4. Any deviations from this brief, with reason

Do not generate planning docs, status reports, or summary markdown files unless explicitly asked. Do not add comments explaining what well-named code already says. Comments only for non-obvious *why*.

Begin when instructed with "start phase N". Default starting phase is 1.
