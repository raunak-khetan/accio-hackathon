import { dispatchQueue } from '../config/queue.js';
import { appEvents } from '../utils/events.js';
import { ORDER_STATES } from './stateMachine.js';

export const JOB_DISPATCH_ORDER = 'dispatch-order';
export const JOB_EXPIRE_OFFER = 'expire-offer';

export async function enqueueDispatch(orderId) {
  return dispatchQueue.add(
    JOB_DISPATCH_ORDER,
    { orderId },
    {
      jobId: `dispatch-${orderId}`,
      removeOnComplete: true,
      removeOnFail: true,
    },
  );
}

export async function enqueueOfferExpiry(offerId, delaySeconds) {
  return dispatchQueue.add(
    JOB_EXPIRE_OFFER,
    { offerId },
    {
      jobId: `expire-${offerId}`,
      delay: delaySeconds * 1000,
      removeOnComplete: true,
      removeOnFail: true,
    },
  );
}

function handleOrderStatusChanged({ order, toStatus }) {
  if (toStatus !== ORDER_STATES.READY) {
    return;
  }

  enqueueDispatch(order.id).catch((error) => {
    console.error(`Failed to enqueue dispatch for order ${order.id}:`, error);
  });
}

appEvents.on('order.status_changed', handleOrderStatusChanged);
