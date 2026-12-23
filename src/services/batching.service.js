import { config } from '../config/index.js';
import { distanceKm } from '../utils/geo.js';
import { ORDER_STATES } from './stateMachine.js';

export function canBatch(firstOrder, newOrder, riderLocation = null) {
  if (!config.batchNearRuleEnabled) {
    return true;
  }

  let pickupKm;
  if (firstOrder.status === ORDER_STATES.PICKED_UP) {
    if (!riderLocation) {
      return false;
    }
    pickupKm = distanceKm(
      riderLocation.lat,
      riderLocation.lng,
      newOrder.restaurant_lat,
      newOrder.restaurant_lng,
    );
  } else {
    pickupKm = distanceKm(
      firstOrder.restaurant_lat,
      firstOrder.restaurant_lng,
      newOrder.restaurant_lat,
      newOrder.restaurant_lng,
    );
  }

  if (pickupKm > config.batchMaxPickupKm) {
    return false;
  }

  const dropKm = distanceKm(
    firstOrder.delivery_lat,
    firstOrder.delivery_lng,
    newOrder.delivery_lat,
    newOrder.delivery_lng,
  );

  return dropKm <= config.batchMaxDropKm;
}
