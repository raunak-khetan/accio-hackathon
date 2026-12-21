import { afterAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { app } from '../../src/app.js';
import { pool } from '../../src/config/db.js';
import { signToken } from '../../src/middleware/auth.js';

const runId = Date.now();
const createdUserIds = [];

async function seedActors() {
  const { rows: [customer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`it-cust-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name, default_lat, default_lng) VALUES ($1, 'IT Customer', 12.9716, 77.5946)`,
    [customer.id],
  );

  const { rows: [otherCustomer] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`it-other-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name) VALUES ($1, 'Other Customer')`,
    [otherCustomer.id],
  );

  const { rows: [restaurant] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'restaurant') RETURNING id, role`,
    [`it-rest-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, 'IT Bistro', 12.975, 77.599)`,
    [restaurant.id],
  );

  const { rows: [rider] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'rider') RETURNING id, role`,
    [`it-rider-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO riders (user_id, capacity) VALUES ($1, 2)`,
    [rider.id],
  );

  createdUserIds.push(customer.id, otherCustomer.id, restaurant.id, rider.id);

  return {
    customer: { ...customer, token: signToken(customer) },
    otherCustomer: { ...otherCustomer, token: signToken(otherCustomer) },
    restaurant: { ...restaurant, token: signToken(restaurant) },
    rider: { ...rider, token: signToken(rider) },
    adminToken: signToken({ id: customer.id, role: 'admin' }),
  };
}

function assertErrorShape(body, expectedCode) {
  expect(body).toHaveProperty('error');
  expect(typeof body.error.code).toBe('string');
  expect(typeof body.error.message).toBe('string');
  expect(typeof body.error.request_id).toBe('string');
  if (expectedCode) {
    expect(body.error.code).toBe(expectedCode);
  }
}

describe('Phase 1 API integration', () => {
  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await pool.query(
        'DELETE FROM idempotency_keys WHERE customer_id = ANY($1::uuid[])',
        [createdUserIds],
      );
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

  it('registers, logs in, and enforces 401 and 403', async () => {
    const email = `it-auth-${runId}@tomato.local`;
    const reg = await request(app).post('/api/auth/register').send({
      email,
      password: 'Password123!',
      full_name: 'Integration User',
    });

    expect(reg.status).toBe(201);
    expect(reg.body.user.role).toBe('customer');
    expect(typeof reg.body.token).toBe('string');
    createdUserIds.push(reg.body.user.id);

    const login = await request(app).post('/api/auth/login').send({
      email,
      password: 'Password123!',
    });
    expect(login.status).toBe(200);
    expect(typeof login.body.token).toBe('string');

    const noToken = await request(app).post('/api/orders').send({});
    expect(noToken.status).toBe(401);
    assertErrorShape(noToken.body, 'UNAUTHORIZED');

    const { restaurant } = await seedActors();
    const wrongRole = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${restaurant.token}`)
      .set('Idempotency-Key', `wrong-role-${runId}`)
      .send({
        restaurant_id: restaurant.id,
        items: [{ name: 'Dosa', quantity: 1, unit_price_paise: 10000 }],
      });
    expect(wrongRole.status).toBe(403);
    assertErrorShape(wrongRole.body, 'FORBIDDEN');
  });

  it('handles 25 parallel identical order requests idempotently and rejects conflicts with 422', async () => {
    const { customer, restaurant } = await seedActors();
    const key = `it-idem-25-${runId}`;
    const body = {
      restaurant_id: restaurant.id,
      items: [{ name: 'Idli', quantity: 2, unit_price_paise: 7500 }],
    };

    const responses = await Promise.all(
      Array.from({ length: 25 }, () =>
        request(app)
          .post('/api/orders')
          .set('Authorization', `Bearer ${customer.token}`)
          .set('Idempotency-Key', key)
          .send(body),
      ),
    );

    const ids = new Set(responses.map((r) => r.body.id));
    expect(ids.size).toBe(1);
    expect(responses.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(responses[0].body.total).toBe(15000);
    expect(typeof responses[0].body.total).toBe('number');

    const { rows: [{ count }] } = await pool.query(
      'SELECT COUNT(*)::int AS count FROM orders WHERE customer_id = $1',
      [customer.id],
    );
    expect(count).toBe(1);

    const conflict = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', key)
      .send({
        restaurant_id: restaurant.id,
        items: [{ name: 'Idli', quantity: 3, unit_price_paise: 7500 }],
      });
    expect(conflict.status).toBe(422);
    assertErrorShape(conflict.body, 'IDEMPOTENCY_CONFLICT');
  });

  it('enforces order visibility and serializes parallel status transitions', async () => {
    const { customer, otherCustomer, restaurant, rider, adminToken } =
      await seedActors();

    const created = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `it-vis-${runId}`)
      .send({
        restaurant_id: restaurant.id,
        items: [{ name: 'Biryani', quantity: 1, unit_price_paise: 25000 }],
      });
    expect(created.status).toBe(201);
    const orderId = created.body.id;

    expect(
      (await request(app).get(`/api/orders/${orderId}`).set('Authorization', `Bearer ${customer.token}`)).status,
    ).toBe(200);
    expect(
      (await request(app).get(`/api/orders/${orderId}`).set('Authorization', `Bearer ${restaurant.token}`)).status,
    ).toBe(200);
    expect(
      (await request(app).get(`/api/orders/${orderId}`).set('Authorization', `Bearer ${adminToken}`)).status,
    ).toBe(200);

    const forbiddenCust = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${otherCustomer.token}`);
    expect(forbiddenCust.status).toBe(403);
    assertErrorShape(forbiddenCust.body, 'FORBIDDEN');

    const forbiddenRider = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${rider.token}`);
    expect(forbiddenRider.status).toBe(403);

    const accept = await request(app)
      .post(`/api/orders/${orderId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'ACCEPTED' });
    expect(accept.status).toBe(200);
    expect(accept.body.status).toBe('ACCEPTED');

    const parallelReady = await Promise.all(
      Array.from({ length: 3 }, () =>
        request(app)
          .post(`/api/orders/${orderId}/status`)
          .set('Authorization', `Bearer ${restaurant.token}`)
          .send({ status: 'READY' }),
      ),
    );
    expect(parallelReady.map((r) => r.status).sort()).toEqual([200, 409, 409]);
  });

  it('returns the standard error shape for bad JSON and unknown routes, and serves /docs', async () => {
    const badJson = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"broken":');
    expect(badJson.status).toBe(400);
    assertErrorShape(badJson.body, 'INVALID_JSON');

    const notFound = await request(app).get('/api/does-not-exist');
    expect(notFound.status).toBe(404);
    assertErrorShape(notFound.body, 'NOT_FOUND');

    const spec = await request(app).get('/openapi.json');
    expect(spec.status).toBe(200);
    expect(spec.body.paths).toHaveProperty('/api/orders');
    expect(spec.body.paths).toHaveProperty('/api/orders/{id}/status');
    expect(spec.body.paths).toHaveProperty('/api/eval/actors');

    const docs = await request(app).get('/docs/');
    expect(docs.status).toBe(200);
  });
});
