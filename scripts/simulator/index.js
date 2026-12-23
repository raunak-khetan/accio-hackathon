import 'dotenv/config';
import { requestJson } from './api.js';
import { runOrderFlow } from './order.js';
import { printReport } from './report.js';
import { createRiderBot } from './rider.js';
import { startOrderTracker } from './tracker.js';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
const RIDERS = Number(process.env.RIDERS ?? 100);
const ORDERS = Number(process.env.ORDERS ?? 200);
const ORDER_SPREAD_SECONDS = Number(process.env.ORDER_SPREAD_SECONDS ?? 60);
const SIM_SPEED_KMH = Number(process.env.SIM_SPEED_KMH ?? 120);
const PING_INTERVAL_SECONDS = Number(process.env.PING_INTERVAL_SECONDS ?? 5);
const TRACK_SAMPLE = Number(process.env.TRACK_SAMPLE ?? 5);
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET ?? 'whsec_aiopen_r2_test';

const NEAR_CITY_CENTER = { lat: 12.9716, lng: 77.5946 };

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function pickSampleIndices(total, sampleSize) {
  const indices = Array.from({ length: total }, (_, i) => i);
  for (let i = indices.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  return new Set(indices.slice(0, Math.min(sampleSize, total)));
}

async function main() {
  const runId = Date.now();
  const restaurantCount = Math.max(1, Math.min(20, Math.ceil(ORDERS / 10)));
  const customerCount = Math.max(1, Math.min(50, Math.ceil(ORDERS / 4)));

  const evalRes = await requestJson(BASE_URL, '/api/eval/actors', {
    method: 'POST',
    body: {
      riders: RIDERS,
      restaurants: restaurantCount,
      customers: customerCount,
      near: NEAR_CITY_CENTER,
      rider_capacity: 2,
    },
  });

  if (!evalRes.ok) {
    console.error('Failed to create eval actors:', evalRes.status, evalRes.body);
    process.exit(1);
  }

  const { riders, restaurants, customers } = evalRes.body;
  const stats = {
    createdOrders: new Set(),
    paidOrders: new Set(),
    deliveredOrders: new Set(),
    readyAt: new Map(),
    acceptedAt: new Map(),
    acceptedByOrder: new Map(),
    offerExpiredCount: 0,
    maxHeld: 0,
    overCapacityCount: 0,
  };

  const bots = riders.map((rider) =>
    createRiderBot({
      baseUrl: BASE_URL,
      rider,
      near: NEAR_CITY_CENTER,
      simSpeedKmh: SIM_SPEED_KMH,
      pingIntervalSeconds: PING_INTERVAL_SECONDS,
      stats,
    }),
  );

  for (const bot of bots) {
    bot.start();
  }

  await Promise.all(bots.map((bot) => bot.waitForFirstPing()));

  const sampleIndices = pickSampleIndices(ORDERS, TRACK_SAMPLE);
  const trackers = [];
  const intervalMs =
    ORDERS > 1 ? Math.floor((ORDER_SPREAD_SECONDS * 1000) / ORDERS) : 0;

  const orderPromises = [];
  for (let i = 0; i < ORDERS; i += 1) {
    const customer = customers[i % customers.length];
    const restaurant = restaurants[i % restaurants.length];

    const promise = runOrderFlow({
      baseUrl: BASE_URL,
      customer,
      restaurant,
      webhookSecret: WEBHOOK_SECRET,
      index: i,
      runId,
      stats,
      onOrderCreated: (orderId, token) => {
        if (sampleIndices.has(i)) {
          trackers.push(startOrderTracker({ baseUrl: BASE_URL, orderId, token }));
        }
      },
    });
    orderPromises.push(promise);

    if (intervalMs > 0 && i < ORDERS - 1) {
      await sleep(intervalMs);
    }
  }

  await Promise.all(orderPromises);

  const timeoutMs = Math.max(90000, ORDER_SPREAD_SECONDS * 1000 + 60000);
  const deadline = Date.now() + timeoutMs;
  while (
    Date.now() < deadline &&
    stats.deliveredOrders.size < stats.createdOrders.size
  ) {
    await sleep(500);
  }

  await Promise.all(
    trackers.map((t) => Promise.race([t.wait(), sleep(2000)])),
  );

  for (const tracker of trackers) {
    tracker.stop();
  }
  await Promise.all(bots.map((bot) => bot.stop()));

  const hasFailure = printReport({ stats, trackers });
  if (hasFailure) {
    process.exitCode = 1;
  }
}

await main();
