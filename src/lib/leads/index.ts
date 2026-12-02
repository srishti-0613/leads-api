import { LeadService } from './service';
import { SupabaseLeadRepository } from './supabase-repository';
import type { LeadRepository } from './types';

let repository: LeadRepository | null = null;

/** The service used by the route handlers. Built lazily so env vars are read at request time. */
export function getLeadService(): LeadService {
  repository ??= SupabaseLeadRepository.fromEnv();
  return new LeadService(repository);
}

/** Tests swap in the in-memory repository. */
export function setLeadRepository(repo: LeadRepository | null): void {
  repository = repo;
}
