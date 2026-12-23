import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.OFFER_TTL_SECONDS = '2';
});

import { app } from '../../src/app.js';
import { pool } from '../../src/config/db.js';
import { closeQueue, dispatchQueue } from '../../src/config/queue.js';
import { closeRedis, redis } from '../../src/config/redis.js';
import { signToken } from '../../src/middleware/auth.js';
import { dispatchOrder } from '../../src/services/dispatch.service.js';
import {
  RIDERS_GEO_KEY,
  RIDERS_LASTSEEN_KEY,
  saveLocation,
} from '../../src/services/location.service.js';
import {
  start as startDispatchWorker,
  stop as stopDispatchWorker,
} from '../../src/workers/dispatch.worker.js';
import { runDispatchSweep } from '../../src/workers/dispatchSweeper.js';

const runId = Date.now();
const createdUserIds = [];
const seededRiderIds = [];

async function seedOrder(status = 'READY') {
  const { rows: [customer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`oa-cust-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name, default_lat, default_lng) VALUES ($1, 'OA Cust', 12.9716, 77.5946)`,
    [customer.id],
  );

  const { rows: [restaurant] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'restaurant') RETURNING id, role`,
    [`oa-rest-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, 'OA Rest', 12.9716, 77.5946)`,
    [restaurant.id],
  );

  const { rows: [order] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, status, total_paise, delivery_lat, delivery_lng)
     VALUES ($1, $2, $3, 25000, 12.9716, 77.5946)
     RETURNING id, status`,
    [customer.id, restaurant.id, status],
  );

  createdUserIds.push(customer.id, restaurant.id);
  return {
    order,
    customerToken: signToken(customer),
    restaurantToken: signToken(restaurant),
  };
}

