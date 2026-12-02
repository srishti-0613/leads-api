import { handler, json, readJsonObject } from '@/lib/http';
import { getLeadService } from '@/lib/leads';
import { createLeadSchema, listLeadsQuerySchema, parseOrThrow } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/** POST /api/leads: create a lead (201), or merge into an existing open lead (200). */
export const POST = handler(async (request) => {
  const body = await readJsonObject(request);
  const input = parseOrThrow(createLeadSchema, body);
  const { lead, created } = await getLeadService().create(input);
  return json({ data: lead, meta: { duplicate: !created } }, created ? 201 : 200);
});

/** GET /api/leads?status=&source=&limit=&cursor= : newest first, keyset-paginated. */
export const GET = handler(async (request) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const query = parseOrThrow(listLeadsQuerySchema, params, 'Invalid query parameters');
  const { leads, nextCursor } = await getLeadService().list(query);
  return json({
    data: leads,
    meta: { count: leads.length, limit: query.limit, has_more: nextCursor !== null, next_cursor: nextCursor },
  });
});
