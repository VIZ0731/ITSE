import { describe, expect, it } from 'vitest';
import { formatOsloRange, osloDateTimeToIso } from '../src/client/api';

describe('Europe/Oslo booking time conversion', () => {
  it('converts winter local time from UTC+1 to UTC', () => {
    expect(osloDateTimeToIso('2030-01-20', '10:00')).toBe('2030-01-20T09:00:00.000Z');
    expect(osloDateTimeToIso('2030-01-20', '11:30')).toBe('2030-01-20T10:30:00.000Z');
  });

  it('converts summer local time from daylight UTC+2 to UTC', () => {
    expect(osloDateTimeToIso('2030-07-20', '10:00')).toBe('2030-07-20T08:00:00.000Z');
    expect(osloDateTimeToIso('2030-07-20', '23:45')).toBe('2030-07-20T21:45:00.000Z');
  });

  it('returns null for missing or invalid form values', () => {
    expect(osloDateTimeToIso('', '10:00')).toBeNull();
    expect(osloDateTimeToIso('2030-01-20', '')).toBeNull();
    expect(osloDateTimeToIso('2030-02-31', '10:00')).toBeNull();
  });

  it('formats a same-day stay once and keeps both dates across midnight', () => {
    expect(formatOsloRange('2030-01-20T09:00:00.000Z', '2030-01-20T10:00:00.000Z')).toBe(
      'Sun 20 Jan 2030, 10:00 – 11:00',
    );
    expect(formatOsloRange('2030-07-20T21:30:00.000Z', '2030-07-20T22:30:00.000Z')).toBe(
      'Sat 20 Jul 2030, 23:30 – Sun 21 Jul 2030, 00:30',
    );
  });
});
