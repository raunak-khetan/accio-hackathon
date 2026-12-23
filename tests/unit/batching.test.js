import { describe, expect, it } from 'vitest';
import { canBatch } from '../../src/services/batching.service.js';

const baseFirstOrder = {
  status: 'READY',
  restaurant_lat: 12.9716,
  restaurant_lng: 77.5946,
  delivery_lat: 12.9716,
  delivery_lng: 77.5946,
};

describe('batching.service canBatch', () => {
  it('allows batching when pickup and drop are both near', () => {
    const nearOrder = {
      status: 'READY',
      restaurant_lat: 12.975,
      restaurant_lng: 77.595,
      delivery_lat: 12.98,
      delivery_lng: 77.595,
    };

    expect(canBatch(baseFirstOrder, nearOrder)).toBe(true);
  });

  it('rejects batching when pickup is too far', () => {
    const farPickupOrder = {
      status: 'READY',
      restaurant_lat: 12.995,
      restaurant_lng: 77.5946,
      delivery_lat: 12.972,
      delivery_lng: 77.595,
    };

    expect(canBatch(baseFirstOrder, farPickupOrder)).toBe(false);
  });

  it('rejects batching when drop is too far', () => {
    const farDropOrder = {
      status: 'READY',
      restaurant_lat: 12.972,
      restaurant_lng: 77.595,
      delivery_lat: 13.005,
      delivery_lng: 77.5946,
    };

    expect(canBatch(baseFirstOrder, farDropOrder)).toBe(false);
  });

  it('uses riderLocation for pickup check when first order is already PICKED_UP', () => {
    const pickedUpFirst = {
      ...baseFirstOrder,
      status: 'PICKED_UP',
    };
    const newOrder = {
      status: 'READY',
      restaurant_lat: 12.99,
      restaurant_lng: 77.5946,
      delivery_lat: 12.975,
      delivery_lng: 77.595,
    };

    const nearRider = { lat: 12.988, lng: 77.5946 };
    const farRider = { lat: 12.95, lng: 77.5946 };

    expect(canBatch(pickedUpFirst, newOrder, nearRider)).toBe(true);
    expect(canBatch(pickedUpFirst, newOrder, farRider)).toBe(false);
    expect(canBatch(pickedUpFirst, newOrder, null)).toBe(false);
  });

  it('allows orders right within the 1.5 km pickup and 2.5 km drop limits', () => {
    const atLimitOrder = {
      status: 'READY',
      restaurant_lat: 12.985,
      restaurant_lng: 77.5946,
      delivery_lat: 12.994,
      delivery_lng: 77.5946,
    };

    expect(canBatch(baseFirstOrder, atLimitOrder)).toBe(true);
  });
});
