import { redis } from '../config/redis.js';
import { ORDER_EVENTS, appEvents } from '../utils/events.js';

export function orderChannel(orderId) {
  return `order:${orderId}`;
}

export function riderLocationChannel(riderId) {
  return `rider:${riderId}:location`;
}

function publishJson(channel, payload) {
  redis.publish(channel, JSON.stringify(payload)).catch((error) => {
    console.error(`Failed to publish to ${channel}:`, error);
  });
}

function onOrderStatusChanged({ order, toStatus }) {
  publishJson(orderChannel(order.id), {
    type: 'status',
    status: toStatus,
  });
}

function onRiderAssigned({ orderId, riderId }) {
  publishJson(orderChannel(orderId), {
    type: 'rider_assigned',
    rider_id: riderId,
  });
}

let started = false;

export function start() {
  if (started) {
    return;
  }
  started = true;
  appEvents.on(ORDER_EVENTS.STATUS_CHANGED, onOrderStatusChanged);
  appEvents.on(ORDER_EVENTS.RIDER_ASSIGNED, onRiderAssigned);
}

export function stop() {
  if (!started) {
    return;
  }
  started = false;
  appEvents.off(ORDER_EVENTS.STATUS_CHANGED, onOrderStatusChanged);
  appEvents.off(ORDER_EVENTS.RIDER_ASSIGNED, onRiderAssigned);
}
