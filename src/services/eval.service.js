import { randomUUID } from 'node:crypto';
import { signToken } from '../middleware/auth.js';
import { bulkInsertActors } from '../models/eval.model.js';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function jitterCoord(center, maxDelta, min, max) {
  const delta = (Math.random() * 2 - 1) * maxDelta;
  return clamp(Number((center + delta).toFixed(6)), min, max);
}

export async function createEvalActors({
  riders,
  restaurants,
  customers,
  near,
  rider_capacity,
}) {
  const batchId = randomUUID().slice(0, 8);

  const riderEmails = Array.from(
    { length: riders },
    (_, i) => `eval-rider-${batchId}-${i}@tomato.local`,
  );
  const riderCapacities = Array.from({ length: riders }, () => rider_capacity);

  const restaurantEmails = Array.from(
    { length: restaurants },
    (_, i) => `eval-rest-${batchId}-${i}@tomato.local`,
  );
  const restaurantNames = Array.from(
    { length: restaurants },
    (_, i) => `Eval Restaurant ${batchId}-${i}`,
  );
  const restaurantLats = Array.from({ length: restaurants }, () =>
    jitterCoord(near.lat, 0.005, -90, 90),
  );
  const restaurantLngs = Array.from({ length: restaurants }, () =>
    jitterCoord(near.lng, 0.005, -180, 180),
  );

  const customerEmails = Array.from(
    { length: customers },
    (_, i) => `eval-cust-${batchId}-${i}@tomato.local`,
  );
  const customerNames = Array.from(
    { length: customers },
    (_, i) => `Eval Customer ${batchId}-${i}`,
  );
  const customerLats = Array.from({ length: customers }, () =>
    jitterCoord(near.lat, 0.005, -90, 90),
  );
  const customerLngs = Array.from({ length: customers }, () =>
    jitterCoord(near.lng, 0.005, -180, 180),
  );

  const inserted = await bulkInsertActors({
    riderEmails,
    riderCapacities,
    restaurantEmails,
    restaurantNames,
    restaurantLats,
    restaurantLngs,
    customerEmails,
    customerNames,
    customerLats,
    customerLngs,
  });

  return {
    riders: inserted.riders.map((r) => ({
      id: r.id,
      token: signToken(r),
      capacity: r.capacity,
    })),
    restaurants: inserted.restaurants.map((r) => ({
      id: r.id,
      token: signToken(r),
    })),
    customers: inserted.customers.map((c) => ({
      id: c.id,
      token: signToken(c),
    })),
  };
}
