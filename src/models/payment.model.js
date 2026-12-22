export async function insertPaymentEvent(client,{ eventId, orderId, amount, type, status },
) {
  const { rows } = await client.query(
    `INSERT INTO payments (event_id, order_id, amount, type, status)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (event_id) DO NOTHING
     RETURNING event_id`,
    [eventId, orderId, amount, type, status],
  );

  return rows[0] ?? null;
}
