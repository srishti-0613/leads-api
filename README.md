# Leads API

A small REST API that collects real estate leads from every channel (website forms, Instagram, Facebook ads, phone calls, referrals) into one place, so agents can list them, open them and work them through a pipeline.

- **Live:** https://leads-api-seven.vercel.app (base URL; every `/api/leads` request needs the `x-api-key` header)
- **Stack:** Next.js 16 route handlers (TypeScript) on Vercel, Supabase Postgres, Zod for validation, Vitest for tests.

## Run it locally

```bash
npm install
cp .env.example .env.local          # then fill in the 3 values
node scripts/generate-api-key.mjs   # makes a key to put in API_KEYS
npm run dev                         # http://localhost:3000
```

Database: create a free Supabase project, open **SQL Editor**, and run [`supabase/migrations/20261202000000_create_leads.sql`](supabase/migrations/20261202000000_create_leads.sql).

## Tests

```bash
npm test                                              # automated tests (no database needed)
node scripts/smoke-test.mjs <base-url> <api-key>      # checks a running/live API end to end
node scripts/seed-demo-leads.mjs <base-url> <api-key> # adds 11 realistic example leads
```

**Postman:** import [`postman/leads-api.postman_collection.json`](postman/leads-api.postman_collection.json), then set the `apiKey` collection variable. It has every endpoint, plus the failure cases (401, 400, 404, 409), each with tests, so **Run collection** checks the live API in one click.

79 tests, no database needed: the route handlers are exercised end to end with real `Request` objects against an in-memory repository that copies the database's uniqueness rule. They cover auth (missing, wrong or rotated keys, and failing closed), messy-input normalisation, validation errors, duplicate merging (including two submissions racing), every status-transition rule, concurrent status edits, 404s, and walking the full list with cursors.

## Endpoints

Every request needs `x-api-key: <key>`. Successful responses use `{ "data": ..., "meta": ... }` and errors use `{ "error": { "code", "message", "details" } }`.

### `POST /api/leads`: create a lead

```bash
curl -X POST $BASE/api/leads -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{"name":" Priya  Sharma","phone":"(416) 555-0123","email":"Priya@Example.com",
       "source":"Instagram","budget":"$850k","looking_for":"3-bed detached in Brampton",
       "notes":"Prefers texts after 5pm"}'
```

`201 Created`:

```json
{ "data": { "id": "6f1c…", "name": "Priya Sharma", "phone": "+14165550123", "email": "priya@example.com",
            "source": "instagram", "budget": 850000, "looking_for": "3-bed detached in Brampton",
            "status": "new", "created_at": "…", "updated_at": "…",
            "notes": [{ "id": "…", "kind": "note", "body": "Prefers texts after 5pm", "author": null, "created_at": "…" }] },
  "meta": { "duplicate": false } }
```

The same phone number submitted again, in any format, while the lead is open returns `200` with the **existing** lead and `"meta": { "duplicate": true }` (see Decisions below).

Bad input returns `400`, listing every problem at once:

```json
{ "error": { "code": "validation_error", "message": "The request body is invalid",
  "details": [ { "field": "phone", "message": "Area code 212 is not a Canadian area code" },
               { "field": "source", "message": "Source must be one of: website, instagram, facebook, phone, referral" } ] } }
```

### `GET /api/leads?status=&source=&limit=&cursor=`: list leads

```bash
curl "$BASE/api/leads?status=new&source=facebook&limit=2" -H "x-api-key: $KEY"
```

```json
{ "data": [ { "id": "…", "name": "…", "status": "new", "source": "facebook", "…": "…" }, { "…": "…" } ],
  "meta": { "count": 2, "limit": 2, "has_more": true, "next_cursor": "WyIyMDI2LTEyLTAy…" } }
```

To get the next page, pass `&cursor=<next_cursor>`. When `has_more` is false, `next_cursor` is `null`. Notes aren't included in the list, to keep it light.

### `GET /api/leads/:id`: one lead with its notes timeline

```bash
curl $BASE/api/leads/6f1c… -H "x-api-key: $KEY"
```

Returns `200 { "data": { …lead, "notes": [ … ] } }`, or `404 { "error": { "code": "not_found", … } }`.

### `PATCH /api/leads/:id`: change status and/or add a note

```bash
curl -X PATCH $BASE/api/leads/6f1c… -H "x-api-key: $KEY" -H "content-type: application/json" \
  -d '{"status":"contacted","note":"Left a voicemail","author":"Aman"}'
```

Returns `200` with the updated lead. The status change is also written to the timeline as a `status_change` note. An illegal move returns:

```json
{ "error": { "code": "invalid_status_transition",
  "message": "Cannot change status from qualified to new. Allowed: closed_won, closed_lost.",
  "details": { "from": "qualified", "to": "new", "allowed": ["closed_won", "closed_lost"] } } }
```

