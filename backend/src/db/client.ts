import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { schema } from './schema';

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
});

pool.on('error', (err) => {
  logger.warn({ err: err.message }, 'pg pool error');
});

export const db = drizzle(pool, { schema });

void (async () => {
  try {
    const client = await pool.connect();
    try {
      await client.query('SELECT 1');
      logger.info('postgres connected');
    } finally {
      client.release();
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    logger.warn({ err: message }, 'postgres initial connection failed; continuing without db');
  }
})();
