import { requireApiKey } from './auth';
import { ApiError } from './errors';

const MAX_BODY_BYTES = 16 * 1024;

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function errorResponse(err: ApiError): Response {
  return json(
    { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } },
    err.status,
  );
}

/**
 * Wraps every route handler:
 *  1. checks the API key BEFORE doing any work (so unauthenticated callers learn nothing),
 *  2. turns ApiErrors into the standard error JSON,
 *  3. turns anything unexpected into a generic 500 (details are logged, never leaked).
 */
export function handler<C>(fn: (request: Request, context: C) => Promise<Response>) {
  return async (request: Request, context: C): Promise<Response> => {
    try {
      requireApiKey(request);
      return await fn(request, context);
    } catch (err) {
      if (err instanceof ApiError) return errorResponse(err);
      console.error('Unhandled error:', err);
      return errorResponse(new ApiError(500, 'internal_error', 'Something went wrong on our side. Please try again.'));
    }
  };
}

/** Read a JSON object body, with clear errors for empty, oversized or malformed bodies. */
export async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (new TextEncoder().encode(text).length > MAX_BODY_BYTES) {
    throw new ApiError(413, 'payload_too_large', `Request body must be under ${MAX_BODY_BYTES / 1024} KB`);
  }
  if (text.trim() === '') {
    throw new ApiError(400, 'invalid_json', 'Request body is empty. Send a JSON object.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ApiError(400, 'invalid_json', 'Request body is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ApiError(400, 'invalid_json', 'Request body must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}
