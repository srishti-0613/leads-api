import type { LeadStatus } from '../status';
import type { LeadSource } from '../validation';

export type NoteKind = 'note' | 'status_change' | 'resubmission';

export interface LeadNote {
  id: string;
  kind: NoteKind;
  body: string;
  author: string | null;
  created_at: string;
}

export interface Lead {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  source: LeadSource;
  budget: number | null;
  looking_for: string | null;
  status: LeadStatus;
  created_at: string;
  updated_at: string;
}

export interface LeadWithNotes extends Lead {
  notes: LeadNote[];
}

export interface NewLead {
  name: string;
  phone: string;
  email: string | null;
  source: LeadSource;
  budget: number | null;
  looking_for: string | null;
}

export interface NewNote {
  kind: NoteKind;
  body: string;
  author: string | null;
}

export interface ListParams {
  status?: LeadStatus;
  source?: LeadSource;
  limit: number;
  after?: { createdAt: string; id: string };
}

/** Raised by a repository when the "one open lead per phone" rule is hit. */
export class OpenLeadExistsError extends Error {
  constructor() {
    super('An open lead with this phone number already exists');
    this.name = 'OpenLeadExistsError';
  }
}

/** Storage boundary. The service holds the business rules; repositories only store data. */
export interface LeadRepository {
  insert(lead: NewLead): Promise<Lead>;
  findById(id: string): Promise<LeadWithNotes | null>;
  findOpenByPhone(phone: string): Promise<Lead | null>;
  list(params: ListParams): Promise<Lead[]>;
  /** Fill in fields; returns the updated lead. */
  update(id: string, fields: Partial<Pick<Lead, 'email' | 'budget' | 'looking_for'>>): Promise<Lead>;
  /**
   * Change status only if the lead is still in `from` (optimistic concurrency).
   * Returns null if another request changed it first.
   */
  updateStatus(id: string, from: Lead['status'], to: Lead['status']): Promise<Lead | null>;
  addNote(leadId: string, note: NewNote): Promise<LeadNote>;
}
