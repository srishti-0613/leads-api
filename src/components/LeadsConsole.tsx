'use client';

// A small lead dashboard that runs entirely on top of the public API, the same way a
// website form or a CRM would use it. Every call it makes is shown in the "API activity"
// panel with its status code and JSON, so the page doubles as a live API console.
// The API key is typed in by the user and kept only in memory; it is never stored in the page.

import { useState, type FormEvent } from 'react';
import { ALLOWED_TRANSITIONS, LEAD_STATUSES, type LeadStatus } from '@/lib/status';

const SOURCES = ['website', 'instagram', 'facebook', 'phone', 'referral'] as const;
const STATUS_LABEL: Record<LeadStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  closed_won: 'Won',
  closed_lost: 'Lost',
};
const PAGE_SIZE = 8;

interface Note { id: string; kind: 'note' | 'status_change' | 'resubmission'; body: string; author: string | null; created_at: string }
interface Lead {
  id: string; name: string; phone: string; email: string | null; source: string; budget: number | null;
  looking_for: string | null; status: LeadStatus; created_at: string; updated_at: string; notes?: Note[];
}
interface ApiErrorBody { error: { code: string; message: string; details?: unknown } }
interface LogEntry { id: number; label: string; method: string; path: string; status: number; ms: number; request?: unknown; response: unknown }
type Notice = { tone: 'ok' | 'bad' | 'info'; text: string; list?: string[] } | null;

const emptyForm = { name: '', phone: '', email: '', source: '', budget: '', looking_for: '', notes: '' };

const money = (n: number | null) =>
  n == null ? '—' : new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 }).format(n);
const when = (iso: string) =>
  new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Toronto', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const prettyPhone = (e164: string) => e164.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3');

function errorList(body: unknown): string[] {
  const details = (body as ApiErrorBody | null)?.error?.details;
  if (Array.isArray(details)) return details.map((d: { field?: string; message?: string }) => (d.field ? `${d.field}: ${d.message}` : String(d.message)));
  return [];
}
const errorMessage = (body: unknown, status: number) => (body as ApiErrorBody | null)?.error?.message ?? `Request failed (${status})`;

let nextLogId = 1;

/** Calls the API and times it. Kept outside the component: it is plain I/O, not rendering. */
async function sendRequest(method: string, path: string, key: string | null, payload?: unknown) {
  const headers: Record<string, string> = {};
  if (key) headers['x-api-key'] = key;
  if (payload !== undefined) headers['content-type'] = 'application/json';
  const started = performance.now();
  let status = 0;
  let body: unknown = null;
  try {
    const res = await fetch(path, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload), cache: 'no-store' });
    status = res.status;
    body = await res.json().catch(() => null);
  } catch {
    body = { error: { code: 'network_error', message: 'Could not reach the API. Check your connection.' } };
  }
  return { status, body, ms: Math.round(performance.now() - started) };
}

