# Handoff — HomeBase portal, Sept 2 2026

Delete this file when the Open items are closed.

## Ground rules

There is one Supabase project and no staging. `.env.local` holds the only
connection string, so running the app locally reads and writes **production
data**. Every migration below is already applied to production.

Do not print resident names, rent amounts, lease dates, or email addresses into
a Claude Code transcript. Write diagnostics that return verdicts and counts —
`supabase/diagnose-missing-ledger-resident.sql` is the pattern.

`residents`, `leases`, `rent_payments`, `user_profiles` and `message_threads`
are RLS-blocked for the anon key. `rent_ledger`, `properties`, `units` and
`tenant_deposits` are readable. Anything needing the blocked tables has to run
in the Supabase SQL editor.

## Shipped Aug 31 – Sept 2

**Rent ledger month generation.** The view generated its series from
`GREATEST(lease_start, current_month)`, so it always started at the current
month: one row per resident, no history. It also dropped residents outright — a
lease starting in a future month made `generate_series` run with start > stop,
returning zero rows, and the `CROSS JOIN LATERAL` removed them from the view.
That was the cause of both "one resident missing" and "payment saves but does
not display". The series now runs from lease start to
`GREATEST(current_month, lease_start)`, with `start_date` COALESCEd because NULL
would produce zero rows and drop the resident again.

**Prepayments.** Both admin payment forms have an `Applies To` month picker
beside `Date Received`. `month` is the billing period the money covers,
`payment_date` is when it arrived.

**Deposits.** `recordDeposit` writes the Security Deposit pay type to
`tenant_deposits`, not `rent_payments`, where it had been counted as rent.

**`rent_payments.pay_type`.** Only `pay_type = 'rent'` counts toward
`tenant_paid`; HAP is caught by pay type or method. Late fee, utility and other
count toward neither. All 18 pre-existing rows backfilled as rent.

**Arrears.** Totalled per resident across the window and floored once, so credit
from residents paying extra to catch up actually reduces what they owe.
Previously each month was floored independently and the excess discarded.
Starting balances are added once rather than per month. All six reporting sites
share `arrearsByResident`.

**Rent grace period.** Rent is due on the 1st with 7 days to pay
(`RENT_GRACE_DAYS`). Arrears stop at the last month past its grace window. On
Sept 1 this was showing ten of eleven residents delinquent and $14,458
outstanding against a real $3,135 and two residents.

**Rent History** per resident — every month since lease start, with paid,
short/over, and a status. Months before the first recorded payment read
"No records", not "Missed".

**Payments Received** on Financial Overview merges `rent_payments` and
`tenant_deposits` into one transaction list. The date-range control, which was
rendered but never applied, now filters it.

**Monthly Trend** shows a rolling 12 months instead of every month back to lease
start.

**Login diagnosis.** A resident looped between the sign-in page and their inbox
for days. Their magic link always worked; they had no `user_profiles` row, so
the app found no profile and re-rendered the sign-in screen with no message.
`/api/invite` creates the `auth.users` entry as a side effect of `generate_link`
while `inviteUser` creates the profile separately, so a failed profile insert
leaves an account that authenticates and cannot enter. Fixed by an invite that
happened to name their address. `inviteUser` now verifies the profile exists and
throws without sending mail if it does not; the login page explains the state;
the Residents list has a **Portal** column showing "Can sign in" / "No access".

## Security review — Dec 18 2026

A full review found the app open in several places. What changed:

- Every function in `api/` except the two webhooks now requires a signed-in
  user (`api/_lib/auth.js`); browser calls send the session token. Stripe
  Connect and invites are admin-only. Checkout takes the resident and the card
  fee from the server, not the browser. The Stripe diagnostics, `transfer` and
  `setup-webhook` actions were removed.
- `/api/twilio-inbound` checks Twilio's signature. `/api/inbound` refuses
  everything unless `INBOUND_WEBHOOK_SECRET` is set in Vercel.
- The Stripe webhook records bank (ACH) payments when they settle, ignores
  repeat deliveries, and returns an error so Stripe retries if recording fails.
  The Stripe webhook endpoint must also be subscribed to
  `checkout.session.async_payment_succeeded` and `…async_payment_failed`.
- Residents see a message thread only if it lists them. Sending to several
  residents no longer shows the thread to everyone.
- The resident Recertification page shows only that resident's certifications.
- `supabase/security-hardening-2026-12.sql` holds the database side: sign-in
  function, messages, staff-only writes, storage buckets. All of it was
  applied to production on Dec 18, and signed-out requests were confirmed
  rejected afterwards.
- `supabase/resident-self-certification.sql` is optional. Without it only
  admins can fill in a certification; the resident wizard is rejected by the
  database.

Still open from the review: resident balance differs from `arrearsByResident`;
`deleteResident` destroys payment
history first.

### Contact details and "Auto" sends — Dec 18 2026

