import { describe, expect, it } from 'vitest';
import { distanceKm } from '../../src/utils/geo.js';

describe('geo distanceKm', () => {
  it('returns 0 for identical coordinates', () => {
    expect(distanceKm(12.9716, 77.5946, 12.9716, 77.5946)).toBe(0);
  });

  it('computes ~1.11 km per 0.01 degree of latitude', () => {
    const d = distanceKm(12.9716, 77.5946, 12.9816, 77.5946);
    expect(d).toBeCloseTo(1.112, 2);
  });

  it('computes known Bengaluru to Mysuru distance (~128 km)', () => {
    const d = distanceKm(12.9716, 77.5946, 12.2958, 76.6394);
    expect(d).toBeGreaterThan(125);
    expect(d).toBeLessThan(132);
  });
});
