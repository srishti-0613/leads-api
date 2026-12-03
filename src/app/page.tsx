import LeadsConsole from '@/components/LeadsConsole';

const REPO = 'https://github.com/srishti-0613/leads-api';

const endpoints = [
  ['POST', '/api/leads', 'Create a lead. The same phone while a lead is open is merged into it (200, duplicate: true).', '201 · 200 · 400 · 401'],
  ['GET', '/api/leads', 'List leads, newest first. Query: status, source, limit (1–100, default 20), cursor.', '200 · 400 · 401'],
  ['GET', '/api/leads/:id', 'One lead with its notes timeline.', '200 · 401 · 404'],
  ['PATCH', '/api/leads/:id', 'Change status and/or add a note. Status only moves forward.', '200 · 400 · 401 · 404 · 409'],
];

const decisions = [
  ['One person, one open lead', 'Leads are matched on the cleaned phone number. A repeat enquiry is merged into the open lead and logged on its timeline, so nobody gets called twice. A unique index in Postgres guarantees it, even for simultaneous submissions.'],
  ['Status only moves forward', 'new → contacted → qualified → won or lost. Steps can be skipped, but leads never move backwards and closed is final (409). A database trigger enforces the same rule.'],
  ['Messy data is cleaned', 'Any Canadian phone format becomes +1XXXXXXXXXX. "$850k" becomes 850000. "IG" and "Facebook Ads" map to the allowed sources. Every problem is reported at once (400).'],
  ['Built for thousands of leads', 'Cursor (keyset) pagination on indexed columns: fast at any size, and no skipped or repeated leads while new ones arrive.'],
  ['Secure by default', 'Every request needs x-api-key, compared in constant time. Database keys stay on the server. Row Level Security blocks the public key.'],
];

export default function Home() {
  return (
    <>
      <header className="hero">
        <div className="wrap">
          <div className="hero-row">
            <h1>Leads <span>API</span></h1>
            <span className="live"><i /> Live on Vercel · data in Supabase</span>
          </div>
          <p>
            One place for every real estate lead in the GTA: website forms, Instagram, Facebook ads, phone calls and referrals.
            Other apps send leads here; agents list them, open them and move them through the pipeline.
          </p>
          <nav className="hero-links">
            <a href={REPO}>GitHub repository</a>
            <a href={`${REPO}#readme`}>README and decisions</a>
            <a href={`${REPO}/blob/main/postman/leads-api.postman_collection.json`}>Postman collection</a>
          </nav>
        </div>
      </header>

      <main className="wrap grid">
        <LeadsConsole />

        <section className="card docs">
          <h2>Endpoints</h2>
          <p className="sub">
            Base URL: this site. Every request needs the header <code>x-api-key</code>. Success: <code>{'{ data, meta }'}</code>. Errors:{' '}
            <code>{'{ error: { code, message, details } }'}</code>.
          </p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Method</th><th>Path</th><th>What it does</th><th>Responses</th></tr></thead>
              <tbody>
                {endpoints.map(([method, path, what, codes]) => (
                  <tr key={method + path}>
                    <td><code><b>{method}</b></code></td>
                    <td><code>{path}</code></td>
                    <td>{what}</td>
                    <td className="small">{codes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3 style={{ marginTop: 16 }}>Example</h3>
          <pre style={{ background: '#0f172a', color: '#e2e8f0', padding: 12, borderRadius: 8 }}>{`curl -X POST https://leads-api-seven.vercel.app/api/leads \\
  -H "x-api-key: <your key>" -H "Content-Type: application/json" \\
  -d '{"name":"Priya Sharma","phone":"(416) 555-0123","source":"Instagram","budget":"$850k"}'`}</pre>
        </section>

        <section>
          <h2 style={{ fontSize: 17, margin: '4px 0 10px' }}>Key decisions</h2>
          <div className="decisions">
            {decisions.map(([title, text]) => (
              <div key={title} className="card">
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer>Leads API · Next.js 16, TypeScript, Supabase, Vercel · Built by Srishti Raj</footer>
    </>
  );
}
