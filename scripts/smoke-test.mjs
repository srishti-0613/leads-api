// Calls a running Leads API end to end and prints each request and response.
// Usage: node scripts/smoke-test.mjs <base-url> <api-key>
//   e.g. node scripts/smoke-test.mjs https://leads-api.vercel.app lk_abc123

const [base, key] = process.argv.slice(2);
if (!base || !key) {
  console.error('Usage: node scripts/smoke-test.mjs <base-url> <api-key>');
  process.exit(1);
}

const url = (path) => `${base.replace(/\/+$/, '')}${path}`;
let failures = 0;

async function call(title, method, path, { body, apiKey = key, expect } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (apiKey) headers['x-api-key'] = apiKey;
  const res = await fetch(url(path), { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  const ok = res.status === expect;
  if (!ok) failures++;
  console.log(`\n${ok ? 'PASS' : 'FAIL'}  ${title}`);
  console.log(`      ${method} ${path} -> ${res.status} (expected ${expect})`);
  console.log(
    JSON.stringify(json, null, 2)
      .split('\n')
      .slice(0, 14)
      .map((l) => '      ' + l)
      .join('\n'),
  );
  return json;
}

// A random phone each run so the demo always starts with a brand-new lead.
const phone = `(416) 555-${String(Math.floor(1000 + Math.random() * 9000))}`;

const created = await call('Create a lead (messy input gets cleaned up)', 'POST', '/api/leads', {
  body: { name: '  Priya   Sharma ', phone, email: 'Priya@Example.com', source: 'Instagram', budget: '$850k', looking_for: '3-bed detached in Brampton' },
  expect: 201,
});
const id = created?.data?.id;

await call('Same person again, phone typed differently -> merged, not duplicated', 'POST', '/api/leads', {
  body: { name: 'Priya Sharma', phone: `+1 ${phone.replace(/\D/g, '')}`, source: 'facebook' },
  expect: 200,
});
await call('No API key -> rejected', 'GET', '/api/leads', { apiKey: null, expect: 401 });
await call('Wrong API key -> rejected', 'GET', '/api/leads', { apiKey: 'wrong-key', expect: 401 });
await call('Bad input -> 400 with every problem listed', 'POST', '/api/leads', {
  body: { name: 'A', phone: '212-555-0123', source: 'tiktok', email: 'not-an-email' },
  expect: 400,
});
await call('List leads (filter + pagination)', 'GET', '/api/leads?status=new&limit=2', { expect: 200 });
if (id) {
  await call('Get one lead with its notes', 'GET', `/api/leads/${id}`, { expect: 200 });
  await call('Move status forward and add a note', 'PATCH', `/api/leads/${id}`, {
    body: { status: 'contacted', note: 'Left a voicemail', author: 'Demo agent' },
    expect: 200,
  });
  await call('Try to move status backwards -> 409', 'PATCH', `/api/leads/${id}`, { body: { status: 'new' }, expect: 409 });
}
await call('Lead that does not exist -> 404', 'GET', '/api/leads/00000000-0000-4000-8000-000000000000', { expect: 404 });

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
process.exitCode = failures === 0 ? 0 : 1;
