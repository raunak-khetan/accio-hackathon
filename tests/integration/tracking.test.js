import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
  close as closeTrackingHub,
  getActiveChannelCount,
} from '../../src/services/trackingHub.service.js';
import {
  start as startTrackingPublisher,
  stop as stopTrackingPublisher,
} from '../../src/services/trackingPublisher.service.js';

const runId = Date.now();
let server;
let baseUrl;
const createdUserIds = [];
const seededRiderIds = [];

async function seedScenario() {
  const { rows: [customer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`trk-cust-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name, default_lat, default_lng) VALUES ($1, 'Track Cust', 12.9916, 77.5946)`,
    [customer.id],
  );

  const { rows: [otherCustomer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`trk-other-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name) VALUES ($1, 'Other Cust')`,
    [otherCustomer.id],
  );

  const { rows: [restaurant] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'restaurant') RETURNING id, role`,
    [`trk-rest-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, 'Track Rest', 12.9716, 77.5946)`,
    [restaurant.id],
  );

  const { rows: [rider] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'rider') RETURNING id, role`,
    [`trk-rider-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO riders (user_id, capacity) VALUES ($1, 2)`,
    [rider.id],
  );

  const { rows: [order] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, status, total_paise, delivery_lat, delivery_lng)
     VALUES ($1, $2, 'ACCEPTED', 20000, 12.9916, 77.5946)
     RETURNING id`,
    [customer.id, restaurant.id],
  );

  createdUserIds.push(customer.id, otherCustomer.id, restaurant.id, rider.id);
  seededRiderIds.push(rider.id);

  return {
    orderId: order.id,
    riderId: rider.id,
    customerToken: signToken(customer),
    otherCustomerToken: signToken(otherCustomer),
    restaurantToken: signToken(restaurant),
    riderToken: signToken(rider),
  };
}

function openSseReader(url, headers = {}) {
  const controller = new AbortController();
  const messages = [];
  let done = false;

  const readyPromise = (async () => {
    const res = await fetch(url, { headers, signal: controller.signal });
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    (async () => {
      try {
        while (true) {
          const { value, done: streamDone } = await reader.read();
          if (streamDone) {
            done = true;
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split('\n\n');
          buffer = parts.pop() ?? '';
          for (const part of parts) {
            const line = part
              .split('\n')
              .find((l) => l.startsWith('data: '));
            if (line) {
              messages.push(JSON.parse(line.slice(6)));
            }
          }
        }
      } catch {}
    })();

    return res.status;
  })();

  return {
    readyPromise,
    messages,
    isDone: () => done,
    close: () => controller.abort(),
  };
}

async function waitUntil(predicate, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => {
      setTimeout(resolve, 25);
    });
  }
  throw new Error('Timed out waiting for SSE condition');
}

describe('GET /api/orders/:id/track SSE integration', () => {
  beforeAll(async () => {
    await redis.del(RIDERS_GEO_KEY, RIDERS_LASTSEEN_KEY);
    startTrackingPublisher();
    server = app.listen(0);
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
    await dispatchQueue.obliterate({ force: true });
  });

  afterAll(async () => {
    stopTrackingPublisher();
    await closeTrackingHub();
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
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

  it('rejects missing token with 401 and wrong customer with 403', async () => {
    const { orderId, otherCustomerToken } = await seedScenario();

    const noAuth = await request(server).get(`/api/orders/${orderId}/track`);
    expect(noAuth.status).toBe(401);

    const forbidden = await request(server)
      .get(`/api/orders/${orderId}/track`)
      .set('Authorization', `Bearer ${otherCustomerToken}`);
    expect(forbidden.status).toBe(403);
  });

  it('streams snapshot, status, rider_assigned, location with decreasing ETA, and end, then cleans up channels', async () => {
    const {
      orderId,
      riderId,
      customerToken,
      restaurantToken,
      riderToken,
    } = await seedScenario();

    await saveLocation(riderId, 12.9516, 77.5946);

    const stream = openSseReader(
      `${baseUrl}/api/orders/${orderId}/track?token=${encodeURIComponent(customerToken)}`,
    );
    const statusCode = await stream.readyPromise;
    expect(statusCode).toBe(200);

    await waitUntil(() => stream.messages.length >= 1);
    expect(stream.messages[0].type).toBe('snapshot');
    expect(stream.messages[0].status).toBe('ACCEPTED');
    expect(stream.messages[0].eta_seconds).toBeNull();

    await request(server)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurantToken}`)
      .send({ status: 'READY' });

    await waitUntil(() =>
      stream.messages.some((m) => m.type === 'status' && m.status === 'READY'),
    );

    const offered = await dispatchOrder(orderId);
    expect(offered.offered).toBe(true);

    await request(server)
      .post(`/api/riders/${riderId}/offers/${offered.offer.id}/accept`)
      .set('Authorization', `Bearer ${riderToken}`);

    await waitUntil(() =>
      stream.messages.some((m) => m.type === 'rider_assigned'),
    );

    const assignedMsg = stream.messages.find((m) => m.type === 'rider_assigned');
    expect(assignedMsg.rider_id).toBe(riderId);
    const etaFar = assignedMsg.eta_seconds;
    expect(typeof etaFar).toBe('number');

    await request(server)
      .post(`/api/riders/${riderId}/location`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ lat: 12.9666, lng: 77.5946 });

    await waitUntil(() =>
      stream.messages.some((m) => m.type === 'location'),
    );
    const locMsg = stream.messages.find((m) => m.type === 'location');
    expect(locMsg.eta_seconds).toBeLessThan(etaFar);

    await request(server)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ status: 'PICKED_UP' });

    await waitUntil(() =>
      stream.messages.some(
        (m) => m.type === 'status' && m.status === 'PICKED_UP',
      ),
    );
    const pickedUpMsg = stream.messages.find(
      (m) => m.type === 'status' && m.status === 'PICKED_UP',
    );
    expect(pickedUpMsg.eta_seconds).toBeGreaterThan(0);

    await request(server)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${riderToken}`)
      .send({ status: 'DELIVERED' });

    await waitUntil(() => stream.messages.some((m) => m.type === 'end'));
    await waitUntil(() => stream.isDone());

    const endMsg = stream.messages.find((m) => m.type === 'end');
    expect(endMsg.status).toBe('DELIVERED');
    expect(endMsg.eta_seconds).toBe(0);

    await waitUntil(() => getActiveChannelCount() === 0);
  });

  it('fans out events to 20 simultaneous connections and drops channels on disconnect', async () => {
    const { orderId, customerToken, restaurantToken } = await seedScenario();

    const clients = Array.from({ length: 20 }, () =>
      openSseReader(`${baseUrl}/api/orders/${orderId}/track`, {
        Authorization: `Bearer ${customerToken}`,
      }),
    );

    const statuses = await Promise.all(clients.map((c) => c.readyPromise));
    expect(statuses.every((s) => s === 200)).toBe(true);

    await Promise.all(
      clients.map((c) => waitUntil(() => c.messages.length >= 1)),
    );

    await request(server)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${restaurantToken}`)
      .send({ status: 'READY' });

    await Promise.all(
      clients.map((c) =>
        waitUntil(() =>
          c.messages.some((m) => m.type === 'status' && m.status === 'READY'),
        ),
      ),
    );

    for (const c of clients) {
      c.close();
    }

    await waitUntil(() => getActiveChannelCount() === 0);
  });
});
