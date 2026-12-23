import { EventEmitter } from 'node:events';

export const ORDER_EVENTS = Object.freeze({
  CREATED: 'order.created',
  STATUS_CHANGED: 'order.status_changed',
  RIDER_ASSIGNED: 'order.rider_assigned',
});

export const appEvents = new EventEmitter();
