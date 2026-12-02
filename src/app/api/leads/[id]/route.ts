import { handler, json, readJsonObject } from '@/lib/http';
import { getLeadService } from '@/lib/leads';
import { parseOrThrow, updateLeadSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ id: string }> };

/** GET /api/leads/:id : the lead plus its notes timeline. */
export const GET = handler<Context>(async (_request, { params }) => {
  const { id } = await params;
  return json({ data: await getLeadService().get(id) });
});

/** PATCH /api/leads/:id : change status and/or append a note. */
export const PATCH = handler<Context>(async (request, { params }) => {
  const { id } = await params;
  const body = await readJsonObject(request);
  const input = parseOrThrow(updateLeadSchema, body);
  return json({ data: await getLeadService().update(id, input) });
});
