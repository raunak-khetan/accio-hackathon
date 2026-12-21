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
