import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/config/db.js';
import { config } from '../../src/config/index.js';

const runId = Date.now();
const createdUserIds = [];
const createdEventIds = [];

function signPayload(rawBody, timestamp, secret = config.webhookSecret) {
  const sig = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

async function seedOrder(status = 'PLACED') {
  const { rows: [customer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id`,
    [`pay-cust-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name, default_lat, default_lng) VALUES ($1, 'Pay Cust', 12.97, 77.59)`,
    [customer.id],
  );

  const { rows: [restaurant] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'restaurant') RETURNING id`,
    [`pay-rest-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, 'Pay Rest', 12.98, 77.60)`,
    [restaurant.id],
  );

  const { rows: [order] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, status, total_paise, delivery_lat, delivery_lng)
     VALUES ($1, $2, $3, 30000, 12.97, 77.59)
     RETURNING id, status, total_paise`,
    [customer.id, restaurant.id, status],
  );

  createdUserIds.push(customer.id, restaurant.id);
  return order;
}

describe('POST /api/payments/webhook integration', () => {
  afterAll(async () => {
    if (createdEventIds.length > 0) {
      await pool.query('DELETE FROM payments WHERE event_id = ANY($1::text[])', [
        createdEventIds,
      ]);
    }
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

  it('rejects forged signature with 401 and keeps order PLACED', async () => {
    const order = await seedOrder('PLACED');
    const eventId = `evt_forged_${runId}`;
    const rawBody = JSON.stringify({
      id: eventId,
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 30000 },
    });
    const now = Math.floor(Date.now() / 1000);
    const header = signPayload(rawBody, now, 'wrong_secret');

    const res = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(rawBody);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_SIGNATURE');

    const { rows: [updated] } = await pool.query(
      'SELECT status FROM orders WHERE id = $1',
      [order.id],
    );
    expect(updated.status).toBe('PLACED');
  });

  it('rejects tampered body with an old valid signature', async () => {
    const order = await seedOrder('PLACED');
    const originalBody = JSON.stringify({
      id: `evt_tamper_${runId}`,
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 30000 },
    });
    const tamperedBody = originalBody.replace('30000', '100');
    const now = Math.floor(Date.now() / 1000);
    const header = signPayload(originalBody, now);

    const res = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(tamperedBody);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_SIGNATURE');
  });

  it('rejects old timestamp with 401', async () => {
    const order = await seedOrder('PLACED');
    const rawBody = JSON.stringify({
      id: `evt_old_${runId}`,
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 30000 },
    });
    const expiredTs = Math.floor(Date.now() / 1000) - 301;
    const header = signPayload(rawBody, expiredTs);

    const res = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(rawBody);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_SIGNATURE');
  });

  it('moves PLACED order to ACCEPTED on valid event and treats replay as duplicate', async () => {
    const order = await seedOrder('PLACED');
    const eventId = `evt_valid_${runId}`;
    createdEventIds.push(eventId);

    const rawBody = JSON.stringify({
      id: eventId,
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 30000 },
    });
    const now = Math.floor(Date.now() / 1000);
    const header = signPayload(rawBody, now);

    const first = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(rawBody);

    expect(first.status).toBe(200);
    expect(first.body).toEqual({ received: true });

    const { rows: [accepted] } = await pool.query(
      'SELECT status FROM orders WHERE id = $1',
      [order.id],
    );
    expect(accepted.status).toBe('ACCEPTED');

    const replay = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(rawBody);

    expect(replay.status).toBe(200);
    expect(replay.body).toEqual({ received: true, duplicate: true });
  });

  it('handles 10 parallel identical valid events with 1 payment row and 1 ACCEPTED event', async () => {
    const order = await seedOrder('PLACED');
    const eventId = `evt_parallel_${runId}`;
    createdEventIds.push(eventId);

    const rawBody = JSON.stringify({
      id: eventId,
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 30000 },
    });
    const now = Math.floor(Date.now() / 1000);
    const header = signPayload(rawBody, now);

    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app)
          .post('/api/payments/webhook')
          .set('Content-Type', 'application/json')
          .set('X-Signature', header)
          .send(rawBody),
      ),
    );

    expect(responses.every((r) => r.status === 200)).toBe(true);
    const freshCount = responses.filter((r) => !r.body.duplicate).length;
    const dupCount = responses.filter((r) => r.body.duplicate === true).length;
    expect(freshCount).toBe(1);
    expect(dupCount).toBe(9);

    const { rows: [{ payCount }] } = await pool.query(
      'SELECT COUNT(*)::int AS "payCount" FROM payments WHERE event_id = $1',
      [eventId],
    );
    expect(payCount).toBe(1);

    const { rows: [{ evtCount }] } = await pool.query(
      "SELECT COUNT(*)::int AS \"evtCount\" FROM order_events WHERE order_id = $1 AND to_status = 'ACCEPTED'",
      [order.id],
    );
    expect(evtCount).toBe(1);
  });

  it('returns 200 for unknown order id without crashing', async () => {
    const eventId = `evt_unknown_${runId}`;
    createdEventIds.push(eventId);

    const rawBody = JSON.stringify({
      id: eventId,
      type: 'payment.succeeded',
      data: {
        order_id: '00000000-0000-4000-8000-000000000099',
        amount: 30000,
      },
    });
    const now = Math.floor(Date.now() / 1000);
    const header = signPayload(rawBody, now);

    const res = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, order_found: false });
  });

  it('keeps an already CANCELLED order in CANCELLED status', async () => {
    const order = await seedOrder('CANCELLED');
    const eventId = `evt_cancelled_${runId}`;
    createdEventIds.push(eventId);

    const rawBody = JSON.stringify({
      id: eventId,
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: 30000 },
    });
    const now = Math.floor(Date.now() / 1000);
    const header = signPayload(rawBody, now);

    const res = await request(app)
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('X-Signature', header)
      .send(rawBody);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true });

    const { rows: [updated] } = await pool.query(
      'SELECT status FROM orders WHERE id = $1',
      [order.id],
    );
    expect(updated.status).toBe('CANCELLED');
  });
});
