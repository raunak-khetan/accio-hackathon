import { createHash } from 'node:crypto';
import { withTx } from '../config/db.js';
import {
  attachOrderToIdempotencyKey,
  claimIdempotencyKey,
  findIdempotencyKey,
} from '../models/idempotency.model.js';
import { cancelPendingOffersForOrder } from '../models/offer.model.js';
import {
  findCustomerDefaults,
  findOrderById,
  findOrderByIdForUpdate,
  findRestaurantById,
  insertOrder,
  updateOrderStatus,
} from '../models/order.model.js';
import { insertOrderEvent } from '../models/orderEvent.model.js';
import { AppError } from '../utils/AppError.js';
import { appEvents } from '../utils/events.js';
import { getOrderEta } from './eta.service.js';
import { ORDER_STATES, assertTransition } from './stateMachine.js';

function hashOrderPayload(payload) {
  const canonical = {
    restaurant_id: payload.restaurant_id,
    delivery_lat: payload.delivery_lat ?? null,
    delivery_lng: payload.delivery_lng ?? null,
    items: payload.items.map((item) => ({
      name: item.name,
      quantity: item.quantity,
      unit_price_paise: item.unit_price_paise,
    })),
  };

  return createHash('sha256')
    .update(JSON.stringify(canonical))
    .digest('hex');
}

export function isOrderActor(order, actorId, actorRole) {
  if (actorRole === 'admin' || actorRole === 'system') {
    return true;
  }
  if (actorRole === 'customer') {
    return order.customer_id === actorId;
  }
  if (actorRole === 'restaurant') {
    return order.restaurant_id === actorId;
  }
  if (actorRole === 'rider') {
    return order.assigned_rider_id === actorId;
  }
  return false;
}

export async function createOrder({ customerId, idempotencyKey, payload }) {
  if (!idempotencyKey || !idempotencyKey.trim()) {
    throw new AppError({
      statusCode: 400,
      code: 'MISSING_IDEMPOTENCY_KEY',
      message: 'Idempotency-Key header is required',
    });
  }

  const key = idempotencyKey.trim();
  const requestHash = hashOrderPayload(payload);

  const result = await withTx(async (client) => {
    const claimed = await claimIdempotencyKey(client, {
      customerId,
      key,
      requestHash,
    });

    if (!claimed) {
      const existing = await findIdempotencyKey(client, { customerId, key });

      if (!existing || existing.request_hash !== requestHash) {
        throw new AppError({
          statusCode: 422,
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Idempotency-Key already used with a different request body',
        });
      }

      const existingOrder = await findOrderById(existing.order_id, client);
      return { order: existingOrder, created: false };
    }

    const restaurant = await findRestaurantById(payload.restaurant_id, client);
    if (!restaurant) {
      throw new AppError({
        statusCode: 404,
        code: 'RESTAURANT_NOT_FOUND',
        message: 'Restaurant not found',
      });
    }

    let deliveryLat = payload.delivery_lat;
    let deliveryLng = payload.delivery_lng;

    if (deliveryLat === undefined || deliveryLng === undefined) {
      const defaults = await findCustomerDefaults(customerId, client);
      deliveryLat = defaults?.default_lat ?? undefined;
      deliveryLng = defaults?.default_lng ?? undefined;
    }

    if (deliveryLat === undefined || deliveryLng === undefined) {
      throw new AppError({
        statusCode: 422,
        code: 'VALIDATION_ERROR',
        message: 'Delivery coordinates are required',
      });
    }

    const totalPaise = payload.items.reduce(
      (sum, item) => sum + item.quantity * item.unit_price_paise,
      0,
    );

    const order = await insertOrder(client, {
      customerId,
      restaurantId: payload.restaurant_id,
      totalPaise,
      deliveryLat,
      deliveryLng,
      items: payload.items,
    });

    await insertOrderEvent(client, {
      orderId: order.id,
      actorId: customerId,
      fromStatus: null,
      toStatus: ORDER_STATES.PLACED,
    });

    await attachOrderToIdempotencyKey(client, {
      customerId,
      key,
      orderId: order.id,
    });

    return { order, created: true };
  });

  if (result.created) {
    appEvents.emit('order.created', { order: result.order });
  }

  return result;
}

export async function getOrder({ orderId, actorId, actorRole }) {
  const order = await findOrderById(orderId);

  if (!order) {
    throw new AppError({
      statusCode: 404,
      code: 'ORDER_NOT_FOUND',
      message: 'Order not found',
    });
  }

  if (!isOrderActor(order, actorId, actorRole)) {
    throw new AppError({
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'You do not have access to this order',
    });
  }

  const eta = await getOrderEta(orderId);

  return {
    ...order,
    eta_seconds: eta?.eta_seconds ?? null,
    rider_location: eta?.rider_location ?? null,
  };
}

export async function applyOrderTransition(
  client,
  { orderId, actorId, actorRole, toStatus, details = {} },
) {
  const order = await findOrderByIdForUpdate(client, orderId);

  if (!order) {
    throw new AppError({
      statusCode: 404,
      code: 'ORDER_NOT_FOUND',
      message: 'Order not found',
    });
  }

  if (!isOrderActor(order, actorId, actorRole)) {
    throw new AppError({
      statusCode: 403,
      code: 'FORBIDDEN',
      message: 'You do not have permission to modify this order',
    });
  }

  assertTransition(order.status, toStatus, actorRole);

  const updatedOrder = await updateOrderStatus(client, orderId, toStatus);

  if (toStatus === ORDER_STATES.CANCELLED) {
    await cancelPendingOffersForOrder(client, orderId);
  }

  await insertOrderEvent(client, {
    orderId,
    actorId,
    fromStatus: order.status,
    toStatus,
    details,
  });

  return {
    order: updatedOrder,
    fromStatus: order.status,
    toStatus,
  };
}

export async function changeOrderStatus({
  orderId,
  actorId,
  actorRole,
  toStatus,
  details = {},
}) {
  const transition = await withTx((client) =>
    applyOrderTransition(client, {
      orderId,
      actorId,
      actorRole,
      toStatus,
      details,
    }),
  );

  appEvents.emit('order.status_changed', {
    order: transition.order,
    fromStatus: transition.fromStatus,
    toStatus: transition.toStatus,
    actorId,
    actorRole,
  });

  return transition.order;
}
