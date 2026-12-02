export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'closed_won', 'closed_lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

/**
 * Leads only move forward through the pipeline. Steps may be skipped (a hot referral
 * can go straight from `new` to `qualified`), but a lead can never move backwards,
 * and closed leads are final. If a closed lead gets in touch again, a new submission
 * creates a fresh lead, which keeps reporting on won and lost deals accurate.
 *
 * The same rules are enforced by a trigger in the database migration.
 */
export const ALLOWED_TRANSITIONS: Record<LeadStatus, readonly LeadStatus[]> = {
  new: ['contacted', 'qualified', 'closed_won', 'closed_lost'],
  contacted: ['qualified', 'closed_won', 'closed_lost'],
  qualified: ['closed_won', 'closed_lost'],
  closed_won: [],
  closed_lost: [],
};

export const CLOSED_STATUSES: readonly LeadStatus[] = ['closed_won', 'closed_lost'];

export function isClosed(status: LeadStatus): boolean {
  return CLOSED_STATUSES.includes(status);
}

export function canTransition(from: LeadStatus, to: LeadStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}
