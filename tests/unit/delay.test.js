import { describe, expect, it } from 'vitest';
import { classifyDelay } from '../../src/services/delay.service.js';

const base = new Date('2026-12-23T12:00:00.000Z').getTime();

function at(offsetSeconds) {
  return new Date(base + offsetSeconds * 1000).toISOString();
}

describe('delay.service classifyDelay', () => {
  it('classifies an order within all thresholds as ON_TIME', () => {
    const result = classifyDelay({
      status: 'READY',
      now: at(300),
      events: [
        { to_status: 'PLACED', created_at: at(0), details: {} },
        { to_status: 'ACCEPTED', created_at: at(60), details: {} },
        { to_status: 'READY', created_at: at(240), details: {} },
      ],
    });

    expect(result.late).toBe(false);
    expect(result.category).toBe('ON_TIME');
    expect(result.worst_stage).toBeNull();
  });

  it('detects PAYMENT_DELAY, RESTAURANT_SLOW, NO_RIDER_AVAILABLE, RIDER_SLOW_TO_PICKUP, and RIDER_SLOW_TO_DELIVER', () => {
    expect(
      classifyDelay({
        status: 'PLACED',
        now: at(200),
        events: [{ to_status: 'PLACED', created_at: at(0), details: {} }],
      }).category,
    ).toBe('PAYMENT_DELAY');

    expect(
      classifyDelay({
        status: 'ACCEPTED',
        now: at(1000),
        events: [
          { to_status: 'PLACED', created_at: at(0), details: {} },
          { to_status: 'ACCEPTED', created_at: at(30), details: {} },
        ],
      }).category,
    ).toBe('RESTAURANT_SLOW');

    expect(
      classifyDelay({
        status: 'READY',
        now: at(300),
        events: [
          { to_status: 'PLACED', created_at: at(0), details: {} },
          { to_status: 'ACCEPTED', created_at: at(30), details: {} },
          { to_status: 'READY', created_at: at(100), details: {} },
        ],
      }).category,
    ).toBe('NO_RIDER_AVAILABLE');

    expect(
      classifyDelay({
        status: 'READY',
        now: at(900),
        events: [
          { to_status: 'PLACED', created_at: at(0), details: {} },
          { to_status: 'ACCEPTED', created_at: at(30), details: {} },
          { to_status: 'READY', created_at: at(100), details: {} },
          {
            to_status: 'READY',
            created_at: at(150),
            details: { event: 'rider_assigned', rider_id: 'r1' },
          },
        ],
      }).category,
    ).toBe('RIDER_SLOW_TO_PICKUP');

    expect(
      classifyDelay({
        status: 'PICKED_UP',
        now: at(1500),
        events: [
          { to_status: 'PLACED', created_at: at(0), details: {} },
          { to_status: 'ACCEPTED', created_at: at(30), details: {} },
          { to_status: 'READY', created_at: at(100), details: {} },
          {
            to_status: 'READY',
            created_at: at(150),
            details: { event: 'rider_assigned', rider_id: 'r1' },
          },
          { to_status: 'PICKED_UP', created_at: at(250), details: {} },
        ],
      }).category,
    ).toBe('RIDER_SLOW_TO_DELIVER');
  });

  it('breaks ties by highest ratio (spent / limit)', () => {
    const result = classifyDelay({
      status: 'READY',
      now: at(600),
      events: [
        { to_status: 'PLACED', created_at: at(0), details: {} },
        { to_status: 'ACCEPTED', created_at: at(240), details: {} },
        { to_status: 'READY', created_at: at(300), details: {} },
      ],
    });

    expect(result.late).toBe(true);
    expect(result.worst_stage).toBe('dispatch');
    expect(result.category).toBe('NO_RIDER_AVAILABLE');
  });

  it('classifies DELIVERED orders that were late after the fact', () => {
    const result = classifyDelay({
      status: 'DELIVERED',
      now: at(5000),
      events: [
        { to_status: 'PLACED', created_at: at(0), details: {} },
        { to_status: 'ACCEPTED', created_at: at(20), details: {} },
        { to_status: 'READY', created_at: at(1200), details: {} },
        {
          to_status: 'READY',
          created_at: at(1220),
          details: { event: 'rider_assigned', rider_id: 'r1' },
        },
        { to_status: 'PICKED_UP', created_at: at(1300), details: {} },
        { to_status: 'DELIVERED', created_at: at(1600), details: {} },
      ],
    });

    expect(result.late).toBe(true);
    expect(result.category).toBe('RESTAURANT_SLOW');
  });

  it('returns late=false and category CANCELLED for cancelled orders', () => {
    const result = classifyDelay({
      status: 'CANCELLED',
      now: at(5000),
      events: [
        { to_status: 'PLACED', created_at: at(0), details: {} },
        { to_status: 'CANCELLED', created_at: at(400), details: {} },
      ],
    });

    expect(result.late).toBe(false);
    expect(result.category).toBe('CANCELLED');
    expect(result.worst_stage).toBeNull();
  });
});
