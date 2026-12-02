/**
 * Canadian phone number normalisation.
 *
 * Leads arrive in every format imaginable: "(416) 555-0123", "416.555.0123",
 * "+1 416 555 0123", "1-416-555-0123", "4165550123", even as a JSON number.
 * We normalise all of them to E.164 ("+14165550123") so that the same person is
 * recognised no matter how the form or ad tool formatted the number.
 */

/**
 * Canadian geographic and non-geographic area codes (CNAC list, current as of late 2026).
 * Toll-free codes (800, 888, ...) are shared with the US and are not a person's
 * number, so they are not accepted.
 */
export const CANADIAN_AREA_CODES: ReadonlySet<string> = new Set([
  // Ontario
  '226', '249', '289', '343', '365', '382', '416', '437', '519', '548', '613', '647',
  '683', '705', '742', '753', '807', '905', '942',
  // Quebec
  '263', '354', '367', '418', '438', '450', '468', '514', '579', '581', '819', '873',
  // British Columbia
  '236', '250', '257', '604', '672', '778',
  // Alberta
  '368', '403', '587', '780', '825',
  // Saskatchewan
  '306', '474', '639',
  // Manitoba
  '204', '431', '584',
  // New Brunswick, Nova Scotia, PEI
  '428', '506', '782', '902',
  // Newfoundland and Labrador
  '709', '879',
  // Yukon, NWT, Nunavut
  '867',
  // Canadian non-geographic
  '600', '622', '633', '644', '655', '677', '688',
]);

/** Trailing extension such as "ext 22", "ext. 22", "x22" or "#22". */
const EXTENSION_PATTERN = /\s*(?:ext\.?|extension|x|#)\s*\d{1,6}\s*$/i;

/** Characters people legitimately type in a phone number. */
const ALLOWED_CHARS = /^[\d\s().+\-\/]+$/;

export type PhoneResult =
  | { ok: true; e164: string }
  | { ok: false; reason: string };

export function normalizeCanadianPhone(input: unknown): PhoneResult {
  if (typeof input === 'number' && Number.isInteger(input)) {
    input = String(input);
  }
  if (typeof input !== 'string') {
    return { ok: false, reason: 'Phone must be a string' };
  }

  // Extensions are dropped: they don't identify the person and we only store the main line.
  const raw = input.trim().replace(EXTENSION_PATTERN, '');
  if (raw.length === 0) {
    return { ok: false, reason: 'Phone is required' };
  }
  if (!ALLOWED_CHARS.test(raw)) {
    return { ok: false, reason: 'Phone contains invalid characters' };
  }

  let digits = raw.replace(/\D/g, '');

  // International dialling prefix written as 00 (e.g. "001 416 555 0123").
  if (digits.startsWith('001') && digits.length === 13) {
    digits = digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    digits = digits.slice(1);
  } else if (raw.startsWith('+')) {
    // "+44 ..." etc: a non-North-American number.
    return { ok: false, reason: 'Phone must be a Canadian number (+1)' };
  }

  if (digits.length !== 10) {
    return { ok: false, reason: 'Phone must have 10 digits (e.g. 416-555-0123)' };
  }

  const areaCode = digits.slice(0, 3);
  const exchange = digits.slice(3, 6);

  if (!/^[2-9]/.test(exchange)) {
    return { ok: false, reason: 'Phone number is not a valid North American number' };
  }
  if (!CANADIAN_AREA_CODES.has(areaCode)) {
    return { ok: false, reason: `Area code ${areaCode} is not a Canadian area code` };
  }

  return { ok: true, e164: `+1${digits}` };
}
