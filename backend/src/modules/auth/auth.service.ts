import { eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { drivers, users } from '../../db/schema';
import { verifyFirebaseIdToken } from '../../config/firebase';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../../utils/jwt';
import { OtpInvalidError, UnauthorizedError } from '../../errors';
import type { AuthTokens, User, UserRole } from '../../shared/types';

interface UserRow {
  id: string;
  phone: string;
  name: string | null;
  rating: string;
  createdAt: Date;
}

function toUser(row: UserRow): User {
  return {
    id: row.id,
    phone: row.phone,
    name: row.name,
    rating: Number(row.rating),
    createdAt: row.createdAt.toISOString(),
  };
}

async function findUserByPhone(phone: string): Promise<UserRow | undefined> {
  const rows = await db.select().from(users).where(eq(users.phone, phone)).limit(1);
  return rows[0];
}

async function getOrCreateUserByPhone(phone: string): Promise<UserRow> {
  const existing = await findUserByPhone(phone);
  if (existing) return existing;

  try {
    const inserted = await db.insert(users).values({ phone }).returning();
    const row = inserted[0];
    if (!row) throw new Error('failed to insert user');
    return row;
  } catch (err) {
    // Two simultaneous first-time logins for the same phone race the INSERT;
    // recover from the unique-constraint violation by re-fetching the winning row.
    const refetched = await findUserByPhone(phone);
    if (refetched) return refetched;
    throw err;
  }
}

async function resolveRole(userId: string): Promise<UserRole> {
  const rows = await db
    .select({ id: drivers.id })
    .from(drivers)
    .where(eq(drivers.userId, userId))
    .limit(1);
  return rows[0] ? 'driver' : 'rider';
}

export async function verifyOtp(
  phone: string,
  firebaseIdToken: string,
): Promise<{ user: User; tokens: AuthTokens }> {
  let decoded: { uid: string; phoneNumber?: string };
  try {
    decoded = await verifyFirebaseIdToken(firebaseIdToken);
  } catch {
    throw new OtpInvalidError();
  }

  if (!decoded.phoneNumber || decoded.phoneNumber !== phone) {
    throw new OtpInvalidError();
  }

  const userRow = await getOrCreateUserByPhone(phone);
  const role = await resolveRole(userRow.id);

  const accessToken = signAccessToken({ sub: userRow.id, role });
  const refreshToken = signRefreshToken({ sub: userRow.id });

  return {
    user: toUser(userRow),
    tokens: { accessToken, refreshToken },
  };
}

export async function refreshAccess(refreshToken: string): Promise<{ accessToken: string }> {
  let sub: string;
  try {
    ({ sub } = verifyRefreshToken(refreshToken));
  } catch {
    throw new UnauthorizedError('Invalid refresh token', undefined, 'REFRESH_INVALID');
  }

  const rows = await db.select({ id: users.id }).from(users).where(eq(users.id, sub)).limit(1);
  const userRow = rows[0];
  if (!userRow) {
    throw new UnauthorizedError('User not found', undefined, 'REFRESH_INVALID');
  }

  const role = await resolveRole(userRow.id);
  const accessToken = signAccessToken({ sub: userRow.id, role });
  return { accessToken };
}
