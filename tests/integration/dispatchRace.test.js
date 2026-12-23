

import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.ENABLE_EVAL = 'true';
  process.env.BATCH_NEAR_RULE_ENABLED = 'false';
});

import { app } from '../../src/app.js';
import { pool } from '../../src/config/db.js';
import { config } from '../../src/config/index.js';
import { closeQueue, dispatchQueue } from '../../src/config/queue.js';
import { closeRedis, redis } from '../../src/config/redis.js';
import '../../src/services/dispatchQueue.service.js';
import {
  RIDERS_GEO_KEY,
  RIDERS_LASTSEEN_KEY,
  saveLocation,
} from '../../src/services/location.service.js';
import {
  start as startDispatchWorker,
  stop as stopDispatchWorker,
} from '../../src/workers/dispatch.worker.js';
import {
  start as startDispatchSweeper,
  stop as stopDispatchSweeper,
} from '../../src/workers/dispatchSweeper.js';

const runId = Date.now();
let server;
let actorIds = [];
let riderIds = [];
let orderIds = [];
let paymentEventIds = [];

function signWebhook(rawBody) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', config.webhookSecret)
    .update(`${ts}.${rawBody}`)
    .digest('hex');
  return `t=${ts},v1=${sig}`;
}

function waitFor(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function runInBatches(items, batchSize, fn) {
  const results = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const chunk = items.slice(i, i + batchSize);
    const chunkResults = await Promise.all(chunk.map(fn));
    results.push(...chunkResults);
  }
  return results;
}

