import { describe, expect, it } from 'vitest';
import { ApiError } from '@/lib/errors';
import { canTransition } from '@/lib/status';
import { createLeadSchema, parseBudget, parseOrThrow } from '@/lib/validation';
import { decodeCursor, encodeCursor } from '@/lib/cursor';

const base = { name: 'Priya Sharma', phone: '416-555-0123', source: 'website' };

describe('createLeadSchema', () => {
  it('cleans and normalises a messy but valid lead', () => {
    const result = parseOrThrow(createLeadSchema, {
      name: '  Priya   Sharma ',
      phone: '(416) 555-0123',
      email: ' Priya@Example.COM ',
      source: 'Instagram',
      budget: '$750,000',
      looking_for: '3-bed detached in Brampton',
      status: 'closed_won', // set by the API: ignored
    });
    expect(result).toEqual({
      name: 'Priya Sharma',
      phone: '+14165550123',
      email: 'priya@example.com',
      source: 'instagram',
      budget: 750000,
      looking_for: '3-bed detached in Brampton',
    });
  });

  it('treats empty optional fields as not provided', () => {
    const result = parseOrThrow(createLeadSchema, { ...base, email: '', budget: '', looking_for: '   ' });
    expect(result.email).toBeUndefined();
    expect(result.budget).toBeUndefined();
    expect(result.looking_for).toBeUndefined();
  });

  it.each([
    ['fb', 'facebook'],
    ['Facebook Ads', 'facebook'],
    ['IG', 'instagram'],
    ['phone_call', 'phone'],
    ['REFERRAL', 'referral'],
  ])('maps source alias %j to %j', (source, expected) => {
    expect(parseOrThrow(createLeadSchema, { ...base, source }).source).toBe(expected);
  });

  it('reports every invalid field at once', () => {
    try {
      parseOrThrow(createLeadSchema, { name: '', phone: '123', email: 'not-an-email', source: 'tiktok', budget: -5 });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      const fields = ((err as ApiError).details as { field: string }[]).map((d) => d.field).sort();
      expect(fields).toEqual(['budget', 'email', 'name', 'phone', 'source']);
    }
  });

  it('requires name, phone and source', () => {
    try {
      parseOrThrow(createLeadSchema, {});
      expect.unreachable();
    } catch (err) {
      const fields = ((err as ApiError).details as { field: string }[]).map((d) => d.field).sort();
      expect(fields).toEqual(['name', 'phone', 'source']);
    }
  });
});

describe('parseBudget', () => {
  it.each([
    [750000, 750000],
    ['750000', 750000],
    ['$750,000', 750000],
    ['750k', 750000],
    ['1.2M', 1200000],
    ['800000 CAD', 800000],
  ])('parses %j as %d', (input, expected) => {
    expect(parseBudget(input)).toBe(expected);
  });

  it('returns NaN for ranges and words so validation can reject them', () => {
    expect(parseBudget('600-700k')).toBeNaN();
    expect(parseBudget('around a million')).toBeNaN();
  });
});

describe('status transitions', () => {
  it('allows forward moves, including skipping steps', () => {
    expect(canTransition('new', 'contacted')).toBe(true);
    expect(canTransition('new', 'qualified')).toBe(true);
    expect(canTransition('contacted', 'closed_lost')).toBe(true);
    expect(canTransition('qualified', 'closed_won')).toBe(true);
  });

  it('blocks moving backwards and leaving a closed state', () => {
    expect(canTransition('contacted', 'new')).toBe(false);
    expect(canTransition('qualified', 'contacted')).toBe(false);
    expect(canTransition('closed_won', 'qualified')).toBe(false);
    expect(canTransition('closed_lost', 'new')).toBe(false);
    expect(canTransition('closed_lost', 'closed_won')).toBe(false);
  });
});

describe('pagination cursor', () => {
  it('round-trips', () => {
    const pos = { createdAt: '2026-12-01T12:00:01.123456+00:00', id: '1b4e28ba-2fa1-11d2-883f-0016d3cca427' };
    expect(decodeCursor(encodeCursor(pos))).toEqual(pos);
  });

  it('rejects tampered or garbage cursors', () => {
    expect(decodeCursor('garbage')).toBeNull();
    expect(decodeCursor(Buffer.from('["not-a-date","x"]').toString('base64url'))).toBeNull();
    expect(decodeCursor(Buffer.from('{"a":1}').toString('base64url'))).toBeNull();
  });
});
