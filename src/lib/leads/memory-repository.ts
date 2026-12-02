import { randomUUID } from 'node:crypto';
import { isClosed } from '../status';
import {
  OpenLeadExistsError,
  type Lead,
  type LeadNote,
  type LeadRepository,
  type LeadWithNotes,
  type ListParams,
  type NewLead,
  type NewNote,
} from './types';

/**
 * In-memory repository used by the automated tests. It mirrors the database
 * constraints that matter to the business logic (one open lead per phone,
 * newest-first ordering) so the service and routes can be tested without Supabase.
 */
export class MemoryLeadRepository implements LeadRepository {
  private leads = new Map<string, Lead>();
  private notes = new Map<string, LeadNote[]>();
  private clock = Date.parse('2026-12-01T12:00:00.000Z');

  /** Monotonic fake clock so ordering is deterministic in tests. */
  private now(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  async insert(lead: NewLead): Promise<Lead> {
    // Check-and-insert with no await in between, so it is atomic like the DB unique index.
    const clash = [...this.leads.values()].some((l) => l.phone === lead.phone && !isClosed(l.status));
    if (clash) throw new OpenLeadExistsError();
    const ts = this.now();
    const row: Lead = { id: randomUUID(), ...lead, status: 'new', created_at: ts, updated_at: ts };
    this.leads.set(row.id, row);
    this.notes.set(row.id, []);
    return { ...row };
  }

  async findById(id: string): Promise<LeadWithNotes | null> {
    const lead = this.leads.get(id);
    if (!lead) return null;
    return { ...lead, notes: [...(this.notes.get(id) ?? [])] };
  }

  async findOpenByPhone(phone: string): Promise<Lead | null> {
    for (const lead of this.leads.values()) {
      if (lead.phone === phone && !isClosed(lead.status)) return { ...lead };
    }
    return null;
  }

  async list({ status, source, limit, after }: ListParams): Promise<Lead[]> {
    return [...this.leads.values()]
      .filter((l) => (!status || l.status === status) && (!source || l.source === source))
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
      .filter(
        (l) =>
          !after ||
          l.created_at < after.createdAt ||
          (l.created_at === after.createdAt && l.id < after.id),
      )
      .slice(0, limit)
      .map((l) => ({ ...l }));
  }

  async update(id: string, fields: Partial<Pick<Lead, 'email' | 'budget' | 'looking_for'>>): Promise<Lead> {
    const lead = this.leads.get(id);
    if (!lead) throw new Error('not found');
    Object.assign(lead, fields, { updated_at: this.now() });
    return { ...lead };
  }

  async updateStatus(id: string, from: Lead['status'], to: Lead['status']): Promise<Lead | null> {
    const lead = this.leads.get(id);
    if (!lead || lead.status !== from) return null;
    lead.status = to;
    lead.updated_at = this.now();
    return { ...lead };
  }

  async addNote(leadId: string, note: NewNote): Promise<LeadNote> {
    const row: LeadNote = { id: randomUUID(), ...note, created_at: this.now() };
    this.notes.get(leadId)?.push(row);
    const lead = this.leads.get(leadId);
    if (lead) lead.updated_at = row.created_at;
    return { ...row };
  }

  /** Test helper: force a lead into a state, e.g. simulate a concurrent change. */
  _setStatus(id: string, status: Lead['status']): void {
    const lead = this.leads.get(id);
    if (lead) lead.status = status;
  }
}