export default function LeadsConsole() {
  const [keyInput, setKeyInput] = useState('');
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [leads, setLeads] = useState<Lead[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<LeadStatus | ''>('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [stats, setStats] = useState<Record<string, string>>({});

  const [selected, setSelected] = useState<Lead | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [lastPhoneDigits, setLastPhoneDigits] = useState<string | null>(null);
  const [createNotice, setCreateNotice] = useState<Notice>(null);
  const [update, setUpdate] = useState({ status: '', note: '', author: '' });
  const [updateNotice, setUpdateNotice] = useState<Notice>(null);

  const [log, setLog] = useState<LogEntry[]>([]);

  async function call(
    label: string,
    method: string,
    path: string,
    opts: { body?: unknown; key?: string | null; silent?: boolean } = {},
  ): Promise<{ status: number; body: unknown }> {
    const key = opts.key === undefined ? apiKey : opts.key;
    const result = await sendRequest(method, path, key, opts.body);
    if (!opts.silent) {
      const entry: LogEntry = { id: nextLogId++, label, method, path, request: opts.body, status: result.status, ms: result.ms, response: result.body };
      setLog((prev) => [entry, ...prev].slice(0, 40));
    }
    return result;
  }

  function listPath(next: string | null, status = statusFilter, source = sourceFilter) {
    const q = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (status) q.set('status', status);
    if (source) q.set('source', source);
    if (next) q.set('cursor', next);
    return `/api/leads?${q}`;
  }

  async function loadLeads(opts: { append?: boolean; status?: LeadStatus | ''; source?: string; key?: string } = {}) {
    const status = opts.status ?? statusFilter;
    const source = opts.source ?? sourceFilter;
    const { status: code, body } = await call(opts.append ? 'Next page' : 'List leads', 'GET', listPath(opts.append ? cursor : null, status, source), { key: opts.key });
    if (code !== 200) return code;
    const { data, meta } = body as { data: Lead[]; meta: { next_cursor: string | null } };
    setLeads((prev) => (opts.append ? [...prev, ...data] : data));
    setCursor(meta.next_cursor);
    return code;
  }

  async function loadStats(key: string) {
    const entries = await Promise.all(
      LEAD_STATUSES.map(async (s) => {
        const { status, body } = await call('Stats', 'GET', `/api/leads?status=${s}&limit=100`, { key, silent: true });
        if (status !== 200) return [s, '–'] as const;
        const { data, meta } = body as { data: Lead[]; meta: { has_more: boolean } };
        return [s, meta.has_more ? '100+' : String(data.length)] as const;
      }),
    );
    setStats(Object.fromEntries(entries));
  }

  async function connect(e: FormEvent) {
    e.preventDefault();
    const key = keyInput.trim();
    if (!key) return;
    setBusy(true);
    setConnectError(null);
    const code = await loadLeads({ key, status: '', source: '' });
    setBusy(false);
    if (code === 200) {
      setApiKey(key);
      void loadStats(key);
    } else if (code === 401) {
      setConnectError('That API key was rejected (401 Unauthorized). Check it and try again.');
    } else {
      setConnectError(`The API returned ${code}. Please try again.`);
    }
  }

  async function refresh() {
    await loadLeads();
    if (apiKey) void loadStats(apiKey);
  }

  async function openLead(id: string) {
    setUpdateNotice(null);
    const { status, body } = await call('Get one lead', 'GET', `/api/leads/${id}`);
    if (status === 200) {
      const lead = (body as { data: Lead }).data;
      setSelected(lead);
      setUpdate({ status: '', note: '', author: update.author });
    }
  }

  function changeFilter(status: LeadStatus | '', source: string) {
    setStatusFilter(status);
    setSourceFilter(source);
    void loadLeads({ status, source });
  }

  function fillMessyExample() {
    const last4 = String(Math.floor(1000 + Math.random() * 9000));
    setLastPhoneDigits(`647555${last4}`);
    setForm({
      name: '  Neha   Patel ',
      phone: `(647) 555-${last4}`,
      email: 'Neha.Patel@Example.com',
      source: 'Instagram',
      budget: '$850k',
      looking_for: '3-bed detached in Brampton',
      notes: 'Prefers texts after 5pm',
    });
    setCreateNotice(null);
  }

  function fillSamePerson() {
    if (!lastPhoneDigits) return;
    const d = lastPhoneDigits;
    setForm({ ...emptyForm, name: 'Neha Patel', phone: `+1 ${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`, source: 'Facebook Ads', looking_for: 'Also open to Mississauga' });
    setCreateNotice(null);
  }

  async function createLead(e: FormEvent) {
    e.preventDefault();
    const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim() !== ''));
    const { status, body: res } = await call('Create lead', 'POST', '/api/leads', { body });
    if (status === 201 || status === 200) {
      const { data, meta } = res as { data: Lead; meta: { duplicate: boolean } };
      setCreateNotice(
        meta.duplicate
          ? { tone: 'info', text: `${status}: ${data.name} already has an open lead, so this enquiry was merged into it and recorded on the timeline. No duplicate was created.` }
          : { tone: 'ok', text: `201 Created: ${data.name}, stored as ${data.phone}, source "${data.source}", budget ${money(data.budget)}.` },
      );
      setForm(emptyForm);
      await refresh();
      void openLead(data.id);
    } else {
      setCreateNotice({ tone: 'bad', text: `${status}: ${errorMessage(res, status)}`, list: errorList(res) });
    }
  }

  async function updateLead(e: FormEvent) {
    e.preventDefault();
    if (!selected) return;
    const body: Record<string, string> = {};
    if (update.status) body.status = update.status;
    if (update.note.trim()) body.note = update.note.trim();
    if (update.author.trim()) body.author = update.author.trim();
    const { status, body: res } = await call('Update lead', 'PATCH', `/api/leads/${selected.id}`, { body });
    if (status === 200) {
      setUpdateNotice({ tone: 'ok', text: '200 OK: lead updated and the change added to its timeline.' });
      setSelected((res as { data: Lead }).data);
      setUpdate({ status: '', note: '', author: update.author });
      void refresh();
    } else {
      setUpdateNotice({ tone: 'bad', text: `${status}: ${errorMessage(res, status)}`, list: errorList(res) });
    }
  }

  const tryFailure = {
    noKey: () => call('No API key', 'GET', '/api/leads', { key: null }),
    wrongKey: () => call('Wrong API key', 'GET', '/api/leads', { key: 'not-a-real-key' }),
    badInput: () =>
      call('Bad input', 'POST', '/api/leads', { body: { name: 'A', phone: '212-555-0123', email: 'not-an-email', source: 'tiktok', budget: 'about 600-700k' } }),
    notFound: () => call('Lead not found', 'GET', '/api/leads/00000000-0000-4000-8000-000000000000'),
  };

  // ---------------------------------------------------------------------------

  if (!apiKey) {
    return (
      <section className="card" style={{ maxWidth: 560, margin: '0 auto' }}>
        <h2>Open the live lead dashboard</h2>
        <p className="sub">
          This dashboard uses the API exactly as a website form or CRM would. Enter an API key to see it working. The key is only kept in this
          browser tab and is sent in the <code>x-api-key</code> header.
        </p>
        <form onSubmit={connect} className="row">
          <input
            className="input"
            style={{ flex: 1 }}
            type="password"
            placeholder="Paste API key (lk_…)"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            autoComplete="off"
            aria-label="API key"
          />
          <button className="btn primary" disabled={busy || !keyInput.trim()}>
            {busy ? 'Connecting…' : 'Connect'}
          </button>
        </form>
        {connectError && <p className="alert bad" style={{ marginTop: 10 }}>{connectError}</p>}
      </section>
    );
  }

  const allowedNext = selected ? ALLOWED_TRANSITIONS[selected.status] : [];

  return (
    <div className="grid">
      {/* Pipeline counts */}
      <section className="stats" aria-label="Pipeline">
        {LEAD_STATUSES.map((s) => (
          <button key={s} className="stat" style={{ textAlign: 'left', cursor: 'pointer' }} onClick={() => changeFilter(s, sourceFilter)}>
            <b>{stats[s] ?? '…'}</b>
            <span>{STATUS_LABEL[s]}</span>
          </button>
        ))}
      </section>

      <div className="grid cols">
        {/* Leads list */}
        <section className="card">
          <div className="row between">
            <div>
              <h2>Leads</h2>
              <p className="sub">Newest first · from <code>GET /api/leads</code> with filters and cursor pagination</p>
            </div>
            <button className="btn sm" onClick={() => void refresh()}>Refresh</button>
          </div>
          <div className="stack" style={{ marginBottom: 12 }}>
            <div className="chips" aria-label="Filter by status">
              <button className={`chip ${statusFilter === '' ? 'on' : ''}`} onClick={() => changeFilter('', sourceFilter)}>All statuses</button>
              {LEAD_STATUSES.map((s) => (
                <button key={s} className={`chip ${statusFilter === s ? 'on' : ''}`} onClick={() => changeFilter(s, sourceFilter)}>{STATUS_LABEL[s]}</button>
              ))}
            </div>
            <div className="chips" aria-label="Filter by source">
              <button className={`chip ${sourceFilter === '' ? 'on' : ''}`} onClick={() => changeFilter(statusFilter, '')}>All sources</button>
              {SOURCES.map((s) => (
                <button key={s} className={`chip ${sourceFilter === s ? 'on' : ''}`} onClick={() => changeFilter(statusFilter, s)} style={{ textTransform: 'capitalize' }}>{s}</button>
              ))}
            </div>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Lead</th><th>Source</th><th>Budget</th><th>Status</th><th>Received</th></tr>
              </thead>
              <tbody>
                {leads.length === 0 && (
                  <tr><td colSpan={5} className="empty">No leads match these filters.</td></tr>
                )}
                {leads.map((l) => (
                  <tr key={l.id} className={`lead ${selected?.id === l.id ? 'sel' : ''}`} onClick={() => void openLead(l.id)}>
                    <td>
                      <div className="name">{l.name}</div>
                      <div className="small">{prettyPhone(l.phone)}{l.looking_for ? ` · ${l.looking_for}` : ''}</div>
                    </td>
                    <td className="src">{l.source}</td>
                    <td>{money(l.budget)}</td>
                    <td><span className={`badge s-${l.status}`}>{STATUS_LABEL[l.status]}</span></td>
                    <td className="small">{when(l.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {cursor && (
            <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
              <button className="btn sm" onClick={() => void loadLeads({ append: true })}>Load more (next page)</button>
            </div>
          )}
        </section>

        {/* Lead detail */}
        <section className="card">
          {!selected ? (
            <>
              <h2>Lead details</h2>
              <p className="sub">Click a lead to see its details and timeline (<code>GET /api/leads/:id</code>).</p>
            </>
          ) : (
            <div className="stack">
              <div className="row between">
                <h2>{selected.name}</h2>
                <span className={`badge s-${selected.status}`}>{STATUS_LABEL[selected.status]}</span>
              </div>
              <dl className="kv">
                <dt>Phone</dt><dd>{prettyPhone(selected.phone)} <span className="small">({selected.phone})</span></dd>
                <dt>Email</dt><dd>{selected.email ?? '—'}</dd>
                <dt>Source</dt><dd style={{ textTransform: 'capitalize' }}>{selected.source}</dd>
                <dt>Budget</dt><dd>{money(selected.budget)}</dd>
                <dt>Looking for</dt><dd>{selected.looking_for ?? '—'}</dd>
                <dt>Received</dt><dd>{when(selected.created_at)}</dd>
              </dl>
              <div>
                <h3>Timeline</h3>
                {selected.notes && selected.notes.length > 0 ? (
                  <ul className="timeline">
                    {selected.notes.map((n) => (
                      <li key={n.id} className={`k-${n.kind}`}>
                        <div>{n.body}</div>
                        <div className="small">
                          {n.kind === 'status_change' ? 'Status change' : n.kind === 'resubmission' ? 'Enquired again' : 'Note'}
                          {n.author ? ` · ${n.author}` : ''} · {when(n.created_at)}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="small">No notes yet.</p>
                )}
              </div>
              <form onSubmit={updateLead} className="stack" style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}>
                <h3>Update lead <span className="small">(PATCH /api/leads/:id)</span></h3>
                <label className="field">
                  Move status to
                  <select className="select" value={update.status} onChange={(e) => setUpdate({ ...update, status: e.target.value })}>
                    <option value="">(keep {STATUS_LABEL[selected.status]})</option>
                    {LEAD_STATUSES.filter((s) => s !== selected.status).map((s) => (
                      <option key={s} value={s}>
                        {STATUS_LABEL[s]}{allowedNext.includes(s) ? '' : ' (not allowed)'}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Add a note
                  <textarea className="textarea" value={update.note} onChange={(e) => setUpdate({ ...update, note: e.target.value })} placeholder="e.g. Left a voicemail" />
                </label>
                <label className="field">
                  Your name
                  <input className="input" value={update.author} onChange={(e) => setUpdate({ ...update, author: e.target.value })} placeholder="Agent name" />
                </label>
                <button className="btn primary" disabled={!update.status && !update.note.trim()}>Save update</button>
                {updateNotice && <Alert notice={updateNotice} />}
              </form>
            </div>
          )}
        </section>
      </div>

      <div className="grid cols">
        {/* Create */}
        <section className="card">
          <div className="row between">
            <div>
              <h2>Send a new lead</h2>
              <p className="sub">What a website form or ad tool does (<code>POST /api/leads</code>). Messy input is fine; the API cleans it.</p>
            </div>
          </div>
          <div className="row" style={{ marginBottom: 10 }}>
            <button type="button" className="btn sm" onClick={fillMessyExample}>Fill a messy example</button>
            <button type="button" className="btn sm" onClick={fillSamePerson} disabled={!lastPhoneDigits}>Same person again (new format)</button>
          </div>
          <form onSubmit={createLead} className="form-grid">
            <label className="field">Name *<input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className="field">Phone *<input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="e.g. (416) 555-0123" /></label>
            <label className="field">Email<input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label className="field">Source *<input className="input" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} placeholder="e.g. website, IG, Facebook Ads" /></label>
            <label className="field">Budget<input className="input" value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} placeholder="e.g. $850k" /></label>
            <label className="field">Looking for<input className="input" value={form.looking_for} onChange={(e) => setForm({ ...form, looking_for: e.target.value })} /></label>
            <label className="field full">Note<input className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
            <div className="full row">
              <button className="btn gold">Send lead</button>
            </div>
            {createNotice && <div className="full"><Alert notice={createNotice} /></div>}
          </form>

          <div style={{ borderTop: '1px solid var(--line)', marginTop: 16, paddingTop: 12 }}>
            <h3>Try a failure on purpose</h3>
            <p className="sub">Each result appears in API activity with its status code.</p>
            <div className="row">
              <button className="btn sm danger" onClick={() => void tryFailure.noKey()}>No API key → 401</button>
              <button className="btn sm danger" onClick={() => void tryFailure.wrongKey()}>Wrong key → 401</button>
              <button className="btn sm danger" onClick={() => void tryFailure.badInput()}>Bad input → 400</button>
              <button className="btn sm danger" onClick={() => void tryFailure.notFound()}>Unknown lead → 404</button>
            </div>
          </div>
        </section>

        {/* API log */}
        <section className="card">
          <div className="row between">
            <div>
              <h2>API activity</h2>
              <p className="sub">Every request this page made, newest first. Click one to see the JSON.</p>
            </div>
            {log.length > 0 && <button className="btn sm" onClick={() => setLog([])}>Clear</button>}
          </div>
          <div className="log">
            {log.length === 0 && <p className="small">No requests yet.</p>}
            {log.map((entry, i) => (
              <details key={entry.id} className="log-item" open={i === 0}>
                <summary>
                  <span className="method">{entry.method}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{entry.path}</span>
                  <span className={`code c${String(entry.status)[0]}`}>{entry.status || 'ERR'}</span>
                  <span className="ms">{entry.ms}ms</span>
                </summary>
                <div className="body">
                  <h4>{entry.label}</h4>
                  {entry.request !== undefined && (
                    <>
                      <h4>Request body</h4>
                      <pre>{JSON.stringify(entry.request, null, 2)}</pre>
                    </>
                  )}
                  <h4>Response</h4>
                  <pre>{JSON.stringify(entry.response, null, 2)}</pre>
                </div>
              </details>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function Alert({ notice }: { notice: NonNullable<Notice> }) {
  return (
    <div className={`alert ${notice.tone}`} role="status">
      {notice.text}
      {notice.list && notice.list.length > 0 && (
        <ul>{notice.list.map((item) => <li key={item}>{item}</li>)}</ul>
      )}
    </div>
  );
}
