// Fills a Leads API with realistic example leads, sent the way real channels send them
// (messy phone formats, "$750k" budgets, "IG"/"Facebook Ads" sources), then moves some
// through the pipeline. Everything goes through the public API, so it also exercises it.
// Usage: node scripts/seed-demo-leads.mjs <base-url> <api-key>
// Phone numbers use the 555-01XX range, which is reserved for fiction.

const [base, key] = process.argv.slice(2);
if (!base || !key) {
  console.error('Usage: node scripts/seed-demo-leads.mjs <base-url> <api-key>');
  process.exit(1);
}

const api = async (method, path, body) => {
  const res = await fetch(`${base.replace(/\/+$/, '')}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-api-key': key },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(json)}`);
  return json;
};

// [lead as a channel would send it, status changes to apply afterwards (agent, note)]
const leads = [
  [{ name: 'Aman Gill', phone: '905-555-0142', email: 'aman.gill@example.com', source: 'Website', budget: '1.1M', looking_for: '4-bed detached in Brampton, near Mount Pleasant GO', notes: 'Pre-approved with their bank' },
    [['contacted', 'Called, booked a call for Saturday'], ['qualified', 'Mortgage pre-approval confirmed, ready to view homes']]],
  [{ name: 'Sofia Rossi', phone: '+1 (647) 555-0178', source: 'IG', budget: '$750,000', looking_for: '2-bed condo in Mississauga, Square One area' },
    [['contacted', 'Replied to her Instagram DM, sent 3 listings']]],
  [{ name: 'Daniel Okafor', phone: '416.555.0119', email: 'DOkafor@Example.com', source: 'Facebook Ads', budget: '900k', looking_for: 'Semi-detached in Vaughan, close to good schools' }, []],
  [{ name: 'Mei Lin Chen', phone: '289-555-0163', email: 'meilin.chen@example.com', source: 'referral', budget: 1350000, looking_for: 'Detached home in Oakville with a big backyard', notes: 'Referred by a past client' },
    [['qualified', 'Hot referral, viewed 2 homes already'], ['closed_won', 'Offer accepted on Lakeshore Rd property']]],
  [{ name: 'Harpreet Kaur', phone: '6475550131', source: 'phone call', budget: '650k', looking_for: 'Townhouse in Milton' },
    [['contacted', 'Spoke on the phone, prefers evenings after 6pm']]],
  [{ name: '  James   Wilson ', phone: '(905) 555-0187', source: 'web form', looking_for: 'Bungalow in Caledon for retirement' },
    [['contacted', 'Left a voicemail'], ['closed_lost', 'Decided to wait until spring']]],
  [{ name: 'Fatima Haddad', phone: '437 555 0154', email: 'fatima.h@example.com', source: 'insta', budget: '$1.2m', looking_for: 'Investment property in Toronto, ideally with a basement unit' }, []],
  [{ name: 'Arjun Mehta', phone: '416-555-0126 ext. 3', source: 'fb', budget: '800000', looking_for: 'First home: condo or townhouse in Brampton' },
    [['contacted', 'Sent first-time buyer guide'], ['qualified', 'Budget and timeline confirmed (move by March)']]],
  [{ name: 'Olivia Tremblay', phone: '905.555.0195', email: 'olivia.tremblay@example.com', source: 'Referral', budget: '1.6M', looking_for: 'Luxury detached in Oakville' }, []],
  [{ name: 'Ravi Sharma', phone: '+16475550148', source: 'phone', looking_for: 'Wants to sell his condo and buy a semi in Mississauga' },
    [['contacted', 'Booked a home evaluation for his condo']]],
  [{ name: 'Emily Nguyen', phone: '2895550172', email: 'emily.nguyen@example.com', source: 'website', budget: '700k', looking_for: 'Condo near Vaughan Metropolitan Centre' }, []],
];

for (const [lead, steps] of leads) {
  const { data, meta } = await api('POST', '/api/leads', lead);
  console.log(`${meta.duplicate ? 'merged ' : 'created'}  ${data.name.padEnd(16)} ${data.phone}  ${data.source}`);
  for (const [status, note] of steps) {
    if (data.status === status) continue;
    await api('PATCH', `/api/leads/${data.id}`, { status, note, author: 'Demo agent' });
  }
}

// The same person enquiring again from another channel: merged, not duplicated.
const again = await api('POST', '/api/leads', {
  name: 'Sofia Rossi', phone: '647 555 0178', email: 'sofia.rossi@example.com', source: 'facebook',
  looking_for: 'Also open to Port Credit',
});
console.log(`${again.meta.duplicate ? 'merged ' : 'created'}  ${again.data.name.padEnd(16)} ${again.data.phone}  (second enquiry, from Facebook)`);
console.log('\nDone.');
