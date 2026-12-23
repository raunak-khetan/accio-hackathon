import { describe, expect, it } from 'vitest';
import { calculateEtaSeconds } from '../../src/services/eta.service.js';
import { ORDER_STATES } from '../../src/services/stateMachine.js';
import { distanceKm } from '../../src/utils/geo.js';

const restaurant = { lat: 12.9716, lng: 77.5946 };
const delivery = { lat: 12.9816, lng: 77.5946 };
const riderLocation = { lat: 12.9616, lng: 77.5946 };

describe('eta.service calculateEtaSeconds', () => {
  it('computes rider -> restaurant -> delivery before PICKED_UP', () => {
    const expectedKm =
      distanceKm(
        riderLocation.lat,
        riderLocation.lng,
        restaurant.lat,
        restaurant.lng,
      ) + distanceKm(restaurant.lat, restaurant.lng, delivery.lat, delivery.lng);
    const expectedSeconds = Math.round(((expectedKm * 1.3) / 25) * 3600);

    const eta = calculateEtaSeconds({
      status: ORDER_STATES.READY,
      riderLocation,
      restaurant,
      delivery,
    });

    expect(eta).toBe(expectedSeconds);
    expect(eta).toBeGreaterThan(0);
  });

  it('computes rider -> delivery after PICKED_UP', () => {
    const expectedKm = distanceKm(
      riderLocation.lat,
      riderLocation.lng,
      delivery.lat,
      delivery.lng,
    );
    const expectedSeconds = Math.round(((expectedKm * 1.3) / 25) * 3600);

    const eta = calculateEtaSeconds({
      status: ORDER_STATES.PICKED_UP,
      riderLocation,
      restaurant,
      delivery,
    });

    expect(eta).toBe(expectedSeconds);
  });

  it('returns 0 when status is DELIVERED', () => {
    expect(
      calculateEtaSeconds({
        status: ORDER_STATES.DELIVERED,
        riderLocation,
        restaurant,
        delivery,
      }),
    ).toBe(0);
  });

  it('returns null when rider has no location or is offline', () => {
    expect(
      calculateEtaSeconds({
        status: ORDER_STATES.READY,
        riderLocation: null,
        restaurant,
        delivery,
      }),
    ).toBeNull();
  });

  it('returns null when status is CANCELLED even if rider location exists', () => {
    expect(
      calculateEtaSeconds({
        status: ORDER_STATES.CANCELLED,
        riderLocation,
        restaurant,
        delivery,
      }),
    ).toBeNull();
  });
});
