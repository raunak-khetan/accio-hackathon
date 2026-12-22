import { config } from '../config/index.js';
import { withTx } from '../config/db.js';
import { findOrderByIdForUpdate } from '../models/order.model.js';
import { insertPaymentEvent } from '../models/payment.model.js';
import { AppError } from '../utils/AppError.js';
import { appEvents } from '../utils/events.js';
import { paymentWebhookSchema } from '../validators/payment.validator.js';
import { applyOrderTransition } from './order.service.js';
import { verifySignature } from './signature.service.js';
import { ORDER_STATES } from './stateMachine.js';

export async function handlePaymentWebhook({ rawBody, signatureHeader, body,
}) {
  const validSignature = verifySignature(
    rawBody,
    signatureHeader,
    config.webhookSecret,
  );

  if (!validSignature) {
    throw new AppError({
      statusCode: 401,
      code: 'INVALID_SIGNATURE',
      message: 'Invalid webhook signature',
    });
  }

  const parsed = paymentWebhookSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError({
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed',
      details: parsed.error.issues.map((issue) => ({
        path: issue.path,
        message: issue.message,
      })),
    });
  }

  const event = parsed.data;
  if (event.type !== 'payment.succeeded') {
    return { received: true, ignored: true };
  }

  const outcome = await withTx(async (client) => {
    const inserted = await insertPaymentEvent(client, {
      eventId: event.id,
      orderId: event.data.order_id,
      amount: event.data.amount,
      type: event.type,
      status: 'succeeded',
    });

    if (!inserted) {
      return {
        response: { received: true, duplicate: true },
        transition: null,
      };
    }

    const order = await findOrderByIdForUpdate(client, event.data.order_id);
    if (!order) {
      return {
        response: { received: true, order_found: false },
        transition: null,
      };
    }

    if (event.data.amount !== order.total) {
      console.warn(
        `Payment amount ${event.data.amount} differs from order ${order.id} total ${order.total}`,
      );
    }

    if (order.status !== ORDER_STATES.PLACED) {
      return {
        response: { received: true },
        transition: null,
      };
    }

    const transition = await applyOrderTransition(client, {
      orderId: order.id,
      actorId: null,
      actorRole: 'system',
      toStatus: ORDER_STATES.ACCEPTED,
      details: {
        event_id: event.id,
        amount: event.data.amount,
      },
    });

    return {
      response: { received: true },
      transition,
    };
  });

  if (outcome.transition) {
    appEvents.emit('order.status_changed', {
      order: outcome.transition.order,
      fromStatus: outcome.transition.fromStatus,
      toStatus: outcome.transition.toStatus,
      actorId: null,
      actorRole: 'system',
    });
  }

  return outcome.response;
}
