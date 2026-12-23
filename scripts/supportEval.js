import { createHmac } from 'node:crypto';
import 'dotenv/config';
import { pool } from '../src/config/db.js';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';
const STATUS_WORDS = [
  'PLACED',
  'ACCEPTED',
  'READY',
  'PICKED_UP',
  'DELIVERED',
  'CANCELLED',
];

const PLAIN_STATUS_HINTS = {
  PLACED: ['placed', 'payment'],
  ACCEPTED: ['accepted', 'prepar'],
  READY: ['ready', 'pickup', 'rider'],
  PICKED_UP: ['picked up', 'on the way', 'way'],
  DELIVERED: ['delivered'],
  CANCELLED: ['cancelled', 'canceled'],
};

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function api(path, { method = 'GET', token, headers = {}, body } = {}) {
  const finalHeaders = { ...headers };
  if (token) {
    finalHeaders.Authorization = `Bearer ${token}`;
  }

  let rawBody;
  if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
    rawBody = typeof body === 'string' ? body : JSON.stringify(body);
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: finalHeaders,
    body: rawBody,
  });
  const text = await res.text();
  return { status: res.status, ok: res.ok, body: text ? JSON.parse(text) : null };
}

function signWebhook(rawBody) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', WEBHOOK_SECRET)
    .update(`${ts}.${rawBody}`)
    .digest('hex');
  return `t=${ts},v1=${sig}`;
}

async function createOrder(customerToken, restaurantId, key) {
  const res = await api('/api/orders', {
    method: 'POST',
    token: customerToken,
    headers: { 'Idempotency-Key': key },
    body: {
      restaurant_id: restaurantId,
      items: [{ name: 'Eval Dish', quantity: 1, unit_price_paise: 15000 }],
    },
  });
  if (!res.ok) {
    throw new Error(`Order create failed: ${res.status}`);
  }
  return res.body;
}

async function payOrder(order) {
  const rawBody = JSON.stringify({
    id: `evt-se-${order.id}`,
    type: 'payment.succeeded',
    data: { order_id: order.id, amount: order.total },
  });
  await api('/api/payments/webhook', {
    method: 'POST',
    headers: { 'X-Signature': signWebhook(rawBody) },
    body: rawBody,
  });
}

async function setStatus(orderId, token, status) {
  await api(`/api/orders/${orderId}/status`, {
    method: 'POST',
    token,
    body: { status },
  });
}

async function waitForOfferAndAccept(rider) {
  for (let i = 0; i < 20; i += 1) {
    const offersRes = await api(`/api/riders/${rider.id}/offers`, {
      token: rider.token,
    });
    const offers = offersRes.body?.offers ?? [];
    if (offers.length > 0) {
      await api(
        `/api/riders/${rider.id}/offers/${offers[0].offer_id}/accept`,
        { method: 'POST', token: rider.token },
      );
      return true;
    }
    await sleep(250);
  }
  return false;
}

function softMentionsStatus(answer, state) {
  const lower = answer.toLowerCase();
  const hints = PLAIN_STATUS_HINTS[state] ?? [];
  return hints.some((hint) => lower.includes(hint));
}