async function seedRider(capacity = 1) {
  const { rows: [rider] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'rider') RETURNING id, role`,
    [`oa-rider-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO riders (user_id, capacity) VALUES ($1, $2)`,
    [rider.id, capacity],
  );

  createdUserIds.push(rider.id);
  seededRiderIds.push(rider.id);
  return {
    id: rider.id,
    token: signToken(rider),
  };
}

function waitFor(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe('Offer accept, expiry, cancel, and sweeper integration', () => {
  beforeEach(async () => {
    await stopDispatchWorker();
    await dispatchQueue.obliterate({ force: true });
    if (seededRiderIds.length > 0) {
      await redis.zrem(RIDERS_GEO_KEY, ...seededRiderIds);
      await redis.zrem(RIDERS_LASTSEEN_KEY, ...seededRiderIds);
    }
  });

  afterAll(async () => {
    await stopDispatchWorker();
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

  it('accepts a valid offer and assigns the rider to the order', async () => {
    const { order } = await seedOrder('READY');
    const rider = await seedRider(1);
    await saveLocation(rider.id, 12.972, 77.595);

    const offered = await dispatchOrder(order.id);
    expect(offered.offered).toBe(true);

    const res = await request(app)
      .post(`/api/riders/${rider.id}/offers/${offered.offer.id}/accept`)
      .set('Authorization', `Bearer ${rider.token}`);

    expect(res.status).toBe(200);
    expect(res.body.offer_id).toBe(offered.offer.id);
    expect(res.body.order_id).toBe(order.id);
    expect(res.body.status).toBe('ACCEPTED');
    expect(res.body.order.assigned_rider_id).toBe(rider.id);

    const { rows: [evt] } = await pool.query(
      `SELECT from_status, to_status, details
       FROM order_events
       WHERE order_id = $1
       ORDER BY id DESC
       LIMIT 1`,
      [order.id],
    );
    expect(evt.from_status).toBe('READY');
    expect(evt.to_status).toBe('READY');
    expect(evt.details).toEqual({ event: 'rider_assigned', rider_id: rider.id });
  });

  it('returns 409 OFFER_EXPIRED after TTL and re-dispatches to another rider', async () => {
    const { order } = await seedOrder('READY');
    const rider1 = await seedRider(1);
    const rider2 = await seedRider(1);

    await saveLocation(rider1.id, 12.972, 77.595);
    await saveLocation(rider2.id, 12.98, 77.6);

    const offered = await dispatchOrder(order.id);
    expect(offered.offered).toBe(true);
    expect(offered.offer.rider_id).toBe(rider1.id);

    await waitFor(2500);

    startDispatchWorker();
    const res = await request(app)
      .post(`/api/riders/${rider1.id}/offers/${offered.offer.id}/accept`)
      .set('Authorization', `Bearer ${rider1.token}`);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OFFER_EXPIRED');

    await waitFor(400);

    const { rows: offers } = await pool.query(
      `SELECT rider_id, status FROM offers WHERE order_id = $1 ORDER BY offered_at ASC`,
      [order.id],
    );
    expect(offers).toEqual([
      { rider_id: rider1.id, status: 'EXPIRED' },
      { rider_id: rider2.id, status: 'PENDING' },
    ]);
  });

  it('handles 5 parallel accept requests from the same rider idempotently', async () => {
    const { order } = await seedOrder('READY');
    const rider = await seedRider(1);
    await saveLocation(rider.id, 12.972, 77.595);

    const offered = await dispatchOrder(order.id);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post(`/api/riders/${rider.id}/offers/${offered.offer.id}/accept`)
          .set('Authorization', `Bearer ${rider.token}`),
      ),
    );

    expect(responses.every((r) => r.status === 200)).toBe(true);
    const { rows: [dbOrder] } = await pool.query(
      'SELECT assigned_rider_id FROM orders WHERE id = $1',
      [order.id],
    );
    expect(dbOrder.assigned_rider_id).toBe(rider.id);
  });

  it('returns 404 when another rider tries to accept someone else offer', async () => {
    const { order } = await seedOrder('READY');
    const rider1 = await seedRider(1);
    const rider2 = await seedRider(1);
    await saveLocation(rider1.id, 12.972, 77.595);

    const offered = await dispatchOrder(order.id);

    const res = await request(app)
      .post(`/api/riders/${rider2.id}/offers/${offered.offer.id}/accept`)
      .set('Authorization', `Bearer ${rider2.token}`);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('OFFER_NOT_FOUND');
  });

  it('cancels pending offers when the order is cancelled', async () => {
    const { order, customerToken } = await seedOrder('READY');
    const rider = await seedRider(1);
    await saveLocation(rider.id, 12.972, 77.595);

    const offered = await dispatchOrder(order.id);
    expect(offered.offered).toBe(true);

    const cancelRes = await request(app)
      .post(`/api/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ status: 'CANCELLED' });

    expect(cancelRes.status).toBe(200);

    const { rows: [dbOffer] } = await pool.query(
      'SELECT status, responded_at FROM offers WHERE id = $1',
      [offered.offer.id],
    );
    expect(dbOffer.status).toBe('CANCELLED');
    expect(dbOffer.responded_at).not.toBeNull();
  });

  it('retries unassigned READY orders via sweeper once a busy rider becomes free', async () => {
    const { order: order1 } = await seedOrder('READY');
    const { order: order2 } = await seedOrder('READY');
    const rider = await seedRider(1);
    await saveLocation(rider.id, 12.972, 77.595);

    await pool.query(
      `UPDATE orders SET assigned_rider_id = $1, status = 'PICKED_UP' WHERE id = $2`,
      [rider.id, order1.id],
    );

    const firstTry = await dispatchOrder(order2.id);
    expect(firstTry.offered).toBe(false);

    await pool.query(
      `UPDATE orders SET status = 'DELIVERED' WHERE id = $1`,
      [order1.id],
    );

    startDispatchWorker();
    await runDispatchSweep();
    await waitFor(400);

    const { rows: offers } = await pool.query(
      `SELECT rider_id, status FROM offers WHERE order_id = $1`,
      [order2.id],
    );
    expect(offers).toEqual([{ rider_id: rider.id, status: 'PENDING' }]);
  });
});
