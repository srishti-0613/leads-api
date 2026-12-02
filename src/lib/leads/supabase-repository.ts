import { createClient, type PostgrestError, type SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from '../errors';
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

const LEAD_COLUMNS = 'id, name, phone, email, source, budget, looking_for, status, created_at, updated_at';
const NOTE_COLUMNS = 'id, kind, body, author, created_at';

type LeadRow = Omit<Lead, 'budget'> & { budget: number | string | null };

/** Postgres returns numeric as a string; expose budget as a number. */
function toLead(row: LeadRow): Lead {
  return { ...row, budget: row.budget === null ? null : Number(row.budget) };
}

function fail(error: PostgrestError, action: string): never {
  console.error(`Supabase error while ${action}:`, error.code, error.message);
  throw new ApiError(500, 'internal_error', 'Something went wrong on our side. Please try again.');
}

export class SupabaseLeadRepository implements LeadRepository {
  constructor(private readonly db: SupabaseClient) {}

  static fromEnv(env: NodeJS.ProcessEnv = process.env): SupabaseLeadRepository {
    const url = env.SUPABASE_URL;
    const key = env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set');
      throw new ApiError(500, 'server_misconfigured', 'The API is not configured correctly');
    }
    return new SupabaseLeadRepository(
      createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }),
    );
  }

  async insert(lead: NewLead): Promise<Lead> {
    const { data, error } = await this.db.from('leads').insert(lead).select(LEAD_COLUMNS).single();
    if (error) {
      // 23505 = unique_violation on leads_one_open_lead_per_phone
      if (error.code === '23505') throw new OpenLeadExistsError();
      fail(error, 'inserting a lead');
    }
    return toLead(data as LeadRow);
  }

  async findById(id: string): Promise<LeadWithNotes | null> {
    const { data, error } = await this.db
      .from('leads')
      .select(`${LEAD_COLUMNS}, notes:lead_notes(${NOTE_COLUMNS})`)
      .eq('id', id)
      .maybeSingle();
    if (error) fail(error, 'loading a lead');
    if (!data) return null;
    const { notes, ...lead } = data as LeadRow & { notes: LeadNote[] };
    // Oldest first, so the notes read as a timeline.
    notes.sort((a, b) => a.created_at.localeCompare(b.created_at));
    return { ...toLead(lead), notes };
  }

  async findOpenByPhone(phone: string): Promise<Lead | null> {
    const { data, error } = await this.db
      .from('leads')
      .select(LEAD_COLUMNS)
      .eq('phone', phone)
      .not('status', 'in', '(closed_won,closed_lost)')
      .maybeSingle();
    if (error) fail(error, 'looking up a lead by phone');
    return data ? toLead(data as LeadRow) : null;
  }

  async list({ status, source, limit, after }: ListParams): Promise<Lead[]> {
    let query = this.db
      .from('leads')
      .select(LEAD_COLUMNS)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit);

    if (status) query = query.eq('status', status);
    if (source) query = query.eq('source', source);
    if (after) {
      // Keyset condition: (created_at, id) < (cursor.created_at, cursor.id)
      const ts = `"${after.createdAt}"`;
      query = query.or(`created_at.lt.${ts},and(created_at.eq.${ts},id.lt.${after.id})`);
    }

    const { data, error } = await query;
    if (error) fail(error, 'listing leads');
    return (data as LeadRow[]).map(toLead);
  }

  async update(id: string, fields: Partial<Pick<Lead, 'email' | 'budget' | 'looking_for'>>): Promise<Lead> {
    const { data, error } = await this.db.from('leads').update(fields).eq('id', id).select(LEAD_COLUMNS).single();
    if (error) fail(error, 'updating a lead');
    return toLead(data as LeadRow);
  }

  async updateStatus(id: string, from: Lead['status'], to: Lead['status']): Promise<Lead | null> {
    const { data, error } = await this.db
      .from('leads')
      .update({ status: to })
      .eq('id', id)
      .eq('status', from)
      .select(LEAD_COLUMNS)
      .maybeSingle();
    if (error) {
      // Another open lead for this phone exists (possible when re-opening is ever allowed).
      if (error.code === '23505') throw new OpenLeadExistsError();
      fail(error, 'updating lead status');
    }
    return data ? toLead(data as LeadRow) : null;
  }

  async addNote(leadId: string, note: NewNote): Promise<LeadNote> {
    const { data, error } = await this.db
      .from('lead_notes')
      .insert({ lead_id: leadId, ...note })
      .select(NOTE_COLUMNS)
      .single();
    if (error) fail(error, 'adding a note');
    // leads.updated_at is bumped by the lead_notes_touch_lead trigger.
    return data as LeadNote;
  }
}
