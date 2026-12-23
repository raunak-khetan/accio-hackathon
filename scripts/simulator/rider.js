import { distanceKm } from '../../src/utils/geo.js';
import { requestJson } from './api.js';

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function stepToward(current, target, maxStepKm) {
  if (!target) {
    return current;
  }

  const remainingKm = distanceKm(current.lat, current.lng, target.lat, target.lng);
  if (remainingKm <= maxStepKm || remainingKm === 0) {
    return { lat: target.lat, lng: target.lng };
  }

  const ratio = maxStepKm / remainingKm;
  return {
    lat: current.lat + (target.lat - current.lat) * ratio,
    lng: current.lng + (target.lng - current.lng) * ratio,
  };
}

export function createRiderBot({
  baseUrl,
  rider,
  near,
  simSpeedKmh,
  pingIntervalSeconds,
  stats,
}) {
  let position = {
    lat: near.lat + (Math.random() * 2 - 1) * 0.01,
    lng: near.lng + (Math.random() * 2 - 1) * 0.01,
  };
  let running = true;
  let pingedOnce = false;
  let currentTarget = null;
  let heldCount = 0;
  const queue = [];

  async function sendPing() {
    if (currentTarget) {
      const stepKm = (simSpeedKmh * pingIntervalSeconds) / 3600;
      position = stepToward(position, currentTarget, stepKm);
    }

    const res = await requestJson(baseUrl, `/api/riders/${rider.id}/location`, {
      method: 'POST',
      token: rider.token,
      body: position,
    });
    if (res.ok) {
      pingedOnce = true;
    }
  }

  async function pingLoop() {
    while (running) {
      try {
        await sendPing();
      } catch {}
      await sleep(pingIntervalSeconds * 1000);
    }
  }

  async function acceptLoop() {
    while (running) {
      try {
        const res = await requestJson(baseUrl, `/api/riders/${rider.id}/offers`, {
          token: rider.token,
        });
        const offers = res.body?.offers ?? [];
        for (const offer of offers) {
          if (!running) {
            break;
          }

          const acceptRes = await requestJson(
            baseUrl,
            `/api/riders/${rider.id}/offers/${offer.offer_id}/accept`,
            {
              method: 'POST',
              token: rider.token,
            },
          );

          if (acceptRes.status === 409 && acceptRes.body?.error?.code === 'OFFER_EXPIRED') {
            stats.offerExpiredCount += 1;
            continue;
          }

          if (acceptRes.ok && acceptRes.body?.order) {
            const order = acceptRes.body.order;
            if (!stats.acceptedByOrder.has(order.id)) {
              stats.acceptedByOrder.set(order.id, new Set());
              stats.acceptedAt.set(order.id, Date.now());
            }
            stats.acceptedByOrder.get(order.id).add(rider.id);

            heldCount += 1;
            if (heldCount > stats.maxHeld) {
              stats.maxHeld = heldCount;
            }
            if (heldCount > rider.capacity) {
              stats.overCapacityCount += 1;
            }

            queue.push(order);
          }
        }
      } catch {}

      await sleep(1000);
    }
  }

  async function moveUntilNear(target, maxWaitMs = 15000) {
    currentTarget = target;
    const deadline = Date.now() + maxWaitMs;
    while (running && Date.now() < deadline) {
      const dist = distanceKm(position.lat, position.lng, target.lat, target.lng);
      if (dist <= 0.15) {
        break;
      }
      await sleep(250);
    }
  }

  async function deliveryLoop() {
    while (running) {
      if (queue.length === 0) {
        currentTarget = null;
        await sleep(200);
        continue;
      }

      const order = queue.shift();
      const dropTarget = {
        lat: order.delivery_lat,
        lng: order.delivery_lng,
      };
      const pickupTarget = {
        lat: (position.lat + dropTarget.lat) / 2,
        lng: (position.lng + dropTarget.lng) / 2,
      };

      await moveUntilNear(pickupTarget, 4000);
      await requestJson(baseUrl, `/api/orders/${order.id}/status`, {
        method: 'POST',
        token: rider.token,
        body: { status: 'PICKED_UP' },
      });

      await moveUntilNear(dropTarget, 8000);
      const deliveredRes = await requestJson(
        baseUrl,
        `/api/orders/${order.id}/status`,
        {
          method: 'POST',
          token: rider.token,
          body: { status: 'DELIVERED' },
        },
      );

      if (deliveredRes.ok) {
        stats.deliveredOrders.add(order.id);
      }

      heldCount = Math.max(0, heldCount - 1);
      currentTarget = null;
    }
  }

  let loopsPromise = null;

  return {
    start() {
      loopsPromise = Promise.all([pingLoop(), acceptLoop(), deliveryLoop()]);
    },
    async waitForFirstPing() {
      while (!pingedOnce && running) {
        await sleep(50);
      }
    },
    async stop() {
      running = false;
      if (loopsPromise) {
        await loopsPromise;
      }
    },
  };
}
