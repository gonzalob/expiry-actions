import { describe, expect, it } from 'vitest';
import {
  evaluateItem,
  evaluateSource,
  shouldFail,
  summarizeResults,
} from '../../src/core/evaluate.js';

const NOW = new Date('2026-06-01T00:00:00.000Z');

describe('evaluateItem', () => {
  it('returns OK when expiresAt is null', () => {
    const result = evaluateItem(
      { label: 'No expiry', expiresAt: null },
      { warnDays: 30, now: NOW },
    );
    expect(result.status).toBe('OK');
    expect(result.expiresAt).toBeNull();
    expect(result.daysRemaining).toBeNull();
  });

  it('returns OK when remaining days exceed warnDays', () => {
    const result = evaluateItem(
      { label: 'Future', expiresAt: new Date('2026-08-01T00:00:00.000Z') },
      { warnDays: 30, criticalDays: 7, now: NOW },
    );
    expect(result.status).toBe('OK');
    expect(result.daysRemaining).toBe(61);
  });

  it('returns WARNING when remaining days are within warnDays', () => {
    const result = evaluateItem(
      { label: 'Soon', expiresAt: new Date('2026-06-20T00:00:00.000Z') },
      { warnDays: 30, criticalDays: 7, now: NOW },
    );
    expect(result.status).toBe('WARNING');
    expect(result.daysRemaining).toBe(19);
  });

  it('returns CRITICAL when remaining days are within criticalDays', () => {
    const result = evaluateItem(
      { label: 'Urgent', expiresAt: new Date('2026-06-05T00:00:00.000Z') },
      { warnDays: 30, criticalDays: 7, now: NOW },
    );
    expect(result.status).toBe('CRITICAL');
    expect(result.daysRemaining).toBe(4);
  });

  it('does not classify sub-day future expiration as EXPIRED', () => {
    const result = evaluateItem(
      { label: 'Hours left', expiresAt: new Date('2026-06-01T12:00:00.000Z') },
      { warnDays: 30, criticalDays: 7, now: NOW },
    );
    expect(result.status).toBe('CRITICAL');
    expect(result.daysRemaining).toBe(0);
  });

  it('returns EXPIRED when expiresAt is in the past or equal to now', () => {
    const exactNow = evaluateItem(
      { label: 'Exact', expiresAt: new Date('2026-06-01T00:00:00.000Z') },
      { warnDays: 30, now: NOW },
    );
    expect(exactNow.status).toBe('EXPIRED');

    const past = evaluateItem(
      { label: 'Past', expiresAt: new Date('2026-05-20T00:00:00.000Z') },
      { warnDays: 30, now: NOW },
    );
    expect(past.status).toBe('EXPIRED');
    expect(past.daysRemaining).toBe(-12);
  });
});

describe('evaluateSource & summarizeResults', () => {
  it('picks the worst status per source and across sources', () => {
    const s1 = evaluateSource(
      'pgp-key',
      'key1.asc',
      [
        { label: 'Primary', expiresAt: new Date('2026-09-01T00:00:00.000Z') },
        { label: 'Subkey', expiresAt: new Date('2026-06-15T00:00:00.000Z') },
      ],
      { warnDays: 30, criticalDays: 7, now: NOW },
    );
    const s2 = evaluateSource(
      'pgp-key',
      'key2.asc',
      [{ label: 'Primary', expiresAt: new Date('2026-05-01T00:00:00.000Z') }],
      { warnDays: 30, criticalDays: 7, now: NOW },
    );

    expect(s1.status).toBe('WARNING');
    expect(s2.status).toBe('EXPIRED');

    const summary = summarizeResults([s1, s2]);
    expect(summary.status).toBe('EXPIRED');
    expect(summary.counts).toEqual({ ok: 0, warning: 1, critical: 0, expired: 1 });
  });
});

describe('shouldFail', () => {
  it('respects fail-on levels', () => {
    expect(shouldFail('EXPIRED', 'none')).toBe(false);
    expect(shouldFail('CRITICAL', 'expired')).toBe(false);
    expect(shouldFail('EXPIRED', 'expired')).toBe(true);
    expect(shouldFail('WARNING', 'critical')).toBe(false);
    expect(shouldFail('CRITICAL', 'critical')).toBe(true);
    expect(shouldFail('EXPIRED', 'critical')).toBe(true);
    expect(shouldFail('OK', 'warning')).toBe(false);
    expect(shouldFail('WARNING', 'warning')).toBe(true);
  });
});
