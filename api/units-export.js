// Vercel Serverless Function — the daily units file for the BCLT Financial Dashboard.
// Run by Vercel Cron (see vercel.json). It emails a small CSV to the reports mailbox, where
// the dashboard's own script files it and its nightly check reads it. The two apps share
// nothing else: no keys, no database access either way.
//
// The file has no names, contact details, incomes in dollars or rents in dollars: see
// api/_lib/units-export.js for exactly what is in it.
//
// Env vars required: CRON_SECRET (Vercel sends it with each cron call), RESEND_API_KEY.
// Optional: UNITS_EXPORT_TO (default reports@bolinaslandtrust.org), FROM_EMAIL.
import crypto from 'node:crypto';
import { serviceSelect } from './_lib/auth.js';
import { buildUnitRows, unitsCsv } from './_lib/units-export.js';

const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export default async function handler(req, res) {
  // Only the scheduler may run this. With no secret set, nobody can.
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) return res.status(500).json({ error: 'CRON_SECRET not configured' });
  if (!same(req.headers.authorization || '', `Bearer ${secret}`)) return res.status(401).json({ error: 'Not allowed' });

  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) return res.status(500).json({ error: 'RESEND_API_KEY not configured' });
  const to = (process.env.UNITS_EXPORT_TO || 'reports@bolinaslandtrust.org').trim();
  const from = process.env.FROM_EMAIL || 'BCLT HomeBase <residentportal@bolinaslandtrust.org>';

  try {
    // Each query names its columns: nothing identifying a person is ever fetched except the ids that link the rows.
    const [properties, units, residents, leases, certs, years] = await Promise.all([
      serviceSelect('properties?select=id,name'),
      serviceSelect('units?select=id,property_id,number,bedrooms,unit_type,ami_set_aside'),
      serviceSelect('residents?status=eq.active&select=id,unit_id'),
      serviceSelect('leases?status=eq.active&select=unit_id,rent_amount,start_date'),
      serviceSelect('income_certifications?status=eq.approved&select=resident_id,ami_percentage,effective_date'),
      serviceSelect('ami_rent_limits?county=eq.Marin&select=year&order=year.desc&limit=1'),
    ]);
    const year = years?.[0]?.year;
    const limits = year ? await serviceSelect(`ami_rent_limits?county=eq.Marin&year=eq.${Number(year)}&select=ami_pct,bedrooms,rent_limit`) : [];

    const rows = buildUnitRows({ properties, units, residents, leases, certs, limits });
    // A failed lookup comes back empty: send nothing rather than a file that says there are no units.
    if (rows.length < 2) return res.status(502).json({ error: 'No units found; nothing sent' });
    const date = new Date().toISOString().slice(0, 10);
    const csv = unitsCsv(rows, date);

    const sent = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from, to,
        subject: `HomeBase units ${date}`,
        text: `The daily units file from HomeBase for the Financial Dashboard: ${rows.length - 1} units. No names are in it.`,
        attachments: [{ filename: `HomeBase Units ${date}.csv`, content: Buffer.from(csv, 'utf8').toString('base64') }],
      }),
    });
    if (!sent.ok) {
      console.error('Units export email failed:', sent.status, await sent.text());
      return res.status(502).json({ error: 'Could not send the units file' });
    }
    return res.status(200).json({ ok: true, units: rows.length - 1 });
  } catch (err) {
    console.error('Units export failed:', err.message);
    return res.status(500).json({ error: 'Units export failed' });
  }
}
