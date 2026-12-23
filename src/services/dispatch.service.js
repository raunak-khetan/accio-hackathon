import { config } from '../config/index.js';
import { findOrderWithRestaurant } from '../models/order.model.js';
import { findNearestRiders } from './location.service.js';
import { tryCreateOffer } from './offer.service.js';
import { ORDER_STATES } from './stateMachine.js';

const CANDIDATE_LIMIT = 20;

async function offerFirstEligible(orderId, candidates) {
  for (const candidate of candidates) {
    const result = await tryCreateOffer(orderId, candidate.riderId);
    if (result.offered) {
      return result;
    }
  }

  return null;
}

export async function dispatchOrder(orderId) {
  const order = await findOrderWithRestaurant(orderId);
  if (
    !order ||
    order.status !== ORDER_STATES.READY ||
    order.assigned_rider_id !== null
  ) {
    return { offered: false };
  }

  const primaryCandidates = await findNearestRiders(
    order.restaurant_lat,
    order.restaurant_lng,
    config.dispatchRadiusKm,
    CANDIDATE_LIMIT,
  );
  const primaryOffer = await offerFirstEligible(orderId, primaryCandidates);
  if (primaryOffer) {
    return primaryOffer;
  }

  const expandedCandidates = await findNearestRiders(
    order.restaurant_lat,
    order.restaurant_lng,
    config.dispatchMaxRadiusKm,
    CANDIDATE_LIMIT,
  );
  const expandedOffer = await offerFirstEligible(orderId, expandedCandidates);
  if (expandedOffer) {
    return expandedOffer;
  }

  console.warn(`No eligible rider found for order ${orderId}`);
  return { offered: false };
}
