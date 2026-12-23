import { pool } from '../config/db.js';

export async function insertOrderEvent(
  client,
  { orderId, actorId = null, fromStatus = null, toStatus, details = {} },
) {
  const { rows } = await client.query(
    `INSERT INTO order_events (order_id, actor_id, from_status, to_status, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)
     RETURNING id, order_id, actor_id, from_status, to_status, details, created_at`,
    [orderId, actorId, fromStatus, toStatus, JSON.stringify(details)],
  );

  return rows[0];
}

export async function findEventsByOrderId(orderId, db = pool) {
  const { rows } = await db.query(
    `SELECT id, order_id, actor_id, from_status, to_status, details, created_at
     FROM order_events
     WHERE order_id = $1
     ORDER BY created_at ASC, id ASC`,
    [orderId],
  );

  return rows;
}

export async function findEventsByOrderIds(orderIds, db = pool) {
  if (orderIds.length === 0) {
    return [];
  }

  const { rows } = await db.query(
    `SELECT id, order_id, actor_id, from_status, to_status, details, created_at
     FROM order_events
     WHERE order_id = ANY($1::uuid[])
     ORDER BY created_at ASC, id ASC`,
    [orderIds],
  );

  return rows;
}