describe('Phase 3 dispatch race test (100 riders, 300 orders)', () => {
  beforeAll(async () => {
    server = app.listen(0);
    await stopDispatchWorker();
    stopDispatchSweeper();
    await dispatchQueue.obliterate({ force: true });
  });

  afterAll(async () => {
    stopDispatchSweeper();
    await stopDispatchWorker();
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    await closeQueue();
    if (redis.status === 'ready' && riderIds.length > 0) {
      await redis.zrem(RIDERS_GEO_KEY, ...riderIds);
      await redis.zrem(RIDERS_LASTSEEN_KEY, ...riderIds);
    }
    await closeRedis();
    if (paymentEventIds.length > 0) {
      await pool.query(
        'DELETE FROM payments WHERE event_id = ANY($1::text[])',
        [paymentEventIds],
      );
    }
    if (orderIds.length > 0) {
      await pool.query(
        'DELETE FROM idempotency_keys WHERE order_id = ANY($1::uuid[])',
        [orderIds],
      );
      await pool.query('DELETE FROM orders WHERE id = ANY($1::uuid[])', [
        orderIds,
      ]);
    }
    if (actorIds.length > 0) {
      await pool.query('DELETE FROM order_events WHERE actor_id = ANY($1::uuid[])', [
        actorIds,
      ]);
      await pool.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [
        actorIds,
      ]);
    }
    await pool.end();
  });

  it('delivers all 300 orders within 60s with zero double assignments or capacity violations', async () => {
    const evalRes = await request(server).post('/api/eval/actors').send({
      riders: 100,
      restaurants: 20,
      customers: 50,
      near: { lat: 12.9716, lng: 77.5946 },
      rider_capacity: 2,
    });

    expect(evalRes.status).toBe(201);
    const { riders, restaurants, customers } = evalRes.body;
    riderIds = riders.map((r) => r.id);
    actorIds = [
      ...riderIds,
      ...restaurants.map((r) => r.id),
      ...customers.map((c) => c.id),
    ];

    const riderLocations = riders.map((rider, idx) => ({
      rider,
      lat: 12.9716 + (((idx % 10) - 4.5) * 0.001),
      lng: 77.5946 + ((Math.floor(idx / 10) - 4.5) * 0.001),
    }));

    await runInBatches(riderLocations, 25, ({ rider, lat, lng }) =>
      saveLocation(rider.id, lat, lng),
    );

    const orderSpecs = Array.from({ length: 300 }, (_, i) => ({
      index: i,
      customer: customers[i % customers.length],
      restaurant: restaurants[i % restaurants.length],
    }));

    const createdOrders = await runInBatches(orderSpecs, 25, async (spec) => {
      const res = await request(server)
        .post('/api/orders')
        .set('Authorization', `Bearer ${spec.customer.token}`)
        .set('Idempotency-Key', `race-${runId}-${spec.index}`)
        .send({
          restaurant_id: spec.restaurant.id,
          items: [{ name: 'Meal', quantity: 1, unit_price_paise: 15000 }],
        });
      expect(res.status).toBe(201);
      return { order: res.body, restaurant: spec.restaurant, index: spec.index };
    });

    orderIds = createdOrders.map((item) => item.order.id);

    await runInBatches(createdOrders, 25, async (item) => {
      const eventId = `evt-race-${runId}-${item.index}`;
      paymentEventIds.push(eventId);
      const rawBody = JSON.stringify({
        id: eventId,
        type: 'payment.succeeded',
        data: { order_id: item.order.id, amount: item.order.total },
      });
      const res = await request(server)
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('X-Signature', signWebhook(rawBody))
        .send(rawBody);
      expect(res.status).toBe(200);
    });

    const startTime = Date.now();
    startDispatchWorker();
    startDispatchSweeper();

    await runInBatches(createdOrders, 50, async (item) => {
      const res = await request(server)
        .post(`/api/orders/${item.order.id}/status`)
        .set('Authorization', `Bearer ${item.restaurant.token}`)
        .send({ status: 'READY' });
      expect(res.status).toBe(200);
    });

    const violations = [];
    let running = true;
    const activeDeliveries = new Set();

    const pingInterval = setInterval(() => {
      Promise.all(
        riderLocations.map(({ rider, lat, lng }) =>
          saveLocation(rider.id, lat, lng),
        ),
      ).catch(() => {});
    }, 1000);

    const monitorInterval = setInterval(async () => {
      try {
        const [{ rows: overCap }, { rows: doubleAccepted }] = await Promise.all([
          pool.query(
            `SELECT r.user_id, r.capacity, COUNT(o.id)::int AS live_count
             FROM riders r
             JOIN orders o ON o.assigned_rider_id = r.user_id
             WHERE r.user_id = ANY($1::uuid[])
               AND o.status IN ('READY', 'PICKED_UP')
             GROUP BY r.user_id, r.capacity
             HAVING COUNT(o.id) > r.capacity`,
            [riderIds],
          ),
          pool.query(
            `SELECT order_id, COUNT(*)::int AS accepted_count
             FROM offers
             WHERE order_id = ANY($1::uuid[])
               AND status = 'ACCEPTED'
             GROUP BY order_id
             HAVING COUNT(*) > 1`,
            [orderIds],
          ),
        ]);

        if (overCap.length > 0) {
          violations.push({ type: 'CAPACITY', rows: overCap });
        }
        if (doubleAccepted.length > 0) {
          violations.push({ type: 'DOUBLE_ACCEPT', rows: doubleAccepted });
        }
      } catch {}
    }, 100);

    const riderLoops = riders.map(async (rider) => {
      while (running) {
        try {
          const offersRes = await request(server)
            .get(`/api/riders/${rider.id}/offers`)
            .set('Authorization', `Bearer ${rider.token}`);

          const offers = offersRes.body?.offers ?? [];
          for (const offer of offers) {
            if (!running) {
              break;
            }

            const acceptRes = await request(server)
              .post(`/api/riders/${rider.id}/offers/${offer.offer_id}/accept`)
              .set('Authorization', `Bearer ${rider.token}`);

            if (
              acceptRes.status === 200 &&
              !activeDeliveries.has(offer.order_id)
            ) {
              activeDeliveries.add(offer.order_id);
              setTimeout(async () => {
                try {
                  await request(server)
                    .post(`/api/orders/${offer.order_id}/status`)
                    .set('Authorization', `Bearer ${rider.token}`)
                    .send({ status: 'PICKED_UP' });

                  await waitFor(30);

                  await request(server)
                    .post(`/api/orders/${offer.order_id}/status`)
                    .set('Authorization', `Bearer ${rider.token}`)
                    .send({ status: 'DELIVERED' });
                } catch {}
              }, 30);
            }
          }
        } catch {}

        await waitFor(200);
      }
    });

    const deadline = Date.now() + 60000;
    let deliveredCount = 0;
    while (Date.now() < deadline) {
      const { rows: [{ count }] } = await pool.query(
        `SELECT COUNT(*)::int AS count
         FROM orders
         WHERE id = ANY($1::uuid[])
           AND status = 'DELIVERED'`,
        [orderIds],
      );
      deliveredCount = count;
      if (deliveredCount === 300) {
        break;
      }
      await waitFor(250);
    }

    running = false;
    clearInterval(pingInterval);
    clearInterval(monitorInterval);
    await Promise.all(riderLoops);

    const elapsedMs = Date.now() - startTime;

    const [{ rows: [{ totalOffers }] }, { rows: [{ expiredOffers }] }, { rows: doubleOffers }] =
      await Promise.all([
        pool.query(
          `SELECT COUNT(*)::int AS "totalOffers" FROM offers WHERE order_id = ANY($1::uuid[])`,
          [orderIds],
        ),
        pool.query(
          `SELECT COUNT(*)::int AS "expiredOffers" FROM offers WHERE order_id = ANY($1::uuid[]) AND status = 'EXPIRED'`,
          [orderIds],
        ),
        pool.query(
          `SELECT order_id FROM offers WHERE order_id = ANY($1::uuid[]) AND status = 'ACCEPTED' GROUP BY order_id HAVING COUNT(*) > 1`,
          [orderIds],
        ),
      ]);

    console.log(
      `Race report: orders_delivered=${deliveredCount}, offers_created=${totalOffers}, offers_expired=${expiredOffers}, time_ms=${elapsedMs}`,
    );

    expect(violations).toEqual([]);
    expect(doubleOffers).toEqual([]);
    expect(deliveredCount).toBe(300);
    expect(elapsedMs).toBeLessThan(60000);
  }, 90000);
});
