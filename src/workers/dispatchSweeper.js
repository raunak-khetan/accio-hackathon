import { config } from '../config/index.js';
import { expireStaleOffers } from '../models/offer.model.js';
import { findUnassignedReadyOrders } from '../models/order.model.js';
import { enqueueDispatch } from '../services/dispatchQueue.service.js';

let timer = null;

export async function runDispatchSweep() {
  await expireStaleOffers();
  const orderIds = await findUnassignedReadyOrders(config.dispatchGiveUpMinutes);
  for (const orderId of orderIds) {
    await enqueueDispatch(orderId);
  }
  return orderIds;
}

async function tick() {
  try {
    await runDispatchSweep();
  } catch (error) {
    console.error('Dispatch sweeper failed:', error);
  }
}

export function start() {
  if (timer !== null) {
    return;
  }

  timer = setInterval(tick, config.dispatchRetrySeconds * 1000);
  timer.unref();
}

export function stop() {
  if (timer === null) {
    return;
  }

  clearInterval(timer);
  timer = null;
}
