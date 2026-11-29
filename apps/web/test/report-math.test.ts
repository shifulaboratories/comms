import { describe, it, expect } from 'vitest';
import { percentile, formatDuration, formatPercent } from '../src/lib/report-math';

describe('percentile', () => {
  it('returns null for no data', () => {
    expect(percentile([], 0.5)).toBeNull();
  });
  it('interpolates like percentile_cont', () => {
    expect(percentile([10, 20, 30, 40], 0.5)).toBe(25);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
    expect(percentile([5], 0.9)).toBe(5);
  });
  it('does not care about input order', () => {
    expect(percentile([40, 10, 30, 20], 0.5)).toBe(25);
  });
});

describe('formatDuration', () => {
  it('reads like a person would say it', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(42)).toBe('42s');
    expect(formatDuration(7 * 60)).toBe('7m');
    expect(formatDuration(3600 + 20 * 60)).toBe('1h 20m');
    expect(formatDuration(2 * 3600)).toBe('2h');
    expect(formatDuration(3 * 86400 + 4 * 3600)).toBe('3d 4h');
  });
});

describe('formatPercent', () => {
  it('handles an empty whole', () => {
    expect(formatPercent(1, 0)).toBe('—');
    expect(formatPercent(1, 4)).toBe('25%');
  });
});
