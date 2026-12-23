import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/config/db.js';
import { signToken } from '../../src/middleware/auth.js';

const runId = Date.now();
const createdUserIds = [];

async function seedOrderWithEvents(status, events) {
  const { rows: [customer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`del-cust-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name, default_lat, default_lng) VALUES ($1, 'Delay Cust', 12.97, 77.59)`,
    [customer.id],
  );

  const { rows: [restaurant] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'restaurant') RETURNING id, role`,
    [`del-rest-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, 'Delay Rest', 12.98, 77.60)`,
    [restaurant.id],
  );

  const { rows: [order] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, status, total_paise, delivery_lat, delivery_lng)
     VALUES ($1, $2, $3, 15000, 12.97, 77.59)
     RETURNING id`,
    [customer.id, restaurant.id, status],
  );

  for (const evt of events) {
    await pool.query(
      `INSERT INTO order_events (order_id, from_status, to_status, details, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5)`,
      [
        order.id,
        evt.fromStatus ?? null,
        evt.toStatus,
        JSON.stringify(evt.details ?? {}),
        evt.createdAt,
      ],
    );
  }

  createdUserIds.push(customer.id, restaurant.id);
  return { orderId: order.id, customerToken: signToken(customer) };
}

describe('GET /api/support/delays integration', () => {
  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await pool.query(
        'DELETE FROM orders WHERE customer_id = ANY($1::uuid[])',
        [createdUserIds],
      );
      await pool.query(
        'DELETE FROM users WHERE id = ANY($1::uuid[])',
        [createdUserIds],
      );
    }
    await pool.end();
  });

  it('enforces 401 without token and 403 for customer', async () => {
    const noToken = await request(app).get('/api/support/delays');
    expect(noToken.status).toBe(401);

    const { customerToken } = await seedOrderWithEvents('PLACED', []);
    const customerRes = await request(app)
      .get('/api/support/delays')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(customerRes.status).toBe(403);
  });

  it('returns summary counts and only late active orders for admin', async () => {
    const now = Date.now();
    const minAgo = (mins) => new Date(now - mins * 60 * 1000).toISOString();

    const lateDispatch = await seedOrderWithEvents('READY', [
      { toStatus: 'PLACED', createdAt: minAgo(10) },
      { fromStatus: 'PLACED', toStatus: 'ACCEPTED', createdAt: minAgo(9.5) },
      { fromStatus: 'ACCEPTED', toStatus: 'READY', createdAt: minAgo(5) },
    ]);

    const onTime = await seedOrderWithEvents('PLACED', [
      { toStatus: 'PLACED', createdAt: minAgo(0.2) },
    ]);

    const adminToken = signToken({
      id: '00000000-0000-4000-8000-000000000000',
      role: 'admin',
    });

    const res = await request(app)
      .get('/api/support/delays')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.summary.NO_RIDER_AVAILABLE).toBeGreaterThanOrEqual(1);
    expect(res.body.summary.ON_TIME).toBeGreaterThanOrEqual(1);

    const ids = res.body.orders.map((o) => o.order_id);
    expect(ids).toContain(lateDispatch.orderId);
    expect(ids).not.toContain(onTime.orderId);
  });
});
