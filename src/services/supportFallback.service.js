import { ORDER_STATES } from './stateMachine.js';
import {
  get_delay_analysis,
  get_order,
  get_tracking,
  list_my_recent_orders,
} from './supportTools.service.js';

const DELAY_KEYWORDS = /\b(late|delay|delayed|why|slow|taking|long)\b/i;

const STATUS_MESSAGES = Object.freeze({
  [ORDER_STATES.PLACED]: 'Your order has been placed and is awaiting payment.',
  [ORDER_STATES.ACCEPTED]:
    'Your order is accepted and the restaurant is preparing it.',
  [ORDER_STATES.READY]: 'Your order is ready for pickup.',
  [ORDER_STATES.PICKED_UP]: 'Your rider has picked up your order and is on the way.',
  [ORDER_STATES.DELIVERED]: 'Your order has been delivered.',
  [ORDER_STATES.CANCELLED]: 'Your order was cancelled.',
});

const DELAY_MESSAGES = Object.freeze({
  PAYMENT_DELAY: 'Payment confirmation is taking longer than expected.',
  RESTAURANT_SLOW: 'Food preparation at the restaurant is taking longer than usual.',
  NO_RIDER_AVAILABLE: 'We are still finding a nearby rider for pickup.',
  RIDER_SLOW_TO_PICKUP: 'The assigned rider is taking longer to reach the restaurant.',
  RIDER_SLOW_TO_DELIVER: 'The delivery trip is taking longer than expected.',
  ON_TIME: 'Your order is currently within expected timelines.',
  CANCELLED: 'This order was cancelled.',
});

function pickOrderFromList(orders) {
  if (!orders || orders.length === 0) {
    return null;
  }

  const active = orders.find(
    (order) =>
      order.status !== ORDER_STATES.DELIVERED &&
      order.status !== ORDER_STATES.CANCELLED,
  );
  return (active ?? orders[0]).order_id;
}

export async function answerWithFallback({ user, question, orderId }) {
  const toolsUsed = [];
  const dataUsed = [];
  let targetOrderId = orderId ?? null;

  if (!targetOrderId) {
    const recent = await list_my_recent_orders({}, user);
    toolsUsed.push({ name: 'list_my_recent_orders', input: {} });
    dataUsed.push(recent);
    targetOrderId = pickOrderFromList(recent.orders);

    if (!targetOrderId) {
      return {
        answer: 'I could not find that order.',
        order_id: null,
        tools_used: toolsUsed,
        data_used: dataUsed,
        source: 'fallback',
      };
    }
  }

  const isDelayQuestion = DELAY_KEYWORDS.test(question);
  if (isDelayQuestion) {
    const delayResult = await get_delay_analysis({ order_id: targetOrderId }, user);
    toolsUsed.push({
      name: 'get_delay_analysis',
      input: { order_id: targetOrderId },
    });
    dataUsed.push(delayResult);

    const trackingResult = await get_tracking({ order_id: targetOrderId }, user);
    toolsUsed.push({
      name: 'get_tracking',
      input: { order_id: targetOrderId },
    });
    dataUsed.push(trackingResult);

    if (delayResult.error || trackingResult.error) {
      return {
        answer: 'I could not find that order.',
        order_id: targetOrderId,
        tools_used: toolsUsed,
        data_used: dataUsed,
        source: 'fallback',
      };
    }

    const statusLine = STATUS_MESSAGES[trackingResult.status] ?? '';
    const delayLine = DELAY_MESSAGES[delayResult.category] ?? '';
    const etaPart =
      typeof trackingResult.eta_seconds === 'number' && trackingResult.eta_seconds > 0
        ? ` Estimated arrival in ${Math.ceil(trackingResult.eta_seconds / 60)} minutes.`
        : '';

    return {
      answer: `${statusLine} ${delayLine}${etaPart}`.trim(),
      order_id: targetOrderId,
      tools_used: toolsUsed,
      data_used: dataUsed,
      delay_category: delayResult.category,
      source: 'fallback',
    };
  }

  const orderResult = await get_order({ order_id: targetOrderId }, user);
  toolsUsed.push({ name: 'get_order', input: { order_id: targetOrderId } });
  dataUsed.push(orderResult);

  const trackingResult = await get_tracking({ order_id: targetOrderId }, user);
  toolsUsed.push({ name: 'get_tracking', input: { order_id: targetOrderId } });
  dataUsed.push(trackingResult);

  if (orderResult.error) {
    return {
      answer: 'I could not find that order.',
      order_id: targetOrderId,
      tools_used: toolsUsed,
      data_used: dataUsed,
      source: 'fallback',
    };
  }

  const statusLine = STATUS_MESSAGES[orderResult.status] ?? '';
  const etaPart =
    typeof trackingResult.eta_seconds === 'number' && trackingResult.eta_seconds > 0
      ? ` Estimated arrival in ${Math.ceil(trackingResult.eta_seconds / 60)} minutes.`
      : '';

  return {
    answer: `${statusLine}${etaPart}`.trim(),
    order_id: targetOrderId,
    tools_used: toolsUsed,
    data_used: dataUsed,
    source: 'fallback',
  };
}