## Decisions and assumptions

**Messy data.** All phone formats (`(416) 555-0123`, `+1 416…`, `416.555.0123`, numbers sent as JSON numbers, `ext. 22`) are normalised to E.164 (`+14165550123`). Only real Canadian area codes are accepted, so US and toll-free numbers are rejected. Extensions are dropped. Emails are lower-cased. Names have extra whitespace collapsed. Budgets accept `850000`, `"$850,000"`, `"850k"` or `"1.2M"`, but ranges like `"600-700k"` are rejected rather than guessed. Common source spellings (`fb`, `Facebook Ads`, `IG`) map to the five allowed values. Unknown fields, including `status`, are ignored, because the API sets them.

**Duplicates: one person, one open lead.** Identity is the normalised phone number, since it is required and is the most reliable thing forms send. If an open lead already exists for that phone, a second lead is not created; creating one is exactly how leads get followed up twice. Instead the submission is **merged**: empty fields (email, budget, looking_for) are filled in, nothing an agent has already recorded is overwritten, and a `resubmission` note records the channel and any differing details. The caller gets `200` with `duplicate: true`. It isn't an error (`409`): from a website form's point of view the submission succeeded, and the person shouldn't see a failure. This is guaranteed in the database by a partial unique index (`one open lead per phone`), so two submissions arriving at the same instant can't both create a lead; the loser of that race is merged. If the person's previous lead is **closed**, a new lead is created, because that is a new enquiry.

**Status changes: forward only.** `new → contacted → qualified → closed_won | closed_lost`. Steps can be skipped (a hot referral can go straight to `qualified`, and any open lead can be marked lost). Leads can't move backwards, and closed leads are final; illegal moves get `409`. Setting the current status again is a harmless no-op, so retries are safe. Updates use optimistic concurrency (`UPDATE … WHERE status = <what we read>`), so if two agents change the same lead at once, the second one gets `409 conflict` instead of silently overwriting. A database trigger enforces the same transition rules as a second line of defence.

**Errors.** `400` covers invalid JSON, an empty body, a validation failure or a bad query parameter. `401` means a missing or wrong API key; the key is checked before anything else, so unauthenticated callers learn nothing. `404` covers an unknown lead and a malformed id. `409` covers an illegal transition or a concurrent edit. `413` means the body is over 16 KB. `500` returns a generic message, with details logged on the server and never returned. If `API_KEYS` isn't configured, the API **fails closed** (it rejects everything) rather than opening up.

**Pagination.** Keyset (cursor) pagination, newest first, ordered by `(created_at, id)`, with composite indexes per filter. Unlike `OFFSET`, this stays fast at thousands of leads, and it doesn't skip or repeat leads when new ones arrive while an agent is paging. The default page size is 20 and the maximum is 100. `has_more` is computed by fetching one extra row instead of running an expensive `COUNT(*)`.

**Security.** API keys live in the `API_KEYS` env var (comma-separated, so a key can be rotated without downtime) and are compared in constant time. The API uses Supabase's server-only service-role key. Both tables have Row Level Security enabled with no policies, so the public anon key can't read anything even if it leaks. There are no secrets in the repo; see `.env.example`.

## What I skipped / would do next

- **Per-client keys stored hashed in the database**, with names, scopes and rate limiting, instead of one shared env-var list. That would also record *which* integration sent each lead.
- **Matching by email** as well as phone, with a "possible duplicate" flag for review rather than auto-merging.
- **Transactions:** a status change and its timeline note are two writes. With more time I'd move them into one Postgres function (RPC) so they commit together.
- Agent assignment (`assigned_to`), search by name or phone, `DELETE`/archive, an OpenAPI spec, and integration tests against a local Supabase instance in CI.

## How I used AI

I used Claude Code to scaffold the project, draft the validation and tests, and talk through the design decisions above, which I then checked and adjusted. Things it got wrong that I caught:

- **Next.js 16 changed the rules.** It added `export const dynamic = 'force-dynamic'` to the routes, a pattern from older Next.js. The production build failed because that option isn't compatible with Cache Components, which is on by default in this version. I removed it; these routes read headers, so they are dynamic anyway.
- **The race-condition test caught a fake that wasn't faithful.** The first in-memory repository did "check if the phone exists, `await`, then insert", so two simultaneous submissions both got through and created duplicates. The real database can't do that because of the unique index. I made the check atomic so the tests prove what production actually does.
- **A Supabase query detail.** It sorted embedded notes with `referencedTable: 'lead_notes'`, but the relation was aliased as `notes`, so the sort would have been ignored. I sort the notes in code instead. I also moved "bump `updated_at` when a note is added" out of a second, unchecked API call and into a database trigger.
