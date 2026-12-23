import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeRedis, redis } from '../../src/config/redis.js';
import {
  RIDERS_GEO_KEY,
  RIDERS_LASTSEEN_KEY,
  saveLocation,
} from '../../src/services/location.service.js';
import {
  close as closeTrackingHub,
  getActiveChannelCount,
  subscribe,
} from '../../src/services/trackingHub.service.js';
import {
  orderChannel,
  riderLocationChannel,
  start as startTrackingPublisher,
  stop as stopTrackingPublisher,
} from '../../src/services/trackingPublisher.service.js';
import { ORDER_EVENTS, appEvents } from '../../src/utils/events.js';

function waitFor(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe('Tracking hub and publisher integration', () => {
  const riderId = '55555555-5555-4555-8555-555555555555';
  const orderId = '66666666-6666-4666-8666-666666666666';

  beforeAll(() => {
    startTrackingPublisher();
  });

  afterAll(async () => {
    stopTrackingPublisher();
    await closeTrackingHub();
    if (redis.status === 'ready') {
      await redis.zrem(RIDERS_GEO_KEY, riderId);
      await redis.zrem(RIDERS_LASTSEEN_KEY, riderId);
    }
    await closeRedis();
  });

  it('delivers published messages to one or two listeners and cleans up on unsubscribe', async () => {
    const channel = orderChannel(orderId);
    const receivedA = [];
    const receivedB = [];

    const unsubA = await subscribe(channel, (msg) => receivedA.push(msg));
    const unsubB = await subscribe(channel, (msg) => receivedB.push(msg));
    expect(getActiveChannelCount()).toBe(1);

    await redis.publish(channel, JSON.stringify({ type: 'test', n: 1 }));
    await waitFor(100);

    expect(receivedA).toEqual([{ type: 'test', n: 1 }]);
    expect(receivedB).toEqual([{ type: 'test', n: 1 }]);

    await unsubA();
    expect(getActiveChannelCount()).toBe(1);

    await unsubB();
    expect(getActiveChannelCount()).toBe(0);
  });

  it('publishes status changes from appEvents to order:<orderId>', async () => {
    const received = [];
    const unsub = await subscribe(orderChannel(orderId), (msg) =>
      received.push(msg),
    );

    appEvents.emit(ORDER_EVENTS.STATUS_CHANGED, {
      order: { id: orderId },
      fromStatus: 'PLACED',
      toStatus: 'ACCEPTED',
    });

    await waitFor(100);
    await unsub();

    expect(received).toEqual([{ type: 'status', status: 'ACCEPTED' }]);
  });

  it('publishes rider_assigned from appEvents and location pings from saveLocation', async () => {
    const orderMsgs = [];
    const locMsgs = [];

    const unsubOrder = await subscribe(orderChannel(orderId), (msg) =>
      orderMsgs.push(msg),
    );
    const unsubLoc = await subscribe(riderLocationChannel(riderId), (msg) =>
      locMsgs.push(msg),
    );

    appEvents.emit(ORDER_EVENTS.RIDER_ASSIGNED, { orderId, riderId });
    await saveLocation(riderId, 12.9716, 77.5946);

    await waitFor(100);
    await unsubOrder();
    await unsubLoc();

    expect(orderMsgs).toEqual([{ type: 'rider_assigned', rider_id: riderId }]);
    expect(locMsgs).toHaveLength(1);
    expect(locMsgs[0].lat).toBe(12.9716);
    expect(locMsgs[0].lng).toBe(77.5946);
    expect(typeof locMsgs[0].at).toBe('string');
    expect(getActiveChannelCount()).toBe(0);
  });
});
