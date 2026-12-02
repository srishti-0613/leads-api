/**
 * Every error the API returns has the same shape:
 *
 *   { "error": { "code": "validation_error", "message": "...", "details": [...] } }
 *
 * `code` is stable and machine-readable; `message` is for humans.
 */

export type ErrorCode =
  | 'unauthorized'
  | 'invalid_json'
  | 'payload_too_large'
  | 'validation_error'
  | 'not_found'
  | 'invalid_status_transition'
  | 'conflict'
  | 'server_misconfigured'
  | 'internal_error';

export interface FieldIssue {
  field: string;
  message: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: ErrorCode,
    message: string,
    public readonly details?: FieldIssue[] | Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const unauthorized = () =>
  new ApiError(401, 'unauthorized', 'Missing or invalid API key. Send it in the x-api-key header.');

export const notFound = (what = 'Lead') => new ApiError(404, 'not_found', `${what} not found`);

export const validationError = (details: FieldIssue[], message = 'The request body is invalid') =>
  new ApiError(400, 'validation_error', message, details);
