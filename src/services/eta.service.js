import { config } from '../config/index.js';
import { findOrderWithRestaurant } from '../models/order.model.js';
import { distanceKm } from '../utils/geo.js';
import { getRiderLocation, isRiderOnline } from './location.service.js';
import { ORDER_STATES } from './stateMachine.js';

export function calculateEtaSeconds({
  status,
  riderLocation,
  restaurant,
  delivery,
}) {
  if (status === ORDER_STATES.DELIVERED) {
    return 0;
  }

  if (status === ORDER_STATES.CANCELLED || !riderLocation) {
    return null;
  }

  let km;
  if (status === ORDER_STATES.PICKED_UP) {
    km = distanceKm(
      riderLocation.lat,
      riderLocation.lng,
      delivery.lat,
      delivery.lng,
    );
  } else {
    km =
      distanceKm(
        riderLocation.lat,
        riderLocation.lng,
        restaurant.lat,
        restaurant.lng,
      ) +
      distanceKm(restaurant.lat, restaurant.lng, delivery.lat, delivery.lng);
  }

  return Math.round(
    ((km * config.roadDistanceFactor) / config.averageSpeedKmh) * 3600,
  );
}

export async function getOrderEta(orderId) {
  const order = await findOrderWithRestaurant(orderId);
  if (!order) {
    return null;
  }

  let riderLocation = null;
  if (order.assigned_rider_id && (await isRiderOnline(order.assigned_rider_id))) {
    riderLocation = await getRiderLocation(order.assigned_rider_id);
  }

  const etaSeconds = calculateEtaSeconds({
    status: order.status,
    riderLocation,
    restaurant: { lat: order.restaurant_lat, lng: order.restaurant_lng },
    delivery: { lat: order.delivery_lat, lng: order.delivery_lng },
  });

  return {
    eta_seconds: etaSeconds,
    rider_location: riderLocation,
  };
}
