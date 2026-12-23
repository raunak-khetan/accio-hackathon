export async function findRiderByIdForUpdate(client, riderId) {
  const { rows } = await client.query(
    `SELECT user_id, capacity
     FROM riders
     WHERE user_id = $1
     FOR UPDATE`,
    [riderId],
  );

  return rows[0] ?? null;
}
