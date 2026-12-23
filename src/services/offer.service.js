import { config } from '../config/index.js';
import { withTx } from '../config/db.js';
import {
  countActivePendingOffersByRider,
  expireOfferIfDue,
  findFirstPendingOfferOrderWithRestaurantByRider,
  findOfferById,
  findOfferByIdForUpdate,
  hasPendingOfferForOrder,
  hasRiderOfferForOrder,
  insertPendingOffer,
  markOfferAccepted,
  markOfferExpired,
} from '../models/offer.model.js';
import {
  assignRiderToOrder,
  countActiveOrdersByRider,
  findFirstActiveOrderWithRestaurantByRider,
  findOrderByIdForUpdate,
  findRestaurantById,
} from '../models/order.model.js';
import { insertOrderEvent } from '../models/orderEvent.model.js';
import { findRiderByIdForUpdate } from '../models/rider.model.js';
import { AppError } from '../utils/AppError.js';
import { ORDER_EVENTS, appEvents } from '../utils/events.js';
import { canBatch } from './batching.service.js';
import { enqueueDispatch, enqueueOfferExpiry } from './dispatchQueue.service.js';
import { getRiderLocation } from './location.service.js';
import { ORDER_STATES } from './stateMachine.js';

async function checkBatchingRules(client, riderId, order, load) {
  if (load !== 1 || !config.batchNearRuleEnabled) {
    return true;
  }

  let firstOrder = await findFirstActiveOrderWithRestaurantByRider(
    client,
    riderId,
  );
  if (!firstOrder) {
    firstOrder = await findFirstPendingOfferOrderWithRestaurantByRider(
      client,
      riderId,
    );
  }

  if (!firstOrder) {
    return true;
  }

  const restaurant = await findRestaurantById(order.restaurant_id, client);
  if (!restaurant) {
    return false;
  }

  const newOrder = {
    status: order.status,
    delivery_lat: order.delivery_lat,
    delivery_lng: order.delivery_lng,
    restaurant_lat: restaurant.lat,
    restaurant_lng: restaurant.lng,
  };

  let riderLocation = null;
  if (firstOrder.status === ORDER_STATES.PICKED_UP) {
    riderLocation = await getRiderLocation(riderId);
  }

  return canBatch(firstOrder, newOrder, riderLocation);
}

export async function tryCreateOffer(orderId, riderId) {
  const result = await withTx(async (client) => {
    const order = await findOrderByIdForUpdate(client, orderId);
    if (
      !order ||
      order.status !== ORDER_STATES.READY ||
      order.assigned_rider_id !== null
    ) {
      return { offered: false };
    }

    if (await hasPendingOfferForOrder(client, orderId)) {
      return { offered: false };
    }

    const rider = await findRiderByIdForUpdate(client, riderId);
    if (!rider) {
      return { offered: false };
    }

    if (await hasRiderOfferForOrder(client, orderId, riderId)) {
      return { offered: false };
    }

    const activeOrders = await countActiveOrdersByRider(client, riderId);
    const activeOffers = await countActivePendingOffersByRider(client, riderId);
    const load = activeOrders + activeOffers;

    if (load >= rider.capacity) {
      return { offered: false };
    }

    const batchEligible = await checkBatchingRules(client, riderId, order, load);
    if (!batchEligible) {
      return { offered: false };
    }

    try {
      const offer = await insertPendingOffer(client, {
        orderId,
        riderId,
        ttlSeconds: config.offerTtlSeconds,
      });

      return { offered: true, offer };
    } catch (error) {
      if (error?.code === '23505') {
        return { offered: false };
      }

      throw error;
    }
  });

  if (result.offered) {
    await enqueueOfferExpiry(result.offer.id, config.offerTtlSeconds);
  }

  return result;
}

export async function acceptOffer(riderId, offerId) {
  const initialOffer = await findOfferById(offerId);
  if (!initialOffer || initialOffer.rider_id !== riderId) {
    throw new AppError({
      statusCode: 404,
      code: 'OFFER_NOT_FOUND',
      message: 'Offer not found',
    });
  }

  const outcome = await withTx(async (client) => {
    const order = await findOrderByIdForUpdate(client, initialOffer.order_id);
    const rider = await findRiderByIdForUpdate(client, riderId);
    const offer = await findOfferByIdForUpdate(client, offerId);

    if (!offer || offer.rider_id !== riderId) {
      throw new AppError({
        statusCode: 404,
        code: 'OFFER_NOT_FOUND',
        message: 'Offer not found',
      });
    }

    if (offer.status === 'ACCEPTED') {
      return {
        expired: false,
        newlyAssigned: false,
        payload: {
          offer_id: offer.id,
          order_id: offer.order_id,
          status: 'ACCEPTED',
          order,
        },
      };
    }

    if (offer.status !== 'PENDING') {
      throw new AppError({
        statusCode: 409,
        code: 'OFFER_NOT_AVAILABLE',
        message: 'Offer is no longer available',
      });
    }

    if (offer.is_expired) {
      await markOfferExpired(client, offer.id);
      return { expired: true, orderId: offer.order_id };
    }

    if (
      !order ||
      order.status !== ORDER_STATES.READY ||
      order.assigned_rider_id !== null
    ) {
      throw new AppError({
        statusCode: 409,
        code: 'ORDER_NOT_AVAILABLE',
        message: 'Order is no longer available for assignment',
      });
    }

    const activeOrders = await countActiveOrdersByRider(client, riderId);
    if (!rider || activeOrders >= rider.capacity) {
      throw new AppError({
        statusCode: 409,
        code: 'RIDER_AT_CAPACITY',
        message: 'Rider is already at capacity',
      });
    }

    let acceptedOffer;
    try {
      acceptedOffer = await markOfferAccepted(client, offer.id);
    } catch (error) {
      if (error?.code === '23505') {
        throw new AppError({
          statusCode: 409,
          code: 'ORDER_NOT_AVAILABLE',
          message: 'Order is no longer available for assignment',
        });
      }
      throw error;
    }

    if (!acceptedOffer) {
      throw new AppError({
        statusCode: 409,
        code: 'OFFER_NOT_AVAILABLE',
        message: 'Offer is no longer available',
      });
    }

    const updatedOrder = await assignRiderToOrder(client, order.id, riderId);
    if (!updatedOrder) {
      throw new AppError({
        statusCode: 409,
        code: 'ORDER_NOT_AVAILABLE',
        message: 'Order is no longer available for assignment',
      });
    }

    await insertOrderEvent(client, {
      orderId: order.id,
      actorId: riderId,
      fromStatus: ORDER_STATES.READY,
      toStatus: ORDER_STATES.READY,
      details: {
        event: 'rider_assigned',
        rider_id: riderId,
      },
    });

    return {
      expired: false,
      newlyAssigned: true,
      payload: {
        offer_id: acceptedOffer.id,
        order_id: updatedOrder.id,
        status: 'ACCEPTED',
        order: updatedOrder,
      },
    };
  });

  if (outcome.expired) {
    await enqueueDispatch(outcome.orderId);
    throw new AppError({
      statusCode: 409,
      code: 'OFFER_EXPIRED',
      message: 'Offer has expired',
    });
  }

  if (outcome.newlyAssigned) {
    appEvents.emit(ORDER_EVENTS.RIDER_ASSIGNED, {
      orderId: outcome.payload.order_id,
      riderId,
    });
  }

  return outcome.payload;
}

export async function expireOffer(offerId) {
  const expired = await expireOfferIfDue(offerId);
  if (!expired) {
    return false;
  }

  await enqueueDispatch(expired.order_id);
  return true;
}
