import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/config/db.js';
import { closeRedis, redis } from '../../src/config/redis.js';
import { signToken } from '../../src/middleware/auth.js';
import {
  RIDERS_GEO_KEY,
  RIDERS_LASTSEEN_KEY,
  saveLocation,
} from '../../src/services/location.service.js';

const runId = Date.now();
const createdUserIds = [];
const seededRiderIds = [];

async function seedActors() {
  const { rows: [customer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`eta-cust-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name, default_lat, default_lng) VALUES ($1, 'ETA Cust', 12.9816, 77.5946)`,
    [customer.id],
  );

  const { rows: [restaurant] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'restaurant') RETURNING id, role`,
    [`eta-rest-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, 'ETA Rest', 12.9716, 77.5946)`,
    [restaurant.id],
  );

  const { rows: [rider] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'rider') RETURNING id, role`,
    [`eta-rider-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO riders (user_id, capacity) VALUES ($1, 2)`,
    [rider.id],
  );

  const { rows: [order] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, status, total_paise, delivery_lat, delivery_lng)
     VALUES ($1, $2, 'READY', 20000, 12.9816, 77.5946)
     RETURNING id`,
    [customer.id, restaurant.id],
  );

  createdUserIds.push(customer.id, restaurant.id, rider.id);
  seededRiderIds.push(rider.id);

  return {
    orderId: order.id,
    riderId: rider.id,
    customerToken: signToken(customer),
  };
}

describe('GET /api/orders/:id ETA and rider_location integration', () => {
  afterAll(async () => {
    if (redis.status === 'ready' && seededRiderIds.length > 0) {
      await redis.zrem(RIDERS_GEO_KEY, ...seededRiderIds);
      await redis.zrem(RIDERS_LASTSEEN_KEY, ...seededRiderIds);
    }
    await closeRedis();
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

  it('returns null eta_seconds and rider_location before assignment, and numbers after assignment + ping', async () => {
    const { orderId, riderId, customerToken } = await seedActors();

    const beforeRes = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${customerToken}`);

    expect(beforeRes.status).toBe(200);
    expect(beforeRes.body.eta_seconds).toBeNull();
    expect(beforeRes.body.rider_location).toBeNull();

    await pool.query(
      `UPDATE orders SET assigned_rider_id = $1 WHERE id = $2`,
      [riderId, orderId],
    );
    await saveLocation(riderId, 12.9616, 77.5946);

    const afterRes = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${customerToken}`);

    expect(afterRes.status).toBe(200);
    expect(typeof afterRes.body.eta_seconds).toBe('number');
    expect(afterRes.body.eta_seconds).toBeGreaterThan(0);
    expect(afterRes.body.rider_location.lat).toBeCloseTo(12.9616, 3);
    expect(afterRes.body.rider_location.lng).toBeCloseTo(77.5946, 3);
  });
});
