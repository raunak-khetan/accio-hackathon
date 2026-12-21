export async function claimIdempotencyKey(
  client,
  { customerId, key, requestHash },
) {
  const { rows } = await client.query(
    `INSERT INTO idempotency_keys (customer_id, key, request_hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (customer_id, key) DO NOTHING
     RETURNING customer_id, key, request_hash, order_id`,
    [customerId, key, requestHash],
  );

  return rows[0] ?? null;
}

export async function findIdempotencyKey(client, { customerId, key }) {
  const { rows } = await client.query(
    `SELECT customer_id, key, request_hash, order_id
     FROM idempotency_keys
     WHERE customer_id = $1 AND key = $2`,
    [customerId, key],
  );

  return rows[0] ?? null;
}

export async function attachOrderToIdempotencyKey(
  client,
  { customerId, key, orderId },
) {
  await client.query(
    `UPDATE idempotency_keys
     SET order_id = $3
     WHERE customer_id = $1 AND key = $2`,
    [customerId, key, orderId],
  );
}
