import { pool, withTx } from '../config/db.js';

export async function findUserByEmail(email) {
  const { rows } = await pool.query(
    `SELECT id, email, password_hash, role, created_at
     FROM users
     WHERE email = $1`,
    [email],
  );

  return rows[0] ?? null;
}

export async function createCustomer({
  email,
  passwordHash,
  fullName,
  phone = null,
  defaultLat = null,
  defaultLng = null,
}) {
  return withTx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ($1, $2, 'customer')
       RETURNING id, email, role, created_at`,
      [email, passwordHash],
    );

    const user = rows[0];

    await client.query(
      `INSERT INTO customers (user_id, full_name, phone, default_lat, default_lng)
       VALUES ($1, $2, $3, $4, $5)`,
      [user.id, fullName, phone, defaultLat, defaultLng],
    );

    return user;
  });
}

export async function upsertAdmin({ email, passwordHash }) {
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, role)
     VALUES ($1, $2, 'admin')
     ON CONFLICT (email) DO UPDATE
       SET password_hash = EXCLUDED.password_hash,
           role = 'admin'
     RETURNING id, email, role`,
    [email, passwordHash],
  );

  return rows[0];
}
