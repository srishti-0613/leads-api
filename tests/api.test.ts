/**
 * End-to-end tests of the route handlers: real Request objects go through auth,
 * validation and the service, backed by the in-memory repository instead of Supabase.
 */
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { GET as getLead, PATCH as patchLead } from '@/app/api/leads/[id]/route';
import { GET as listLeads, POST as createLead } from '@/app/api/leads/route';
import { setLeadRepository } from '@/lib/leads';
import { MemoryLeadRepository } from '@/lib/leads/memory-repository';

const KEY = 'test-key-123';
const BASE = 'http://localhost/api/leads';
let repo: MemoryLeadRepository;

beforeEach(() => {
  process.env.API_KEYS = `old-key, ${KEY}`;
  repo = new MemoryLeadRepository();
  setLeadRepository(repo);
});

afterAll(() => setLeadRepository(null));

function req(url: string, init: { method?: string; body?: unknown; key?: string | null } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (init.key !== null) headers['x-api-key'] = init.key ?? KEY;
  return new Request(url, {
    method: init.method ?? 'GET',
    headers,
    body: init.body === undefined ? undefined : typeof init.body === 'string' ? init.body : JSON.stringify(init.body),
  });
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

async function create(body: Record<string, unknown>) {
  const res = await createLead(req(BASE, { method: 'POST', body }), undefined);
  return { res, json: await res.json() };
}

const priya = { name: 'Priya Sharma', phone: '(416) 555-0123', source: 'instagram', budget: '850k' };

describe('authentication', () => {
  it('rejects a request with no API key (401)', async () => {
    const res = await listLeads(req(BASE, { key: null }), undefined);
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('unauthorized');
  });

  it('rejects a wrong API key (401)', async () => {
    const res = await listLeads(req(BASE, { key: 'nope' }), undefined);
    expect(res.status).toBe(401);
  });

  it('checks the key before validating the body', async () => {
    const res = await createLead(req(BASE, { method: 'POST', body: '{bad json', key: null }), undefined);
    expect(res.status).toBe(401);
  });

  it('accepts any of the configured keys (supports rotation)', async () => {
    const res = await listLeads(req(BASE, { key: 'old-key' }), undefined);
    expect(res.status).toBe(200);
  });

  it('fails closed when no keys are configured (500, not open access)', async () => {
    process.env.API_KEYS = '';
    const res = await listLeads(req(BASE, { key: 'anything' }), undefined);
    expect(res.status).toBe(500);
    expect((await res.json()).error.code).toBe('server_misconfigured');
  });
});

describe('POST /api/leads', () => {
  it('creates a lead with normalised data (201)', async () => {
    const { res, json } = await create({ ...priya, notes: 'Prefers texts after 5pm' });
    expect(res.status).toBe(201);
    expect(json.meta.duplicate).toBe(false);
    expect(json.data).toMatchObject({
      name: 'Priya Sharma',
      phone: '+14165550123',
      source: 'instagram',
      budget: 850000,
      status: 'new',
      email: null,
    });
    expect(json.data.notes).toHaveLength(1);
    expect(json.data.notes[0]).toMatchObject({ kind: 'note', body: 'Prefers texts after 5pm' });
  });

  it('returns 400 with per-field details for bad input', async () => {
    const { res, json } = await create({ name: 'A', phone: '12345', source: 'tiktok', email: 'nope' });
    expect(res.status).toBe(400);
    expect(json.error.code).toBe('validation_error');
    expect(json.error.details.map((d: { field: string }) => d.field).sort()).toEqual(['email', 'name', 'phone', 'source']);
  });

  it('returns 400 for malformed JSON, an empty body or a non-object body', async () => {
    for (const body of ['{"name": ', '', '[1,2]']) {
      const res = await createLead(req(BASE, { method: 'POST', body }), undefined);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe('invalid_json');
    }
  });

  it('returns 413 for an oversized body', async () => {
    const { res } = await create({ ...priya, looking_for: 'x'.repeat(20_000) });
    expect(res.status).toBe(413);
  });
});

describe('duplicate handling', () => {
  it('merges a resubmission of the same phone (any format) into the open lead', async () => {
    const first = await create({ name: 'Priya Sharma', phone: '416-555-0123', source: 'website' });
    const second = await create({
      name: 'priya sharma',
      phone: '+1 (416) 555 0123',
      source: 'facebook',
      email: 'priya@example.com',
      looking_for: 'Condo in Mississauga',
    });

    expect(second.res.status).toBe(200);
    expect(second.json.meta.duplicate).toBe(true);
    expect(second.json.data.id).toBe(first.json.data.id);
    // Empty fields are filled in from the new submission...
    expect(second.json.data.email).toBe('priya@example.com');
    expect(second.json.data.looking_for).toBe('Condo in Mississauga');
    // ...the original source is kept, and the resubmission is recorded as a note.
    expect(second.json.data.source).toBe('website');
    const note = second.json.data.notes.at(-1);
    expect(note.kind).toBe('resubmission');
    expect(note.body).toContain('via facebook');

    const list = await (await listLeads(req(BASE), undefined)).json();
    expect(list.data).toHaveLength(1);
  });

  it('does not overwrite data that is already on the lead', async () => {
    const first = await create({ ...priya, email: 'first@example.com' });
    const second = await create({ ...priya, email: 'second@example.com', budget: 1_000_000 });
    expect(second.json.data.email).toBe('first@example.com');
    expect(second.json.data.budget).toBe(850000);
    expect(second.json.data.notes.at(-1).body).toContain('second@example.com');
    expect(second.json.data.id).toBe(first.json.data.id);
  });

  it('creates a new lead when the earlier lead for that phone is closed', async () => {
    const first = await create(priya);
    await patchLead(req(`${BASE}/${first.json.data.id}`, { method: 'PATCH', body: { status: 'closed_lost' } }), ctx(first.json.data.id));
    const second = await create(priya);
    expect(second.res.status).toBe(201);
    expect(second.json.data.id).not.toBe(first.json.data.id);
  });

  it('handles two identical submissions racing each other', async () => {
    const [a, b] = await Promise.all([create(priya), create(priya)]);
    expect([a.res.status, b.res.status].sort()).toEqual([200, 201]);
    expect(a.json.data.id).toBe(b.json.data.id);
  });
});

describe('GET /api/leads/:id', () => {
  it('returns the lead with notes', async () => {
    const { json } = await create(priya);
    const res = await getLead(req(`${BASE}/${json.data.id}`), ctx(json.data.id));
    expect(res.status).toBe(200);
    expect((await res.json()).data.id).toBe(json.data.id);
  });

  it('returns 404 for an unknown id and for a malformed id', async () => {
    for (const id of ['3f2b8a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', 'not-a-uuid', '1']) {
      const res = await getLead(req(`${BASE}/${id}`), ctx(id));
      expect(res.status).toBe(404);
      expect((await res.json()).error.code).toBe('not_found');
    }
  });
});

describe('PATCH /api/leads/:id', () => {
  async function patch(id: string, body: unknown) {
    const res = await patchLead(req(`${BASE}/${id}`, { method: 'PATCH', body }), ctx(id));
    return { res, json: await res.json() };
  }

  it('moves status forward and records it in the timeline', async () => {
    const { json: created } = await create(priya);
    const { res, json } = await patch(created.data.id, { status: 'contacted', note: 'Left a voicemail', author: 'Aman' });
    expect(res.status).toBe(200);
    expect(json.data.status).toBe('contacted');
    expect(json.data.notes.map((n: { kind: string }) => n.kind)).toEqual(['status_change', 'note']);
    expect(json.data.notes[1]).toMatchObject({ body: 'Left a voicemail', author: 'Aman' });
  });

  it('adds a note without changing status', async () => {
    const { json: created } = await create(priya);
    const { json } = await patch(created.data.id, { note: 'Wants to see 3 homes on Saturday' });
    expect(json.data.status).toBe('new');
    expect(json.data.notes).toHaveLength(1);
  });

  it('rejects moving backwards with 409 and lists allowed statuses', async () => {
    const { json: created } = await create(priya);
    await patch(created.data.id, { status: 'qualified' });
    const { res, json } = await patch(created.data.id, { status: 'new' });
    expect(res.status).toBe(409);
    expect(json.error.code).toBe('invalid_status_transition');
    expect(json.error.details.allowed).toEqual(['closed_won', 'closed_lost']);
  });

  it('rejects any status change on a closed lead', async () => {
    const { json: created } = await create(priya);
    await patch(created.data.id, { status: 'closed_won' });
    const { res } = await patch(created.data.id, { status: 'closed_lost' });
    expect(res.status).toBe(409);
  });

  it('still allows notes on a closed lead', async () => {
    const { json: created } = await create(priya);
    await patch(created.data.id, { status: 'closed_won' });
    const { res } = await patch(created.data.id, { note: 'Sent a closing gift' });
    expect(res.status).toBe(200);
  });

  it('treats setting the current status as a no-op', async () => {
    const { json: created } = await create(priya);
    const { res, json } = await patch(created.data.id, { status: 'new' });
    expect(res.status).toBe(200);
    expect(json.data.notes).toHaveLength(0);
  });

  it('returns 409 conflict if the status changed underneath us', async () => {
    const { json: created } = await create(priya);
    const realUpdate = repo.updateStatus.bind(repo);
    repo.updateStatus = async (id, from, to) => {
      repo._setStatus(id, 'contacted'); // another agent got there first
      return realUpdate(id, from, to);
    };
    const { res, json } = await patch(created.data.id, { status: 'qualified' });
    expect(res.status).toBe(409);
    expect(json.error.code).toBe('conflict');
  });

  it('returns 400 for an empty update, unknown status or overly long note', async () => {
    const { json: created } = await create(priya);
    for (const body of [{}, { status: 'won' }, { note: 'x'.repeat(2001) }, { note: '   ' }]) {
      const { res, json } = await patch(created.data.id, body);
      expect(res.status).toBe(400);
      expect(json.error.code).toBe('validation_error');
    }
  });

  it('returns 404 for an unknown lead', async () => {
    const { res } = await patch('3f2b8a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b', { status: 'contacted' });
    expect(res.status).toBe(404);
  });
});

describe('GET /api/leads (filtering and pagination)', () => {
  async function seed() {
    const sources = ['website', 'instagram', 'facebook', 'phone', 'referral'];
    for (let i = 0; i < 25; i++) {
      await create({ name: `Lead ${i}`, phone: `416555${String(1000 + i)}`, source: sources[i % 5] });
    }
  }

  async function list(qs: string) {
    const res = await listLeads(req(`${BASE}${qs}`), undefined);
    return { res, json: await res.json() };
  }

  it('returns newest first with a default page size of 20', async () => {
    await seed();
    const { json } = await list('');
    expect(json.data).toHaveLength(20);
    expect(json.data[0].name).toBe('Lead 24');
    expect(json.meta).toMatchObject({ count: 20, limit: 20, has_more: true });
  });

  it('walks every lead exactly once using next_cursor', async () => {
    await seed();
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const { json }: { json: { data: { id: string }[]; meta: { next_cursor: string | null } } } = await list(
        `?limit=7${cursor ? `&cursor=${cursor}` : ''}`,
      );
      seen.push(...json.data.map((l) => l.id));
      cursor = json.meta.next_cursor;
    } while (cursor);
    expect(seen).toHaveLength(25);
    expect(new Set(seen).size).toBe(25);
  });

  it('filters by status and source together', async () => {
    await seed();
    const all = await list('?source=instagram&limit=100');
    expect(all.json.data).toHaveLength(5);
    const target = all.json.data[0].id;
    await patchLead(req(`${BASE}/${target}`, { method: 'PATCH', body: { status: 'contacted' } }), ctx(target));

    const { json } = await list('?source=instagram&status=contacted');
    expect(json.data.map((l: { id: string }) => l.id)).toEqual([target]);
    expect(json.meta.has_more).toBe(false);
    expect(json.meta.next_cursor).toBeNull();
  });

  it('returns an empty page, not an error, when nothing matches', async () => {
    const { res, json } = await list('?status=closed_won');
    expect(res.status).toBe(200);
    expect(json.data).toEqual([]);
  });

  it.each(['?status=pending', '?source=tiktok', '?limit=0', '?limit=500', '?limit=abc', '?cursor=garbage'])(
    'returns 400 for invalid query %s',
    async (qs) => {
      const { res, json } = await list(qs);
      expect(res.status).toBe(400);
      expect(json.error.code).toBe('validation_error');
    },
  );
});
