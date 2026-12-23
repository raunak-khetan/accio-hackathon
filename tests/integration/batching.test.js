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

async function seedOrder({
  status = 'READY',
  restLat = 12.9716,
  restLng = 77.5946,
  dropLat = 12.9716,
  dropLng = 77.5946,
  assignedRiderId = null,
} = {}) {
  const { rows: [customer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id`,
    [`bat-cust-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name, default_lat, default_lng) VALUES ($1, 'Bat Cust', $2, $3)`,
    [customer.id, dropLat, dropLng],
  );

  const { rows: [restaurant] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'restaurant') RETURNING id`,
    [`bat-rest-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, 'Bat Rest', $2, $3)`,
    [restaurant.id, restLat, restLng],
  );

  const { rows: [order] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, assigned_rider_id, status, total_paise, delivery_lat, delivery_lng)
     VALUES ($1, $2, $3, $4, 20000, $5, $6)
     RETURNING id`,
    [customer.id, restaurant.id, assignedRiderId, status, dropLat, dropLng],
  );

  createdUserIds.push(customer.id, restaurant.id);
  return order.id;
}

async function seedRider(capacity = 2) {
  const { rows: [rider] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'rider') RETURNING id`,
    [`bat-rider-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO riders (user_id, capacity) VALUES ($1, $2)`,
    [rider.id, capacity],
  );

  createdUserIds.push(rider.id);
  seededRiderIds.push(rider.id);
  return rider.id;
}

describe('Batching rule integration', () => {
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

  it('offers a near second order to a rider with one live order, but rejects a far one', async () => {
    const riderId = await seedRider(2);
    await saveLocation(riderId, 12.9716, 77.5946);

    await seedOrder({
      status: 'READY',
      restLat: 12.9716,
      restLng: 77.5946,
      dropLat: 12.9716,
      dropLng: 77.5946,
      assignedRiderId: riderId,
    });

    const nearOrderId = await seedOrder({
      status: 'READY',
      restLat: 12.973,
      restLng: 77.595,
      dropLat: 12.975,
      dropLng: 77.596,
    });
    const nearResult = await dispatchOrder(nearOrderId);
    expect(nearResult.offered).toBe(true);
    expect(nearResult.offer.rider_id).toBe(riderId);

    const rider2Id = await seedRider(2);
    await saveLocation(rider2Id, 12.9716, 77.5946);
    await seedOrder({
      status: 'READY',
      restLat: 12.9716,
      restLng: 77.5946,
      dropLat: 12.9716,
      dropLng: 77.5946,
      assignedRiderId: rider2Id,
    });

    const farOrderId = await seedOrder({
      status: 'READY',
      restLat: 12.972,
      restLng: 77.595,
      dropLat: 13.02,
      dropLng: 77.595,
    });
    const farResult = await tryCreateOffer(farOrderId, rider2Id);
    expect(farResult.offered).toBe(false);
  });

  it('allows 2 near orders for a capacity-2 rider racing from load 0, and never more than 2 for 3 orders', async () => {
    const riderId = await seedRider(2);
    await saveLocation(riderId, 12.9716, 77.5946);

    const order1 = await seedOrder();
    const order2 = await seedOrder();
    const order3 = await seedOrder();

    const results = await Promise.all([
      tryCreateOffer(order1, riderId),
      tryCreateOffer(order2, riderId),
      tryCreateOffer(order3, riderId),
    ]);

    const offeredCount = results.filter((r) => r.offered).length;
    expect(offeredCount).toBe(2);
  });
});
