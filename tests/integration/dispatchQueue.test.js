import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/config/db.js';
import { closeQueue, dispatchQueue } from '../../src/config/queue.js';
import { signToken } from '../../src/middleware/auth.js';
import * as dispatchService from '../../src/services/dispatch.service.js';
import { enqueueDispatch } from '../../src/services/dispatchQueue.service.js';
import {
  start as startDispatchWorker,
  stop as stopDispatchWorker,
} from '../../src/workers/dispatch.worker.js';

const runId = Date.now();
const createdUserIds = [];

async function seedOrder(status = 'ACCEPTED') {
  const { rows: [customer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`dq-cust-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name, default_lat, default_lng) VALUES ($1, 'DQ Cust', 12.97, 77.59)`,
    [customer.id],
  );

  const { rows: [restaurant] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'restaurant') RETURNING id, role`,
    [`dq-rest-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, 'DQ Rest', 12.98, 77.60)`,
    [restaurant.id],
  );

  const { rows: [order] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, status, total_paise, delivery_lat, delivery_lng)
     VALUES ($1, $2, $3, 20000, 12.97, 77.59)
     RETURNING id, status`,
    [customer.id, restaurant.id, status],
  );

  createdUserIds.push(customer.id, restaurant.id);

  return {
    order,
    restaurantToken: signToken(restaurant),
    adminToken: signToken({ id: customer.id, role: 'admin' }),
  };
}

function waitFor(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe('Dispatch queue and worker integration', () => {
  beforeEach(async () => {
    await stopDispatchWorker();
    await dispatchQueue.obliterate({ force: true });
  });

  afterAll(async () => {
    await stopDispatchWorker();
    await closeQueue();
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

  it('enqueues one job when order moves to READY and processes it in the worker', async () => {
    const { order, restaurantToken } = await seedOrder('ACCEPTED');
    const dispatchSpy = vi
      .spyOn(dispatchService, 'dispatchOrder')
      .mockResolvedValue({ offered: false });

    const res = await request(app)
      .post(`/api/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${restaurantToken}`)
      .send({ status: 'READY' });

    expect(res.status).toBe(200);
    await waitFor(100);

    const waiting = await dispatchQueue.getWaiting();
    expect(waiting).toHaveLength(1);
    expect(waiting[0].id).toBe(`dispatch-${order.id}`);
    expect(waiting[0].data).toEqual({ orderId: order.id });

    startDispatchWorker();
    await waitFor(300);

    expect(dispatchSpy).toHaveBeenCalledWith(order.id);
    dispatchSpy.mockRestore();
  });

  it('does not enqueue a job for non-READY status transitions', async () => {
    const { order, adminToken } = await seedOrder('PLACED');

    const res = await request(app)
      .post(`/api/orders/${order.id}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ACCEPTED' });

    expect(res.status).toBe(200);
    await waitFor(100);

    const counts = await dispatchQueue.getJobCounts();
    expect(counts.waiting + counts.active + counts.delayed).toBe(0);
  });

  it('ignores duplicate enqueueDispatch calls for the same order id', async () => {
    const orderId = '44444444-4444-4444-8444-444444444444';

    await enqueueDispatch(orderId);
    await enqueueDispatch(orderId);

    const waiting = await dispatchQueue.getWaiting();
    expect(waiting).toHaveLength(1);
    expect(waiting[0].id).toBe(`dispatch-${orderId}`);
  });
});
