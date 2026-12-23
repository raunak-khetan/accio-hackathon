import { afterAll, describe, expect, it } from 'vitest';
import { pool } from '../../src/config/db.js';
import { closeRedis, redis } from '../../src/config/redis.js';
import {
  RIDERS_GEO_KEY,
  RIDERS_LASTSEEN_KEY,
  saveLocation,
} from '../../src/services/location.service.js';
import {
  SUPPORT_TOOL_DEFINITIONS,
  get_delay_analysis,
  get_order,
  get_order_timeline,
  get_tracking,
  list_my_recent_orders,
} from '../../src/services/supportTools.service.js';

const runId = Date.now();
const createdUserIds = [];
const seededRiderIds = [];

async function seedSupportData() {
  const { rows: [cust1] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`st-cust1-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name, default_lat, default_lng) VALUES ($1, 'Cust One', 12.9816, 77.5946)`,
    [cust1.id],
  );

  const { rows: [cust2] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'customer') RETURNING id, role`,
    [`st-cust2-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO customers (user_id, full_name) VALUES ($1, 'Cust Two')`,
    [cust2.id],
  );

  const { rows: [rest] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'restaurant') RETURNING id, role`,
    [`st-rest-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO restaurants (user_id, name, lat, lng) VALUES ($1, 'ST Rest', 12.9716, 77.5946)`,
    [rest.id],
  );

  const { rows: [rider] } = await pool.query(
    `INSERT INTO users (email, role) VALUES ($1, 'rider') RETURNING id, role`,
    [`st-rider-${runId}-${Math.random()}@tomato.local`],
  );
  await pool.query(
    `INSERT INTO riders (user_id, capacity) VALUES ($1, 2)`,
    [rider.id],
  );

  const orderIds = [];
  for (let i = 0; i < 6; i += 1) {
    const { rows: [order] } = await pool.query(
      `INSERT INTO orders (customer_id, restaurant_id, assigned_rider_id, status, total_paise, delivery_lat, delivery_lng, created_at)
       VALUES ($1, $2, $3, 'READY', 25000, 12.9816, 77.5946, now() + make_interval(secs => $4))
       RETURNING id`,
      [cust1.id, rest.id, i === 5 ? rider.id : null, i],
    );
    await pool.query(
      `INSERT INTO order_items (order_id, name, quantity, unit_price_paise)
       VALUES ($1, 'Secret Burger Name', 1, 25000)`,
      [order.id],
    );
    await pool.query(
      `INSERT INTO order_events (order_id, to_status, created_at)
       VALUES ($1, 'PLACED', now() - interval '10 minutes'),
              ($1, 'ACCEPTED', now() - interval '9 minutes'),
              ($1, 'READY', now() - interval '5 minutes')`,
      [order.id],
    );
    orderIds.push(order.id);
  }

  await saveLocation(rider.id, 12.9616, 77.5946);
  createdUserIds.push(cust1.id, cust2.id, rest.id, rider.id);
  seededRiderIds.push(rider.id);

  return {
    cust1,
    cust2,
    admin: { id: '00000000-0000-4000-8000-000000000000', role: 'admin' },
    newestOrderId: orderIds[5],
  };
}

describe('supportTools.service integration', () => {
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

  it('exports neutral tool definitions', () => {
    expect(SUPPORT_TOOL_DEFINITIONS).toHaveLength(5);
    expect(SUPPORT_TOOL_DEFINITIONS.map((t) => t.name)).toEqual([
      'get_order',
      'get_order_timeline',
      'get_tracking',
      'get_delay_analysis',
      'list_my_recent_orders',
    ]);
  });

  it('returns correct data for all five tools without leaking item names', async () => {
    const { cust1, admin, newestOrderId } = await seedSupportData();

    const orderRes = await get_order({ order_id: newestOrderId }, cust1);
    expect(orderRes.order_id).toBe(newestOrderId);
    expect(orderRes.status).toBe('READY');
    expect(orderRes.total).toBe(25000);
    expect(orderRes.rider_assigned).toBe(true);
    expect(JSON.stringify(orderRes)).not.toContain('Secret Burger Name');

    const timelineRes = await get_order_timeline({ order_id: newestOrderId }, cust1);
    expect(timelineRes.timeline.map((t) => t.status)).toEqual([
      'PLACED',
      'ACCEPTED',
      'READY',
    ]);

    const trackingRes = await get_tracking({ order_id: newestOrderId }, cust1);
    expect(trackingRes.status).toBe('READY');
    expect(typeof trackingRes.eta_seconds).toBe('number');
    expect(trackingRes.rider_location).not.toBeNull();

    const delayRes = await get_delay_analysis({ order_id: newestOrderId }, cust1);
    expect(delayRes.late).toBe(true);
    expect(delayRes.category).toBe('NO_RIDER_AVAILABLE');

    const recentRes = await list_my_recent_orders({}, cust1);
    expect(recentRes.orders).toHaveLength(5);
    expect(recentRes.orders[0].order_id).toBe(newestOrderId);

    const adminRecent = await list_my_recent_orders({}, admin);
    expect(adminRecent.orders).toEqual([]);
  });

  it('enforces ownership, allows admin, and never throws on invalid input', async () => {
    const { cust2, admin, newestOrderId } = await seedSupportData();
    const randomId = '00000000-0000-4000-8000-000000000999';

    const foreignOrder = await get_order({ order_id: newestOrderId }, cust2);
    const missingOrder = await get_order({ order_id: randomId }, cust2);
    const malformedOrder = await get_order({ order_id: 'not-a-uuid' }, cust2);

    expect(foreignOrder).toEqual({ error: 'ORDER_NOT_FOUND' });
    expect(missingOrder).toEqual(foreignOrder);
    expect(malformedOrder).toEqual(foreignOrder);

    const foreignTimeline = await get_order_timeline(
      { order_id: newestOrderId },
      cust2,
    );
    expect(foreignTimeline).toEqual({ error: 'ORDER_NOT_FOUND' });

    const adminOrder = await get_order({ order_id: newestOrderId }, admin);
    expect(adminOrder.order_id).toBe(newestOrderId);
  });
});
