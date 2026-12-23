import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { app } from '../../src/app.js';
import { pool } from '../../src/config/db.js';
import { closeRedis, redis } from '../../src/config/redis.js';
import { signToken } from '../../src/middleware/auth.js';
import { askSupport } from '../../src/services/support.service.js';

const runId = Date.now();
const createdUserIds = [];

const STATUS_WORDS = [
  'PLACED',
  'ACCEPTED',
  'READY',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED',
];

async function seedOrder({ status = 'READY', lateDispatch = false } = {}) {
  const { rows: [customer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`sa-cust-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name, default_lat, default_lng) VALUES ($1, 'SA Cust', 12.97, 77.59)`,
    [customer.id],
  );

  const { rows: [otherCustomer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`sa-other-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name) VALUES ($1, 'SA Other')`,
    [otherCustomer.id],
  );

  const { rows: [restaurant] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'restaurant') RETURNING id, role`,
    [`sa-rest-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, 'SA Rest', 12.98, 77.60)`,
    [restaurant.id],
  );

  const { rows: [order] } = await pool.query(
    `INSERT INTO orders (customer_id, restaurant_id, status, total_paise, delivery_lat, delivery_lng)
     VALUES ($1, $2, $3, 18000, 12.97, 77.59)
     RETURNING id, status`,
    [customer.id, restaurant.id, status],
  );

  if (lateDispatch) {
    await pool.query(
      `INSERT INTO order_events (order_id, to_status, created_at)
       VALUES ($1, 'PLACED', now() - interval '10 minutes'),
              ($1, 'ACCEPTED', now() - interval '9 minutes'),
              ($1, 'READY', now() - interval '5 minutes')`,
      [order.id],
    );
  } else {
    await pool.query(
      `INSERT INTO order_events (order_id, to_status) VALUES ($1, $2)`,
      [order.id, status],
    );
  }

  createdUserIds.push(customer.id, otherCustomer.id, restaurant.id);
  return {
    orderId: order.id,
    customer,
    otherCustomer,
    restaurant,
    customerToken: signToken(customer),
    restaurantToken: signToken(restaurant),
  };
}

describe('Support ask service and endpoint integration', () => {
  beforeEach(async () => {
    const keys = await redis.keys('rl:support:*');
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  });

  afterAll(async () => {
    if (redis.status === 'ready') {
      const keys = await redis.keys('rl:support:*');
      if (keys.length > 0) {
        await redis.del(...keys);
      }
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

  it('uses llm answer when fake client calls get_order then answers', async () => {
    const { orderId, customer } = await seedOrder({ status: 'READY' });
    let callCount = 0;
    const fakeLlm = {
      async chat() {
        callCount += 1;
        if (callCount === 1) {
          return {
            text: '',
            toolCalls: [
              { id: 'c1', name: 'get_order', arguments: { order_id: orderId } },
            ],
          };
        }
        return {
          text: 'Your order is ready for pickup.',
          toolCalls: [],
        };
      },
    };

    const result = await askSupport(
      { user: customer, question: 'where is my order?', orderId },
      fakeLlm,
    );

    expect(result.source).toBe('llm');
    expect(result.answer).toBe('Your order is ready for pickup.');
    expect(result.tools_used.map((t) => t.name)).toEqual(['get_order']);
    expect(result.data_used[0].order_id).toBe(orderId);
    expect(result.data_used[0].status).toBe('READY');
  });

  it('falls back when fake client answers without calling any tool', async () => {
    const { orderId, customer } = await seedOrder({ status: 'READY' });
    const fakeLlm = {
      async chat() {
        return { text: 'Guessing it is delivered!', toolCalls: [] };
      },
    };

    const result = await askSupport(
      { user: customer, question: 'where is my order?', orderId },
      fakeLlm,
    );

    expect(result.source).toBe('fallback');
    expect(result.tools_used.length).toBeGreaterThan(0);
  });

  it('falls back when fake client throws or times out', async () => {
    const { orderId, customer } = await seedOrder({ status: 'ACCEPTED' });

    const throwingLlm = {
      async chat() {
        throw new Error('rate limit');
      },
    };
    const res1 = await askSupport(
      { user: customer, question: 'where is my order?', orderId },
      throwingLlm,
    );
    expect(res1.source).toBe('fallback');

    const abortLlm = {
      async chat() {
        const err = new Error('Aborted');
        err.name = 'AbortError';
        throw err;
      },
    };
    const res2 = await askSupport(
      { user: customer, question: 'where is my order?', orderId },
      abortLlm,
    );
    expect(res2.source).toBe('fallback');
  });

  it('stops after 4 model calls when fake client keeps requesting tools and falls back', async () => {
    const { orderId, customer } = await seedOrder({ status: 'READY' });
    let calls = 0;
    const loopLlm = {
      async chat() {
        calls += 1;
        return {
          text: '',
          toolCalls: [
            {
              id: `c-${calls}`,
              name: 'get_order',
              arguments: { order_id: orderId },
            },
          ],
        };
      },
    };

    const result = await askSupport(
      { user: customer, question: 'where is my order?', orderId },
      loopLlm,
    );

    expect(calls).toBe(4);
    expect(result.source).toBe('fallback');
  });

  it('returns ORDER_NOT_FOUND for unknown or another customer order without leaking status', async () => {
    const { orderId, otherCustomer } = await seedOrder({ status: 'DELIVERED' });
    const randomId = '00000000-0000-4000-8000-000000000888';

    const throwingLlm = {
      async chat() {
        throw new Error('offline');
      },
    };

    const unknownRes = await askSupport(
      { user: otherCustomer, question: 'where is my order?', orderId: randomId },
      throwingLlm,
    );
    const foreignRes = await askSupport(
      { user: otherCustomer, question: 'where is my order?', orderId },
      throwingLlm,
    );

    for (const res of [unknownRes, foreignRes]) {
      expect(res.source).toBe('fallback');
      expect(res.data_used[0]).toEqual({ error: 'ORDER_NOT_FOUND' });
      expect(res.answer.toLowerCase()).toContain('could not find');
      for (const word of STATUS_WORDS) {
        expect(res.answer).not.toContain(word);
      }
    }
  });

  it('returns the right delay_category on a seeded late order', async () => {
    const { orderId, customer } = await seedOrder({
      status: 'READY',
      lateDispatch: true,
    });
    const throwingLlm = {
      async chat() {
        throw new Error('offline');
      },
    };

    const result = await askSupport(
      { user: customer, question: 'why is my order late?', orderId },
      throwingLlm,
    );

    expect(result.source).toBe('fallback');
    expect(result.delay_category).toBe('NO_RIDER_AVAILABLE');
  });

  it('enforces validation (400), auth (401/403), and rate limiting (429 on 21st ask)', async () => {
    const { orderId, customerToken, restaurantToken } = await seedOrder({
      status: 'READY',
    });

    const noAuth = await request(app)
      .post('/api/support/ask')
      .send({ question: 'where is my order?' });
    expect(noAuth.status).toBe(401);

    const wrongRole = await request(app)
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${restaurantToken}`)
      .send({ question: 'where is my order?' });
    expect(wrongRole.status).toBe(403);

    const emptyQ = await request(app)
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ question: '   ' });
    expect(emptyQ.status).toBe(400);

    const longQ = await request(app)
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ question: 'a'.repeat(501) });
    expect(longQ.status).toBe(400);

    const badUuid = await request(app)
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ question: 'where?', order_id: 'bad-uuid' });
    expect(badUuid.status).toBe(400);

    for (let i = 0; i < 20; i += 1) {
      const okRes = await request(app)
        .post('/api/support/ask')
        .set('Authorization', `Bearer ${customerToken}`)
        .send({ question: 'where is my order?', order_id: orderId });
      expect(okRes.status).toBe(200);
    }

    const limitedRes = await request(app)
      .post('/api/support/ask')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ question: 'where is my order?', order_id: orderId });
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.body.error.code).toBe('RATE_LIMITED');
  }, 30000);
});
