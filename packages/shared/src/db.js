import pg from 'pg';

const { Pool } = pg;

export function createDbPool({ connectionString, logger = null, max = 10 }) {
  if (!connectionString) {
    throw new Error('createDbPool requires connectionString');
  }

  const pool = new Pool({
    connectionString,
    max,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
  });

  pool.on('error', (err) => {
    if (logger) {
      logger.error({ err }, 'unexpected PostgreSQL idle client error');
    }
  });

  return pool;
}

export async function checkDbHealth(pool) {
  await pool.query('SELECT 1');
}

