import { config } from '../config/index.js';
import { findActiveOrders } from '../models/order.model.js';
import { findEventsByOrderIds } from '../models/orderEvent.model.js';
import { ORDER_STATES } from './stateMachine.js';

const STAGE_CATEGORIES = Object.freeze({
  payment: 'PAYMENT_DELAY',
  prep: 'RESTAURANT_SLOW',
  dispatch: 'NO_RIDER_AVAILABLE',
  pickup: 'RIDER_SLOW_TO_PICKUP',
  delivery: 'RIDER_SLOW_TO_DELIVER',
});

function toMs(value) {
  if (!value) {
    return null;
  }
  return new Date(value).getTime();
}

function durationSeconds(startMs, endMs) {
  if (startMs === null || endMs === null) {
    return 0;
  }
  return Math.max(0, Math.round((endMs - startMs) / 1000));
}

function extractStageTimestamps(events) {
  let placedAt = null;
  let acceptedAt = null;
  let readyAt = null;
  let assignedAt = null;
  let pickedUpAt = null;
  let deliveredAt = null;

  for (const event of events) {
    const ts = toMs(event.created_at);
    if (event.to_status === ORDER_STATES.PLACED && placedAt === null) {
      placedAt = ts;
    } else if (event.to_status === ORDER_STATES.ACCEPTED && acceptedAt === null) {
      acceptedAt = ts;
    } else if (
      event.to_status === ORDER_STATES.READY &&
      event.details?.event === 'rider_assigned'
    ) {
      if (assignedAt === null) {
        assignedAt = ts;
      }
    } else if (event.to_status === ORDER_STATES.READY && readyAt === null) {
      readyAt = ts;
    } else if (event.to_status === ORDER_STATES.PICKED_UP && pickedUpAt === null) {
      pickedUpAt = ts;
    } else if (event.to_status === ORDER_STATES.DELIVERED && deliveredAt === null) {
      deliveredAt = ts;
    }
  }

  return {
    placedAt,
    acceptedAt,
    readyAt,
    assignedAt,
    pickedUpAt,
    deliveredAt,
  };
}

export function classifyDelay({ status, events, now = new Date() }) {
  const nowMs = toMs(now);
  const {
    placedAt,
    acceptedAt,
    readyAt,
    assignedAt,
    pickedUpAt,
    deliveredAt,
  } = extractStageTimestamps(events);

  const stageDurations = {
    payment: durationSeconds(
      placedAt,
      acceptedAt ?? (status === ORDER_STATES.PLACED ? nowMs : null),
    ),
    prep: durationSeconds(
      acceptedAt,
      readyAt ?? (status === ORDER_STATES.ACCEPTED ? nowMs : null),
    ),
    dispatch: durationSeconds(
      readyAt,
      assignedAt ??
        (status === ORDER_STATES.READY && assignedAt === null ? nowMs : null),
    ),
    pickup: durationSeconds(
      assignedAt,
      pickedUpAt ??
        (status === ORDER_STATES.READY && assignedAt !== null ? nowMs : null),
    ),
    delivery: durationSeconds(
      pickedUpAt,
      deliveredAt ?? (status === ORDER_STATES.PICKED_UP ? nowMs : null),
    ),
  };

  if (status === ORDER_STATES.CANCELLED) {
    return {
      late: false,
      category: 'CANCELLED',
      stage_durations_seconds: stageDurations,
      worst_stage: null,
    };
  }

  const limits = {
    payment: config.delayPaymentSeconds,
    prep: config.delayPrepSeconds,
    dispatch: config.delayDispatchSeconds,
    pickup: config.delayPickupSeconds,
    delivery: config.delayDeliverySeconds,
  };

  let worstStage = null;
  let worstRatio = 1;

  for (const stage of Object.keys(limits)) {
    const ratio = stageDurations[stage] / limits[stage];
    if (ratio > worstRatio) {
      worstRatio = ratio;
      worstStage = stage;
    }
  }

  if (!worstStage) {
    return {
      late: false,
      category: 'ON_TIME',
      stage_durations_seconds: stageDurations,
      worst_stage: null,
    };
  }

  return {
    late: true,
    category: STAGE_CATEGORIES[worstStage],
    stage_durations_seconds: stageDurations,
    worst_stage: worstStage,
  };
}

export async function getOpsDelays() {
  const activeOrders = await findActiveOrders(200);
  const orderIds = activeOrders.map((order) => order.id);
  const events = await findEventsByOrderIds(orderIds);

  const eventsByOrder = new Map();
  for (const event of events) {
    if (!eventsByOrder.has(event.order_id)) {
      eventsByOrder.set(event.order_id, []);
    }
    eventsByOrder.get(event.order_id).push(event);
  }

  const summary = {};
  const lateOrders = [];
  const now = new Date();

  for (const order of activeOrders) {
    const orderEvents = eventsByOrder.get(order.id) ?? [];
    const classification = classifyDelay({
      status: order.status,
      events: orderEvents,
      now,
    });

    summary[classification.category] =
      (summary[classification.category] ?? 0) + 1;

    if (classification.late) {
      lateOrders.push({
        order_id: order.id,
        status: order.status,
        late: classification.late,
        category: classification.category,
        stage_durations_seconds: classification.stage_durations_seconds,
      });
    }
  }

  return {
    summary,
    orders: lateOrders,
  };
}
