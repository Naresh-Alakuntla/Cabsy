import { eq } from 'drizzle-orm';
import { getApps } from 'firebase-admin/app';
import { getMessaging } from 'firebase-admin/messaging';
import { db } from '../db/client';
import { users } from '../db/schema';
import { logger } from '../config/logger';

interface PushPayload {
  title: string;
  body: string;
  data?: Record<string, string>;
}

// Best-effort push: never throw, never block the primary flow.
export async function sendNotification(
  userId: string,
  payload: PushPayload,
): Promise<void> {
  try {
    if (getApps().length === 0) {
      logger.debug({ userId }, 'push: firebase admin not initialized, skipping');
      return;
    }

    const rows = await db
      .select({ fcmToken: users.fcmToken })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    const token = rows[0]?.fcmToken;
    if (!token) {
      logger.debug({ userId }, 'push: no fcm token registered, skipping');
      return;
    }

    await getMessaging().send({
      token,
      notification: { title: payload.title, body: payload.body },
      data: payload.data ?? {},
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ err: message, userId }, 'push: send failed');
  }
}
