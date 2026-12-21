import { describe, expect, it } from 'vitest';
import {
  ORDER_STATES,
  assertTransition,
  canActorTransition,
  canTransition,
  isFinalState,
} from '../../src/services/stateMachine.js';
import { AppError } from '../../src/utils/AppError.js';

describe('order stateMachine', () => {
  it('allows the happy path transitions with authorized roles', () => {
    expect(() =>
      assertTransition(ORDER_STATES.PLACED, ORDER_STATES.ACCEPTED, 'admin'),
    ).not.toThrow();
    expect(() =>
      assertTransition(ORDER_STATES.PLACED, ORDER_STATES.ACCEPTED, 'payment'),
    ).not.toThrow();
    expect(() =>
      assertTransition(ORDER_STATES.ACCEPTED, ORDER_STATES.READY, 'restaurant'),
    ).not.toThrow();
    expect(() =>
      assertTransition(ORDER_STATES.READY, ORDER_STATES.PICKED_UP, 'rider'),
    ).not.toThrow();
    expect(() =>
      assertTransition(ORDER_STATES.PICKED_UP, ORDER_STATES.DELIVERED, 'rider'),
    ).not.toThrow();
  });

  it('allows cancellation before PICKED_UP for customer, restaurant, and admin', () => {
    for (const from of [
      ORDER_STATES.PLACED,
      ORDER_STATES.ACCEPTED,
      ORDER_STATES.READY,
    ]) {
      for (const role of ['customer', 'restaurant', 'admin']) {
        expect(() =>
          assertTransition(from, ORDER_STATES.CANCELLED, role),
        ).not.toThrow();
      }
    }
  });

  it('rejects illegal state moves with 409 INVALID_TRANSITION', () => {
    const illegalMoves = [
      [ORDER_STATES.PLACED, ORDER_STATES.READY],
      [ORDER_STATES.PLACED, ORDER_STATES.PICKED_UP],
      [ORDER_STATES.PLACED, ORDER_STATES.DELIVERED],
      [ORDER_STATES.ACCEPTED, ORDER_STATES.PICKED_UP],
      [ORDER_STATES.READY, ORDER_STATES.ACCEPTED],
      [ORDER_STATES.PICKED_UP, ORDER_STATES.CANCELLED],
      [ORDER_STATES.PICKED_UP, ORDER_STATES.READY],
      [ORDER_STATES.PLACED, ORDER_STATES.PLACED],
      ['UNKNOWN', ORDER_STATES.ACCEPTED],
    ];

    for (const [from, to] of illegalMoves) {
      expect(canTransition(from, to)).toBe(false);
      try {
        assertTransition(from, to, 'admin');
        expect.unreachable(`Expected ${from} -> ${to} to throw`);
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect(error.statusCode).toBe(409);
        expect(error.code).toBe('INVALID_TRANSITION');
      }
    }
  });

  it('rejects wrong actors with 403 FORBIDDEN', () => {
    const unauthorizedCases = [
      [ORDER_STATES.PLACED, ORDER_STATES.ACCEPTED, 'customer'],
      [ORDER_STATES.PLACED, ORDER_STATES.ACCEPTED, 'restaurant'],
      [ORDER_STATES.PLACED, ORDER_STATES.ACCEPTED, 'rider'],
      [ORDER_STATES.ACCEPTED, ORDER_STATES.READY, 'customer'],
      [ORDER_STATES.ACCEPTED, ORDER_STATES.READY, 'rider'],
      [ORDER_STATES.READY, ORDER_STATES.PICKED_UP, 'customer'],
      [ORDER_STATES.READY, ORDER_STATES.PICKED_UP, 'restaurant'],
      [ORDER_STATES.PICKED_UP, ORDER_STATES.DELIVERED, 'customer'],
      [ORDER_STATES.PICKED_UP, ORDER_STATES.DELIVERED, 'restaurant'],
      [ORDER_STATES.PLACED, ORDER_STATES.CANCELLED, 'rider'],
      [ORDER_STATES.ACCEPTED, ORDER_STATES.CANCELLED, 'rider'],
      [ORDER_STATES.READY, ORDER_STATES.CANCELLED, 'rider'],
    ];

    for (const [from, to, role] of unauthorizedCases) {
      expect(canActorTransition(from, to, role)).toBe(false);
      try {
        assertTransition(from, to, role);
        expect.unreachable(`Expected ${role} on ${from} -> ${to} to throw`);
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect(error.statusCode).toBe(403);
        expect(error.code).toBe('FORBIDDEN');
      }
    }
  });

  it('treats DELIVERED and CANCELLED as final states with no outgoing transitions', () => {
    expect(isFinalState(ORDER_STATES.DELIVERED)).toBe(true);
    expect(isFinalState(ORDER_STATES.CANCELLED)).toBe(true);
    expect(isFinalState(ORDER_STATES.READY)).toBe(false);

    for (const finalState of [ORDER_STATES.DELIVERED, ORDER_STATES.CANCELLED]) {
      for (const target of Object.values(ORDER_STATES)) {
        expect(canTransition(finalState, target)).toBe(false);
        try {
          assertTransition(finalState, target, 'admin');
          expect.unreachable(`Expected ${finalState} -> ${target} to throw`);
        } catch (error) {
          expect(error).toBeInstanceOf(AppError);
          expect(error.statusCode).toBe(409);
        }
      }
    }
  });
});
