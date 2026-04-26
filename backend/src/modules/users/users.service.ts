import { eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { users } from '../../db/schema';
import { NotFoundError } from '../../errors';
import type { User } from '../../shared/types';

type UserRow = typeof users.$inferSelect;

function toUser(row: UserRow): User {
  return {
    id: row.id,
    phone: row.phone,
    name: row.name,
    rating: Number(row.rating),
    createdAt: row.createdAt.toISOString(),
  };
}

export async function getUserById(userId: string): Promise<User> {
  const rows = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const row = rows[0];
  if (!row) {
    throw new NotFoundError('User not found');
  }
  return toUser(row);
}

export async function updateUser(
  userId: string,
  patch: { name?: string },
): Promise<User> {
  const updates: { name?: string } = {};
  if (patch.name !== undefined) {
    updates.name = patch.name;
  }

  if (Object.keys(updates).length === 0) {
    return getUserById(userId);
  }

  const rows = await db
    .update(users)
    .set(updates)
    .where(eq(users.id, userId))
    .returning();

  const row = rows[0];
  if (!row) {
    throw new NotFoundError('User not found');
  }
  return toUser(row);
}

export async function setFcmToken(userId: string, token: string): Promise<void> {
  const rows = await db
    .update(users)
    .set({ fcmToken: token })
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  if (!rows[0]) {
    throw new NotFoundError('User not found');
  }
}
