import { describe, expect, it } from 'vitest';
import { normalizeCanadianPhone } from '@/lib/phone';

describe('normalizeCanadianPhone', () => {
  it.each([
    '(416) 555-0123',
    '416-555-0123',
    '416.555.0123',
    '416 555 0123',
    '4165550123',
    '+1 416 555 0123',
    '+14165550123',
    '1-416-555-0123',
    '1 (416) 555-0123',
    '001 416 555 0123',
    '  416/555/0123  ',
    '416-555-0123 ext. 22',
    '416-555-0123 x22',
  ])('normalises %j to E.164', (input) => {
    expect(normalizeCanadianPhone(input)).toEqual({ ok: true, e164: '+14165550123' });
  });

  it('accepts a phone sent as a JSON number', () => {
    expect(normalizeCanadianPhone(9055550188)).toEqual({ ok: true, e164: '+19055550188' });
  });

  it('accepts newer GTA overlay codes', () => {
    expect(normalizeCanadianPhone('437-555-0100')).toMatchObject({ ok: true });
    expect(normalizeCanadianPhone('942 555 0100')).toMatchObject({ ok: true });
  });

  it.each([
    ['555-0123', /10 digits/],
    ['416-555-01234', /10 digits/],
    ['212-555-0123', /not a Canadian area code/], // New York
    ['800-555-0123', /not a Canadian area code/], // toll-free
    ['416-055-0123', /not a valid North American/],
    ['+44 20 7946 0958', /Canadian number/],
    ['call me maybe', /invalid characters/],
    ['', /required/],
    ['   ', /required/],
  ])('rejects %j', (input, reason) => {
    const result = normalizeCanadianPhone(input);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(reason);
  });

  it('rejects non-string, non-integer values', () => {
    expect(normalizeCanadianPhone({ number: '4165550123' }).ok).toBe(false);
    expect(normalizeCanadianPhone(null).ok).toBe(false);
    expect(normalizeCanadianPhone(416.5).ok).toBe(false);
  });
});
