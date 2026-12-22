import { AppError } from '../utils/AppError.js';

export const ORDER_STATES = Object.freeze({
  PLACED: 'PLACED',
  ACCEPTED: 'ACCEPTED',
  READY: 'READY',
  PICKED_UP: 'PICKED_UP',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
});

export const FINAL_STATES = new Set([
  ORDER_STATES.DELIVERED,
  ORDER_STATES.CANCELLED,
]);

const TRANSITIONS = Object.freeze({
  [ORDER_STATES.PLACED]: {
    [ORDER_STATES.ACCEPTED]: ['admin', 'payment', 'system'],
    [ORDER_STATES.CANCELLED]: ['customer', 'restaurant', 'admin'],
  },
  [ORDER_STATES.ACCEPTED]: {
    [ORDER_STATES.READY]: ['restaurant', 'admin'],
    [ORDER_STATES.CANCELLED]: ['customer', 'restaurant', 'admin'],
  },
  [ORDER_STATES.READY]: {
    [ORDER_STATES.PICKED_UP]: ['rider', 'admin'],
    [ORDER_STATES.CANCELLED]: ['customer', 'restaurant', 'admin'],
  },
  [ORDER_STATES.PICKED_UP]: {
    [ORDER_STATES.DELIVERED]: ['rider', 'admin'],
  },
  [ORDER_STATES.DELIVERED]: {},
  [ORDER_STATES.CANCELLED]: {},
});

export function isFinalState(status) {
  return FINAL_STATES.has(status);
}

export function canTransition(fromStatus, toStatus) {
  const allowedTargets = TRANSITIONS[fromStatus];
  if (!allowedTargets) {
    return false;
  }

  return Object.hasOwn(allowedTargets, toStatus);
}

export function getAllowedRoles(fromStatus, toStatus) {
  if (!canTransition(fromStatus, toStatus)) {
    return [];
  }

  return TRANSITIONS[fromStatus][toStatus];
}

export function canActorTransition(fromStatus, toStatus, actorRole) {
  return getAllowedRoles(fromStatus, toStatus).includes(actorRole);
}

export function assertTransition(fromStatus, toStatus, actorRole) {
  if (!canTransition(fromStatus, toStatus)) {
    throw new AppError({
      statusCode: 409,
      code: 'INVALID_TRANSITION',
      message: `Cannot transition order from ${fromStatus} to ${toStatus}`,
    });
  }

  if (!canActorTransition(fromStatus, toStatus, actorRole)) {
    throw new AppError({
      statusCode: 403,
      code: 'FORBIDDEN',
      message: `Role ${actorRole} cannot transition order from ${fromStatus} to ${toStatus}`,
    });
  }
}
