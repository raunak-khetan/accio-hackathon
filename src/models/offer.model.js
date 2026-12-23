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

export async function hasPendingOfferForOrder(client, orderId) {
  const { rowCount } = await client.query(
    `SELECT 1
     FROM offers
     WHERE order_id = $1
       AND status = 'PENDING'
     LIMIT 1`,
    [orderId],
  );

  return rowCount > 0;
}

export async function hasRiderOfferForOrder(client, orderId, riderId) {
  const { rowCount } = await client.query(
    `SELECT 1
     FROM offers
     WHERE order_id = $1
       AND rider_id = $2
     LIMIT 1`,
    [orderId, riderId],
  );

  return rowCount > 0;
}

export async function countActivePendingOffersByRider(client, riderId) {
  const { rows } = await client.query(
    `SELECT COUNT(*)::int AS count
     FROM offers
     WHERE rider_id = $1
       AND status = 'PENDING'
       AND expires_at > now()`,
    [riderId],
  );

  return rows[0].count;
}

export async function insertPendingOffer(
  client,
  { orderId, riderId, ttlSeconds },
) {
  const { rows } = await client.query(
    `INSERT INTO offers (order_id, rider_id, status, expires_at)
     VALUES ($1, $2, 'PENDING', now() + make_interval(secs => $3))
     RETURNING id, order_id, rider_id, status, offered_at, expires_at`,
    [orderId, riderId, ttlSeconds],
  );

  return rows[0];
}

export async function findOfferById(offerId, db = pool) {
  const { rows } = await db.query(
    `SELECT id, order_id, rider_id, status, offered_at, expires_at, responded_at
     FROM offers
     WHERE id = $1`,
    [offerId],
  );

  return rows[0] ?? null;
}

export async function findOfferByIdForUpdate(client, offerId) {
  const { rows } = await client.query(
    `SELECT id, order_id, rider_id, status, offered_at, expires_at, responded_at,
            (expires_at <= now()) AS is_expired
     FROM offers
     WHERE id = $1
     FOR UPDATE`,
    [offerId],
  );

  return rows[0] ?? null;
}

export async function markOfferAccepted(client, offerId) {
  const { rows } = await client.query(
    `UPDATE offers
     SET status = 'ACCEPTED',
         responded_at = now()
     WHERE id = $1
       AND status = 'PENDING'
     RETURNING id, order_id, rider_id, status, offered_at, expires_at, responded_at`,
    [offerId],
  );

  return rows[0] ?? null;
}

export async function markOfferExpired(client, offerId) {
  const { rows } = await client.query(
    `UPDATE offers
     SET status = 'EXPIRED',
         responded_at = now()
     WHERE id = $1
       AND status = 'PENDING'
     RETURNING id, order_id`,
    [offerId],
  );

  return rows[0] ?? null;
}

export async function expireOfferIfDue(offerId, db = pool) {
  const { rows } = await db.query(
    `UPDATE offers
     SET status = 'EXPIRED',
         responded_at = now()
     WHERE id = $1
       AND status = 'PENDING'
       AND expires_at <= now()
     RETURNING order_id`,
    [offerId],
  );

  return rows[0] ?? null;
}

export async function expireStaleOffers(db = pool) {
  const { rows } = await db.query(
    `UPDATE offers
     SET status = 'EXPIRED',
         responded_at = now()
     WHERE status = 'PENDING'
       AND expires_at <= now() - interval '5 seconds'
     RETURNING id, order_id`,
  );

  return rows;
}

export async function cancelPendingOffersForOrder(client, orderId) {
  await client.query(
    `UPDATE offers
     SET status = 'CANCELLED',
         responded_at = now()
     WHERE order_id = $1
       AND status = 'PENDING'`,
    [orderId],
  );
}

export async function findFirstPendingOfferOrderWithRestaurantByRider(
  client,
  riderId,
) {
  const { rows } = await client.query(
    `SELECT o.id, o.status, o.delivery_lat, o.delivery_lng,
            r.lat AS restaurant_lat, r.lng AS restaurant_lng
     FROM offers f
     JOIN orders o ON o.id = f.order_id
     JOIN restaurants r ON r.user_id = o.restaurant_id
     WHERE f.rider_id = $1
       AND f.status = 'PENDING'
       AND f.expires_at > now()
     ORDER BY f.offered_at ASC
     LIMIT 1`,
    [riderId],
  );

  return rows[0] ?? null;
}
