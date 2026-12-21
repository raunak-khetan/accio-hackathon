import { pool } from '../config/db.js';

export async function findPendingOffersByRider(riderId, db = pool) {
  const { rows } = await db.query(
    `SELECT id AS offer_id, order_id
     FROM offers
     WHERE rider_id = $1
       AND status = 'PENDING'
       AND expires_at > now()
     ORDER BY offered_at ASC`,
    [riderId],
  );

  return rows;
}
