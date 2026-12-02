import { z } from 'zod';
import { validationError, type FieldIssue } from './errors';
import { normalizeCanadianPhone } from './phone';
import { LEAD_STATUSES } from './status';

export const LEAD_SOURCES = ['website', 'instagram', 'facebook', 'phone', 'referral'] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

/** Common spellings that ad tools and forms send, mapped to our canonical sources. */
const SOURCE_ALIASES: Record<string, LeadSource> = {
  web: 'website',
  'web form': 'website',
  'website form': 'website',
  site: 'website',
  ig: 'instagram',
  insta: 'instagram',
  fb: 'facebook',
  'facebook ads': 'facebook',
  'facebook ad': 'facebook',
  meta: 'facebook',
  call: 'phone',
  'phone call': 'phone',
  referal: 'referral',
};

export function normalizeSource(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const key = value.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  return SOURCE_ALIASES[key] ?? key;
}

/** Collapse whitespace; treat empty / whitespace-only strings as "not provided". */
function cleanText(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const cleaned = value.replace(/\s+/g, ' ').trim();
  return cleaned.length === 0 ? undefined : cleaned;
}

function emptyToUndefined(value: unknown): unknown {
  if (value === null || value === '') return undefined;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
}

const MAX_BUDGET = 100_000_000;

/**
 * Budgets arrive as numbers or as strings like "$750,000", "750k", "1.2M", "800000 CAD".
 * Returns a number, or NaN when the value can't be understood (zod then reports it).
 */
export function parseBudget(value: unknown): unknown {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return value;
  const s = value.trim().toLowerCase().replace(/cad|\$|,|\s/g, '');
  const match = /^(\d+(?:\.\d+)?)([km])?$/.exec(s);
  if (!match) return Number.NaN;
  const multiplier = match[2] === 'k' ? 1_000 : match[2] === 'm' ? 1_000_000 : 1;
  return Math.round(Number(match[1]) * multiplier * 100) / 100;
}

const phoneSchema = z.unknown().transform((value, ctx) => {
  if (value === undefined || value === null || value === '') {
    ctx.addIssue({ code: 'custom', message: 'Phone is required' });
    return z.NEVER;
  }
  const result = normalizeCanadianPhone(value);
  if (!result.ok) {
    ctx.addIssue({ code: 'custom', message: result.reason });
    return z.NEVER;
  }
  return result.e164;
});

export const createLeadSchema = z.object({
  name: z.preprocess(
    cleanText,
    z.string({ error: 'Name is required' }).min(2, 'Name must be at least 2 characters').max(120),
  ),
  phone: phoneSchema,
  email: z.preprocess(
    (v) => {
      const cleaned = emptyToUndefined(v);
      return typeof cleaned === 'string' ? cleaned.trim().toLowerCase() : cleaned;
    },
    z.email({ error: 'Email must be a valid email address' }).max(254).optional(),
  ),
  source: z.preprocess(
    normalizeSource,
    z.enum(LEAD_SOURCES, { error: `Source must be one of: ${LEAD_SOURCES.join(', ')}` }),
  ),
  budget: z.preprocess(
    (v) => parseBudget(emptyToUndefined(v)),
    z
      .number({ error: 'Budget must be a number in CAD, e.g. 750000 or "$750,000"' })
      .positive('Budget must be greater than 0')
      .max(MAX_BUDGET, 'Budget looks unrealistically high')
      .optional(),
  ),
  looking_for: z.preprocess(cleanText, z.string().max(1000).optional()),
  /** Optional first note, e.g. the message box on a website form. */
  notes: z.preprocess(cleanText, z.string().max(2000).optional()),
});
// Unknown fields (including `status`, `id`, timestamps) are stripped: they are set by the API.

export type CreateLeadInput = z.infer<typeof createLeadSchema>;

export const updateLeadSchema = z
  .object({
    status: z.preprocess(
      (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v),
      z.enum(LEAD_STATUSES, { error: `Status must be one of: ${LEAD_STATUSES.join(', ')}` }).optional(),
    ),
    note: z.preprocess(cleanText, z.string().max(2000, 'Note must be 2000 characters or fewer').optional()),
    author: z.preprocess(cleanText, z.string().max(120).optional()),
  })
  .refine((v) => v.status !== undefined || v.note !== undefined, {
    message: 'Provide a status and/or a note',
    path: [],
  });

export type UpdateLeadInput = z.infer<typeof updateLeadSchema>;

export const listLeadsQuerySchema = z.object({
  status: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toLowerCase() : v),
    z.enum(LEAD_STATUSES, { error: `status must be one of: ${LEAD_STATUSES.join(', ')}` }).optional(),
  ),
  source: z.preprocess(
    normalizeSource,
    z.enum(LEAD_SOURCES, { error: `source must be one of: ${LEAD_SOURCES.join(', ')}` }).optional(),
  ),
  limit: z.coerce
    .number({ error: 'limit must be a number' })
    .int('limit must be a whole number')
    .min(1, 'limit must be at least 1')
    .max(100, 'limit can be at most 100')
    .default(20),
  cursor: z.string().min(1).optional(),
});

export type ListLeadsQuery = z.infer<typeof listLeadsQuerySchema>;

function toFieldIssues(error: z.ZodError): FieldIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : '(body)',
    message: issue.message,
  }));
}

/** Parse with a schema, or throw a 400 ApiError listing every problem at once. */
export function parseOrThrow<S extends z.ZodType>(schema: S, data: unknown, message?: string): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) throw validationError(toFieldIssues(result.error), message);
  return result.data;
}