`supabase/resident-contact-self-update.sql` is applied. Residents cannot UPDATE
`residents` (admin-only rule, kept that way); their phone, email, SMS consent
and preferred contact method save through `update_resident_contact`, which
touches only those four fields on the caller's own record. The preferred
method used to live in localStorage only; it is now `residents.preferred_channel`.

Compose → "Auto" resolves per resident from that column (`resolveAutoChannels`
in `ResidentPortal.jsx`): a text needs a phone number and `sms_consent`,
otherwise the resident is emailed and the confirmation says why. Jeff confirmed
Auto sends both email and text for a resident set to Email+SMS. Every other
resident is still on "email" until they or staff change it. Compose hides
inactive residents, and inbound texts prefer the active record when a phone
number is on two records (20 Wharf Rd Unit 1 has an inactive and an active
record for the same person, each with its own login).

### Admin phone layout — Dec 18 2026

Jeff: on a phone, admins care about maintenance requests and communications,
not financials. Below the mobile breakpoint the admin dashboard route renders
`AdminMobileHome` (requests to review, in progress, recent conversations)
instead of `AdminDashboard`; bottom tabs are Home / Requests / Messages /
Residents / More; `AdminMaintenance` lists `MaintRequestCard`s instead of the
table. Desktop and the maintenance role are unchanged. Checked in the design
preview only.

### Archiving conversations — Dec 18 2026

`supabase/message-thread-archive.sql` adds `message_threads.archived_at`
(applied Dec 18; Jeff confirmed archiving works). Staff
archive from the Communications inbox, singly or everything quiet for N days;
archived threads live under the Archived switch, return to the inbox on any new
message (portal, email or text), and stay visible to the resident. Permanent
delete is admin-only, from Archived. `App` now has a working `showSuccess`, so
failed saves there show a notice instead of throwing. Return-on-reply and the bulk clean-up have not been
confirmed on production.

### Dates — Dec 18 2026

`src/lib/dates.js` is the one place for "today": `todayPT()` / `monthPT()` give
the Pacific date. Do not write `new Date().toISOString().slice(0, 10)` — that is
the UTC date and is tomorrow from late afternoon in California. `asDate()`
parses a bare YYYY-MM-DD as a calendar date so it does not display a day early.
Income limits (`fetchAMIReference`, `fetchRentLimits`) use the newest year on
file that is not in the future, not a year in the code: **each year's HUD limits
still have to be loaded into `ami_reference` / `ami_rent_limits` by hand**, and
until they are, certifications are checked against the previous year's.
`resident-self-certification.sql` was applied Dec 18 (Jeff).

### Public QR maintenance form — Dec 18 2026

The form at `?maintenance=<unit number>&p=<property slug>` is used by people who
are not signed in, so it cannot talk to the database from the browser. It goes
through `api/public-maintenance.js`, the **one deliberately unauthenticated
endpoint** (11 of 12 functions on the Hobby plan now). It uses the service key,
so keep it narrow: GET returns only unit number + property name; POST creates
one request with status `new`, source `qr_code`, `resident_id` null (a
stranger's report is never filed under a resident's account), contact details
in a note. Limits: honeypot field, 5 per unit per hour, 40 overall per hour.
Staff notification helpers moved to `api/_lib/notifications.js`. QR links now
carry the building because unit numbers repeat; old printed codes with only a
number still work and ask which building when it is ambiguous. Tested offline
with stubbed services (scratch tests, not in the repo); not yet run against
production.

### Emergency contacts — Dec 18 2026

They were held only in React state, never stored. `supabase/emergency-contacts.sql`
adds the `emergency_contacts` table (**check it has been run**: until then saving
shows "not set up yet"). Rules: a resident reads and edits only their own;
admins all; maintenance staff read-only; signed-out nothing. Loaded with the
rest of the app data and shown on the admin resident page. Not yet exercised
against production.

### Inspections rework — Dec 23 2026

Jeff asked for the section to be rebuilt around **move-in** and **annual**
inspections, keeping the two RV forms and removing the other kinds.

- One flow for every kind: schedule (or "Start it now") → carry out on a phone
  → report. Forms and rules are in `src/lib/inspectionForms.js` (pure, testable).
- One row per inspection in `unit_inspections` now holds the form used, the
  answers, photo paths and the sign-off. **Needs `supabase/inspections-rework.sql`
  — check it has been run**; until then starting an inspection says so.