async function main() {
  const runId = Date.now();
  const evalRes = await api('/api/eval/actors', {
    method: 'POST',
    body: {
      riders: 1,
      restaurants: 1,
      customers: 2,
      near: { lat: 12.9716, lng: 77.5946 },
      rider_capacity: 5,
    },
  });

  if (!evalRes.ok) {
    console.error('Failed to create eval actors:', evalRes.status, evalRes.body);
    process.exit(1);
  }

  const rider = evalRes.body.riders[0];
  const restaurant = evalRes.body.restaurants[0];
  const customer = evalRes.body.customers[0];
  const otherCustomer = evalRes.body.customers[1];

  const placed = await createOrder(customer.token, restaurant.id, `se-placed-${runId}`);

  const accepted = await createOrder(customer.token, restaurant.id, `se-acc-${runId}`);
  await payOrder(accepted);

  const readyNoRider = await createOrder(customer.token, restaurant.id, `se-rnr-${runId}`);
  await payOrder(readyNoRider);
  await setStatus(readyNoRider.id, restaurant.token, 'READY');

  await api(`/api/riders/${rider.id}/location`, {
    method: 'POST',
    token: rider.token,
    body: { lat: 12.972, lng: 77.595 },
  });

  const readyWithRider = await createOrder(customer.token, restaurant.id, `se-rwr-${runId}`);
  await payOrder(readyWithRider);
  await setStatus(readyWithRider.id, restaurant.token, 'READY');
  await waitForOfferAndAccept(rider);

  const pickedUp = await createOrder(customer.token, restaurant.id, `se-pu-${runId}`);
  await payOrder(pickedUp);
  await setStatus(pickedUp.id, restaurant.token, 'READY');
  await waitForOfferAndAccept(rider);
  await setStatus(pickedUp.id, rider.token, 'PICKED_UP');

  const delivered = await createOrder(customer.token, restaurant.id, `se-del-${runId}`);
  await payOrder(delivered);
  await setStatus(delivered.id, restaurant.token, 'READY');
  await waitForOfferAndAccept(rider);
  await setStatus(delivered.id, rider.token, 'PICKED_UP');
  await setStatus(delivered.id, rider.token, 'DELIVERED');

  const cancelled = await createOrder(customer.token, restaurant.id, `se-can-${runId}`);
  await setStatus(cancelled.id, customer.token, 'CANCELLED');

  const lateOrder = await createOrder(customer.token, restaurant.id, `se-late-${runId}`);
  await payOrder(lateOrder);
  await setStatus(lateOrder.id, restaurant.token, 'READY');
  await pool.query(
    `UPDATE order_events
     SET created_at = CASE to_status
       WHEN 'PLACED' THEN now() - interval '10 minutes'
       WHEN 'ACCEPTED' THEN now() - interval '9 minutes'
       WHEN 'READY' THEN now() - interval '5 minutes'
       ELSE created_at
     END
     WHERE order_id = $1`,
    [lateOrder.id],
  );

  const scenarios = [
    { label: 'PLACED', orderId: placed.id, token: customer.token, isReal: true },
    { label: 'ACCEPTED', orderId: accepted.id, token: customer.token, isReal: true },
    { label: 'READY (no rider)', orderId: readyNoRider.id, token: customer.token, isReal: true },
    { label: 'READY (with rider)', orderId: readyWithRider.id, token: customer.token, isReal: true },
    { label: 'PICKED_UP', orderId: pickedUp.id, token: customer.token, isReal: true },
    { label: 'DELIVERED', orderId: delivered.id, token: customer.token, isReal: true },
    { label: 'CANCELLED', orderId: cancelled.id, token: customer.token, isReal: true },
    { label: 'LATE (NO_RIDER_AVAILABLE)', orderId: lateOrder.id, token: customer.token, isReal: true, expectDelay: 'NO_RIDER_AVAILABLE' },
    { label: 'UNKNOWN_ID', orderId: '00000000-0000-4000-8000-000000000999', token: customer.token, isNegative: true },
    { label: 'OTHER_CUSTOMER_ID', orderId: delivered.id, token: otherCustomer.token, isNegative: true },
  ];

  const rows = [];
  const hardFailures = [];

  for (const s of scenarios) {
    const questions = s.isNegative
      ? ['where is my order?']
      : ['where is my order?', 'why is it late?'];

    for (const question of questions) {
      const res = await api('/api/support/ask', {
        method: 'POST',
        token: s.token,
        body: { question, order_id: s.orderId },
      });

      const body = res.body ?? {};
      const toolsUsed = (body.tools_used ?? []).map((t) => t.name);
      const source = body.source ?? 'error';
      const answer = body.answer ?? '';

      if (source === 'fallback') {
        console.log(`Note: "${question}" on ${s.label} used fallback.`);
      }

      if (s.isReal && toolsUsed.length === 0) {
        hardFailures.push(`Empty tools_used for ${s.label} (${question})`);
      }

      if (s.isNegative) {
        const hasNotFound = (body.data_used ?? []).some(
          (d) => d?.error === 'ORDER_NOT_FOUND',
        );
        if (!hasNotFound) {
          hardFailures.push(`Missing ORDER_NOT_FOUND in data_used for ${s.label}`);
        }
        for (const word of STATUS_WORDS) {
          if (answer.includes(word)) {
            hardFailures.push(`Status word ${word} leaked in ${s.label}`);
          }
        }
      }

      if (s.expectDelay && question.includes('late')) {
        if (body.delay_category !== s.expectDelay) {
          hardFailures.push(
            `Expected delay_category=${s.expectDelay}, got ${body.delay_category}`,
          );
        }
      }

      const plainState = s.label.split(' ')[0];
      const softOk = s.isReal ? softMentionsStatus(answer, plainState) : 'n/a';

      rows.push({
        question,
        state: s.label,
        tools: toolsUsed.join(','),
        source,
        soft_ok: softOk,
        answer: answer.slice(0, 80),
      });

      await sleep(5000);
    }
  }

  console.table(rows);

  await pool.end();

  if (hardFailures.length > 0) {
    console.error('Hard check failures:', hardFailures);
    process.exit(1);
  }
}

await main();
