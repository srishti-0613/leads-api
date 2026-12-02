import { decodeCursor, encodeCursor, isUuid } from '../cursor';
import { ApiError, notFound, validationError } from '../errors';
import { ALLOWED_TRANSITIONS, canTransition } from '../status';
import type { CreateLeadInput, ListLeadsQuery, UpdateLeadInput } from '../validation';
import {
  OpenLeadExistsError,
  type Lead,
  type LeadRepository,
  type LeadWithNotes,
  type NewLead,
} from './types';

export interface CreateResult {
  lead: LeadWithNotes;
  /** false when the submission matched an existing open lead and was merged into it. */
  created: boolean;
}

export interface ListResult {
  leads: Lead[];
  nextCursor: string | null;
}

const formatCad = (n: number) =>
  new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 }).format(n);

export class LeadService {
  constructor(private readonly repo: LeadRepository) {}

  /**
   * Duplicate handling: one person = one open lead, matched on normalised phone.
   *
   * If the phone already has an open lead, we do NOT create a second one (that is how
   * leads get followed up twice). Instead the new submission is merged into the
   * existing lead: empty fields are filled in, and a "resubmission" note records when,
   * where from and with what details the person got in touch again, so the agent sees
   * the lead is warm. The caller gets 200 with the existing lead instead of 201.
   *
   * If the person's previous lead is closed, a fresh lead is created.
   */
  async create(input: CreateLeadInput): Promise<CreateResult> {
    const newLead: NewLead = {
      name: input.name,
      phone: input.phone,
      email: input.email ?? null,
      source: input.source,
      budget: input.budget ?? null,
      looking_for: input.looking_for ?? null,
    };

    let existing = await this.repo.findOpenByPhone(newLead.phone);

    if (!existing) {
      try {
        const lead = await this.repo.insert(newLead);
        if (input.notes) {
          await this.repo.addNote(lead.id, { kind: 'note', body: input.notes, author: null });
        }
        return { lead: await this.mustGet(lead.id), created: true };
      } catch (err) {
        // Two submissions raced and the other one won: fall through and merge.
        if (!(err instanceof OpenLeadExistsError)) throw err;
        existing = await this.repo.findOpenByPhone(newLead.phone);
        if (!existing) throw err;
      }
    }

    await this.mergeResubmission(existing, newLead, input.notes);
    return { lead: await this.mustGet(existing.id), created: false };
  }

  private async mergeResubmission(existing: Lead, incoming: NewLead, message?: string): Promise<void> {
    // Fill gaps only; never overwrite what an agent may have already confirmed.
    const fill: Partial<Pick<Lead, 'email' | 'budget' | 'looking_for'>> = {};
    if (!existing.email && incoming.email) fill.email = incoming.email;
    if (existing.budget === null && incoming.budget !== null) fill.budget = incoming.budget;
    if (!existing.looking_for && incoming.looking_for) fill.looking_for = incoming.looking_for;
    if (Object.keys(fill).length > 0) await this.repo.update(existing.id, fill);

    const details: string[] = [];
    if (incoming.name.toLowerCase() !== existing.name.toLowerCase()) details.push(`name given: ${incoming.name}`);
    if (incoming.email && incoming.email !== existing.email) details.push(`email: ${incoming.email}`);
    if (incoming.budget !== null && incoming.budget !== existing.budget) details.push(`budget: ${formatCad(incoming.budget)}`);
    if (incoming.looking_for && incoming.looking_for !== existing.looking_for) {
      details.push(`looking for: ${incoming.looking_for}`);
    }
    if (message) details.push(`message: ${message}`);

    const body = `Submitted again via ${incoming.source}.${details.length ? ' ' + details.join('; ') + '.' : ''}`;
    await this.repo.addNote(existing.id, { kind: 'resubmission', body: body.slice(0, 2000), author: null });
  }

  async get(id: string): Promise<LeadWithNotes> {
    if (!isUuid(id)) throw notFound();
    const lead = await this.repo.findById(id);
    if (!lead) throw notFound();
    return lead;
  }

  async list(query: ListLeadsQuery): Promise<ListResult> {
    let after: { createdAt: string; id: string } | undefined;
    if (query.cursor) {
      const decoded = decodeCursor(query.cursor);
      if (!decoded) {
        throw validationError([{ field: 'cursor', message: 'cursor is invalid or expired' }], 'Invalid query parameters');
      }
      after = decoded;
    }

    // Fetch one extra row to know whether another page exists, without a COUNT(*).
    const rows = await this.repo.list({ status: query.status, source: query.source, limit: query.limit + 1, after });
    const hasMore = rows.length > query.limit;
    const leads = hasMore ? rows.slice(0, query.limit) : rows;
    const last = leads[leads.length - 1];

    return {
      leads,
      nextCursor: hasMore && last ? encodeCursor({ createdAt: last.created_at, id: last.id }) : null,
    };
  }

  async update(id: string, input: UpdateLeadInput): Promise<LeadWithNotes> {
    const lead = await this.get(id);

    if (input.status && input.status !== lead.status) {
      if (!canTransition(lead.status, input.status)) {
        const allowed = ALLOWED_TRANSITIONS[lead.status];
        throw new ApiError(
          409,
          'invalid_status_transition',
          allowed.length
            ? `Cannot change status from ${lead.status} to ${input.status}. Allowed: ${allowed.join(', ')}.`
            : `Lead is ${lead.status}; closed leads cannot change status.`,
          { from: lead.status, to: input.status, allowed },
        );
      }

      const updated = await this.repo.updateStatus(id, lead.status, input.status);
      if (!updated) {
        throw new ApiError(409, 'conflict', 'The lead was changed by someone else. Reload it and try again.');
      }
      await this.repo.addNote(id, {
        kind: 'status_change',
        body: `Status changed from ${lead.status} to ${input.status}.`,
        author: input.author ?? null,
      });
    }
    // Setting the status it already has is a no-op (safe to retry), not an error.

    if (input.note) {
      await this.repo.addNote(id, { kind: 'note', body: input.note, author: input.author ?? null });
    }

    return this.mustGet(id);
  }

  private async mustGet(id: string): Promise<LeadWithNotes> {
    const lead = await this.repo.findById(id);
    if (!lead) throw notFound();
    return lead;
  }
}