- That SQL also tightens access: a resident reads only inspections recorded
  against their own resident record (it was "same unit", so a new household
  could read the last one's), and inspection photos are staff-only plus the
  resident's own (they were readable by any signed-in user). The whole row is
  resident-readable, so never add staff-only notes to it.
- Move-in: rooms follow the unit's bedroom/bathroom counts; Good/Fair/Poor;
  resident signs by typing their name. Annual: OK / Repair / Resident / N/A;
  "Repair" findings become maintenance requests on completion (no staff
  page per request). The "Due" list tracks annual (12 months), RV annual and
  RV quarterly, and recent move-ins with no move-in record.
- Skipping (Dec 23): admins can Skip a Due item. It is saved as a row with
  result `Skipped` and **no resident_id** (so residents never see it), and it
  counts as the last inspection, so the item returns after the next cycle.
  Deleting the Skipped record from History puts it back on the Due list.
- Removed: move-out, pre-HQS, housekeeping, safety, pest and seasonal kinds,
  the custom template editor, and the separate Checklists tab. Their old
  records stay readable in History; `inspection_templates` and
  `inspection_checklists` tables are untouched (older RV checklists are read
  from the latter). The Regulatory log is kept as the "Agency" tab, unchanged.
- Checked in the design preview and with offline tests of the form rules. Not
  yet run against production: saving, photo upload, resident notices, and the
  resident's view from a real login.

### Sign-in by emailed code — Dec 23 2026

The sign-in page now asks for the code from the sign-in email
(`signInWithEmailCode` in `src/lib/auth.js`, `verifyOtp` type `email`). The
link in the same email still works. **The code only appears in the email once
the Supabase templates include `{{ .Token }}`**: Authentication → Emails →
both "Magic Link" (returning users) and "Confirm signup" (first sign-in).
Until then the page shows a code box but the email has only the link. No new
endpoint and no change to who can get in: it is the same one-time token the
link carries, checked by Supabase, and access is still gated by
`user_profiles`. Once codes are confirmed working, the manifest could move to
`"display": "standalone"` (see the next section).

### Home-screen icon — Dec 23 2026

Same treatment as the BCLT Expenses app: icons and `site.webmanifest` in
`public/`, linked from `index.html`. Icons are drawn by `scripts/make-icons.py`
(needs Pillow). The manifest uses `"display": "browser"` **on purpose**: sign-in
is by emailed link, which opens in the phone's browser. A "standalone"
home-screen app on iPhone keeps its own separate sign-in, so the link would
sign in Safari and leave the home-screen app signed out. Do not switch to
standalone unless sign-in gains a typed code.

### Import page — Dec 28 2026 (not deployed yet)

Residents → Import (`#/import`, admin only) adds units, residents, leases and
household members from one spreadsheet. Page: `src/ImportResidents.jsx`; rules:
`src/lib/importResidents.js` (pure, testable); file reader: `src/lib/xlsxRead.js`
(in the browser, no dependency). Blank file: `public/homebase-import-blank.xlsx`.

- **Needs `supabase/import-residents.sql` run first.** Until then a file can be
  checked but not imported.
- It only adds. Existing records are never changed, a re-run skips what is
  there, and a run that stops part-way is resumed by choosing the file again.
  It sends no email or text and creates no portal logins.
- `residents.rent_tracked_from` (YYYY-MM): `fetchRentLedger` drops earlier
  months, so real lease starts do not show years of unpaid rent. The
  `rent_ledger` view itself is unchanged; anything reading the view directly
  must apply the same cutoff.
- `fetchRentLedger` now reads in pages; it was capped at 1,000 rows.
- Tested offline against a stand-in database with invented data. Not yet run
  against production.

Decided against (Jeff, Dec 18): staff replying to a resident by text from a
maintenance alert. Staff reply in HomeBase; do not build or re-offer it.

Not built: refusing a second resident with the same name in the same unit.

## Open

1. **Ten of twelve active residents have no portal profile.** Residents →
   filter Portal to "No access" → invite each. They will all hit the login wall
   otherwise.

2. **The invite is two steps that can disagree.** `inviteUser` creates the
   profile from the browser under RLS; `/api/invite` creates the auth user with
   the service key. No shared transaction. Today's check makes divergence
   visible, not impossible. The fix is to move it all into `/api/invite` and
   reduce the client to a single fetch — a few hours with testing, and it
   removes the RPC / fallback / placeholder-UUID layering six earlier patches
   built up. Do not attempt mid-incident.

3. **Welcome email does not sign anyone in.** `cc33bcf` replaced the magic link
   with a plain portal URL, deliberately — a generated link is single-use and
   expires in about an hour, so most recipients would meet a dead button. Jeff's
   call on Sept 2 was to leave this alone. If revisited, the only version worth
   doing carries the address to a pre-filled sign-in box, at the cost of an
   email address in a URL.

4. **Views do not refresh until reload.** Payments and deposits were fixed;
   the messages view still loads threads on mount only. Three separate "it did
   not save" reports this session were all correctly written data that simply
   was not re-fetched. Worth handling generally.

## Parked

Household members who signed the lease are invisible outside the Household tab.
`residents` is one row per unit and everything hangs off `resident_id`; `leases`
has no signer field. Jeff decided to leave the model as-is.

## Notes

`fetchResidentsExtended` falls back to `r.leases?.[0]` regardless of status
while `rent_ledger` requires `status = 'active'`. Worth reconciling.

`20 Wharf Rd` (`20-wharf-rd-jcwt`) declares `total_units = 7` and has zero rows
in `units`.

`getAdjustedLedger` folds `startingBalance` into every month's balance, so never
aggregate `l.balance` across months — use raw due/paid and add the starting
balance once. `arrearsByResident` does this; anything new should too.
