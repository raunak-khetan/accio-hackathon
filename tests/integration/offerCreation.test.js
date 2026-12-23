import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../../src/config/db.js';
import { closeQueue, dispatchQueue } from '../../src/config/queue.js';
import { closeRedis, redis } from '../../src/config/redis.js';
import { dispatchOrder } from '../../src/services/dispatch.service.js';
import {
  RIDERS_GEO_KEY,
  RIDERS_LASTSEEN_KEY,
  saveLocation,
} from '../../src/services/location.service.js';
import { tryCreateOffer } from '../../src/services/offer.service.js';

const runId = Date.now();
const createdUserIds = [];
const seededRiderIds = [];

async function seedOrder({ status = 'READY', lat = 12.9716, lng = 77.5946 } = {}) {
  const { rows: [customer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id`,
    [`oc-cust-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name, default_lat, default_lng) VALUES ($1, 'OC Cust', $2, $3)`,
    [customer.id, lat, lng],
  );

  const { rows: [restaurant] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'restaurant') RETURNING id`,
    [`oc-rest-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, 'OC Rest', $2, $3)`,
    [restaurant.id, lat, lng],
  );

  const { rows: [order] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, status, total_paise, delivery_lat, delivery_lng)
     VALUES ($1, $2, $3, 25000, $4, $5)
     RETURNING id, status`,
    [customer.id, restaurant.id, status, lat, lng],
  );

  createdUserIds.push(customer.id, restaurant.id);
  return order;
}

async function seedRider(capacity = 1) {
  const { rows: [rider] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'rider') RETURNING id`,
    [`oc-rider-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO riders (user_id, capacity) VALUES ($1, $2)`,
    [rider.id, capacity],
  );

  createdUserIds.push(rider.id);
  seededRiderIds.push(rider.id);
  return rider.id;
}

describe('Atomic offer creation integration', () => {
  beforeEach(async () => {
    await dispatchQueue.obliterate({ force: true });
    if (seededRiderIds.length > 0) {
      await redis.zrem(RIDERS_GEO_KEY, ...seededRiderIds);
      await redis.zrem(RIDERS_LASTSEEN_KEY, ...seededRiderIds);
    }
  });

  afterAll(async () => {
    await closeQueue();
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

  it('offers the order to the nearest online rider and enqueues expiry', async () => {
    const order = await seedOrder();
    const nearRider = await seedRider(1);
    const farRider = await seedRider(1);

    await saveLocation(farRider, 12.98, 77.6);
    await saveLocation(nearRider, 12.972, 77.595);

    const result = await dispatchOrder(order.id);
    expect(result.offered).toBe(true);
    expect(result.offer.rider_id).toBe(nearRider);
    expect(result.offer.status).toBe('PENDING');

    const delayed = await dispatchQueue.getDelayed();
    expect(delayed).toHaveLength(1);
    expect(delayed[0].id).toBe(`expire-${result.offer.id}`);
  });

  it('skips a rider at full capacity and offers to the next nearest rider', async () => {
    const order1 = await seedOrder();
    const order2 = await seedOrder();
    const fullRider = await seedRider(1);
    const freeRider = await seedRider(1);

    await pool.query(
      `UPDATE orders SET assigned_rider_id = $1 WHERE id = $2`,
      [fullRider, order1.id],
    );

    await saveLocation(fullRider, 12.972, 77.595);
    await saveLocation(freeRider, 12.98, 77.6);

    const result = await dispatchOrder(order2.id);
    expect(result.offered).toBe(true);
    expect(result.offer.rider_id).toBe(freeRider);
  });

  it('skips a rider who already had an offer for the order', async () => {
    const order = await seedOrder();
    const previousRider = await seedRider(2);
    const nextRider = await seedRider(2);

    await pool.query(
      `INSERT INTO offers (order_id, rider_id, status, expires_at)
       VALUES ($1, $2, 'EXPIRED', now() - interval '5 seconds')`,
      [order.id, previousRider],
    );

    await saveLocation(previousRider, 12.972, 77.595);
    await saveLocation(nextRider, 12.98, 77.6);

    const result = await dispatchOrder(order.id);
    expect(result.offered).toBe(true);
    expect(result.offer.rider_id).toBe(nextRider);
  });

  it('expands search to DISPATCH_MAX_RADIUS_KM when no rider is in primary radius', async () => {
    const order = await seedOrder({ lat: 12.9716, lng: 77.5946 });
    const outerRider = await seedRider(1);

    await saveLocation(outerRider, 13.035, 77.5946);

    const result = await dispatchOrder(order.id);
    expect(result.offered).toBe(true);
    expect(result.offer.rider_id).toBe(outerRider);
  });

  it('allows only one PENDING offer when tryCreateOffer runs in parallel', async () => {
    const order = await seedOrder();
    const rider1 = await seedRider(2);
    const rider2 = await seedRider(2);
    const rider3 = await seedRider(2);

    const results = await Promise.all([
      tryCreateOffer(order.id, rider1),
      tryCreateOffer(order.id, rider2),
      tryCreateOffer(order.id, rider3),
    ]);

    const successes = results.filter((r) => r.offered);
    expect(successes).toHaveLength(1);

    const { rows: [{ count }] } = await pool.query(
      `SELECT COUNT(*)::int AS count FROM offers WHERE order_id = $1 AND status = 'PENDING'`,
      [order.id],
    );
    expect(count).toBe(1);
  });

  it('stops quietly when order is not READY', async () => {
    const order = await seedOrder({ status: 'ACCEPTED' });
    const rider = await seedRider(1);
    await saveLocation(rider, 12.972, 77.595);

    const result = await dispatchOrder(order.id);
    expect(result.offered).toBe(false);
  });
});
