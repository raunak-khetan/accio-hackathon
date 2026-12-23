import { requestJson, sendSignedWebhook } from './api.js';

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function runOrderFlow({
  baseUrl,
  customer,
  restaurant,
  webhookSecret,
  index,
  runId,
  stats,
  onOrderCreated,
}) {
  const createRes = await requestJson(baseUrl, '/api/orders', {
    method: 'POST',
    token: customer.token,
    headers: {
      'Idempotency-Key': `sim-${runId}-${index}`,
    },
    body: {
      restaurant_id: restaurant.id,
      items: [{ name: 'Sim Meal', quantity: 1, unit_price_paise: 15000 }],
    },
  });

  if (!createRes.ok || !createRes.body?.id) {
    return null;
  }

  const order = createRes.body;
  stats.createdOrders.add(order.id);
  if (onOrderCreated) {
    onOrderCreated(order.id, customer.token);
  }

  const payRes = await sendSignedWebhook(
    baseUrl,
    {
      id: `evt-sim-${runId}-${index}`,
      type: 'payment.succeeded',
      data: {
        order_id: order.id,
        amount: order.total,
      },
    },
    webhookSecret,
  );

  if (payRes.ok) {
    stats.paidOrders.add(order.id);
  }

  const prepDelayMs = 3000 + Math.floor(Math.random() * 5000);
  await sleep(prepDelayMs);

  const readyRes = await requestJson(baseUrl, `/api/orders/${order.id}/status`, {
    method: 'POST',
    token: restaurant.token,
    body: { status: 'READY' },
  });

  if (readyRes.ok) {
    stats.readyAt.set(order.id, Date.now());
  }

  return order.id;
}
