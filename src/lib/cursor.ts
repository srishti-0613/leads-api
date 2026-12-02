/**
 * Opaque keyset-pagination cursor.
 *
 * The list is ordered newest first by (created_at DESC, id DESC). The cursor holds the
 * position of the last row on the page, and the next page is every row "after" it.
 * Unlike OFFSET, this stays fast with many thousands of rows and never skips or
 * repeats leads when new ones arrive while an agent is paging.
 */
export interface CursorPosition {
  createdAt: string;
  id: string;
}

export function encodeCursor(pos: CursorPosition): string {
  return Buffer.from(JSON.stringify([pos.createdAt, pos.id]), 'utf8').toString('base64url');
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function decodeCursor(cursor: string): CursorPosition | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [createdAt, id] = parsed;
    if (typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) return null;
    if (typeof id !== 'string' || !UUID_RE.test(id)) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}
