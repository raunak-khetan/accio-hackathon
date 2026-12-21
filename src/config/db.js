import pg from 'pg';
import { config } from './index.js';

const { Pool, types } = pg;

// Parse Postgres int8/bigint (OID 20) as JS Number so paise totals are integers, not strings
types.setTypeParser(20, Number);

export const pool = new Pool({ connectionString: config.databaseUrl });

export async function withTx(callback) {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Transaction failed and rollback could not complete',
      );
    }

    throw error;
  } finally {
    client.release();
  }
}
