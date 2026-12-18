// Vercel Serverless Function — public maintenance request (unit QR code)
//
// The one endpoint in this app that is deliberately open to people who are not
// signed in: a QR code on a unit lets anyone report a problem there. Because
// it is open, it is kept narrow:
//   • GET  only says which unit a code points at (unit number + property name).
//   • POST only creates one maintenance request, in the intake queue, marked
//     as a QR submission and never attached to a resident's account.
//   • Every field is validated and length-limited, a hidden field traps simple
//     bots, and submissions are capped per unit and overall per hour so the
//     form cannot be used to flood staff with texts and email.
// It reads and writes with the service key, so it must never return table
// rows or accept table or column names from the caller.

import { supabaseEnv } from './_lib/auth.js';
import { notifyStaffOfNewRequest } from './_lib/notifications.js';

const CATEGORIES = ['General', 'Plumbing', 'Electrical', 'HVAC', 'Appliance', 'Structural', 'Pest Control', 'Exterior', 'Safety', 'Other'];
const PRIORITIES = { routine: 'routine', urgent: 'urgent', critical: 'critical', emergency: 'critical' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/i;
const PER_UNIT_PER_HOUR = 5;
const OVERALL_PER_HOUR = 40;

const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max) : '');

function db() {
  const { supabaseUrl, serviceKey } = supabaseEnv();
  if (!supabaseUrl || !serviceKey) return null;
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
  return {
    supabaseUrl, serviceKey,
    async select(path) {
      const r = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers });
      if (!r.ok) throw new Error(`lookup failed (${r.status})`);
      return r.json();
    },
    async count(path) {
      const r = await fetch(`${supabaseUrl}/rest/v1/${path}`, { method: 'HEAD', headers: { ...headers, Prefer: 'count=exact' } });
      if (!r.ok) throw new Error(`count failed (${r.status})`);
      const total = (r.headers.get('content-range') || '').split('/')[1];
      return Number(total) || 0;
    },
    async insert(table, row) {
      const r = await fetch(`${supabaseUrl}/rest/v1/${table}`, { method: 'POST', headers: { ...headers, Prefer: 'return=representation' }, body: JSON.stringify(row) });
      const body = await r.json().catch(() => null);
      return { ok: r.ok, status: r.status, body };
    },
  };
}

// Find the unit a QR code points at. `unit` is a unit id or a unit number;
// `property` (a property slug) pins down a number that exists in more than one
// building. Returns { unit } or { choices } or {}.
async function resolveUnit(api, unit, property) {
  const fields = 'select=id,number,property_id,properties(name,slug)';
  let rows;
  if (UUID.test(unit)) {
    rows = await api.select(`units?id=eq.${unit}&${fields}`);
  } else {
    rows = await api.select(`units?number=eq.${encodeURIComponent(unit)}&${fields}`);
    if (property) rows = rows.filter(u => u.properties?.slug === property);
  }
  const shape = (u) => ({ id: u.id, number: u.number, propertyName: u.properties?.name || '', propertySlug: u.properties?.slug || '', propertyId: u.property_id });
  if (rows.length === 1) return { unit: shape(rows[0]) };
  if (rows.length > 1) return { choices: rows.map(shape) };
  return {};
}

const publicUnit = (u) => ({ id: u.id, number: u.number, propertyName: u.propertyName });

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const api = db();
  if (!api) return res.status(500).json({ error: 'Server not configured' });

  try {
    // ── Which unit is this? ──
    if (req.method === 'GET') {
      const unit = clean(req.query?.unit, 80);
      const property = clean(req.query?.property, 81);
      if (!unit || (property && !SLUG.test(property))) return res.status(400).json({ error: 'Unknown unit' });
      const found = await resolveUnit(api, unit, property);
      if (found.unit) return res.status(200).json({ unit: publicUnit(found.unit) });
      if (found.choices) return res.status(200).json({ choices: found.choices.map(publicUnit) });
      return res.status(404).json({ error: 'Unknown unit' });
    }

    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const body = (req.body && typeof req.body === 'object') ? req.body : {};

    // Hidden field: people never see it, simple bots fill it in. Pretend it worked.
    if (clean(body.website, 200)) return res.status(200).json({ success: true });

    const unitId = clean(body.unitId, 40);
    if (!UUID.test(unitId)) return res.status(400).json({ error: 'Unknown unit' });
    const description = clean(body.description, 2000);
    if (description.length < 5) return res.status(400).json({ error: 'Please describe the issue' });
    const category = CATEGORIES.includes(body.category) ? body.category : 'General';
    const priority = PRIORITIES[body.priority] || 'routine';
    const name = clean(body.name, 100);
    const phone = clean(body.phone, 30).replace(/[^0-9+().\-\s]/g, '');
    const email = clean(body.email, 200);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'That email address does not look right' });

    const found = await resolveUnit(api, unitId);
    if (!found.unit) return res.status(404).json({ error: 'Unknown unit' });
    const unit = found.unit;

    // Flood limits, counted from what is already stored.
    const since = encodeURIComponent(new Date(Date.now() - 3600000).toISOString());
    const [forUnit, overall] = await Promise.all([
      api.count(`maintenance_requests?source=eq.qr_code&unit_id=eq.${unit.id}&created_at=gte.${since}&select=id`),
      api.count(`maintenance_requests?source=eq.qr_code&created_at=gte.${since}&select=id`),
    ]);
    if (forUnit >= PER_UNIT_PER_HOUR || overall >= OVERALL_PER_HOUR) {
      return res.status(429).json({ error: 'Too many requests have been sent from this form recently. Please try again later, or call the office if it is urgent.' });
    }

    // Pacific date and year for the request code and the note.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const year = today.slice(0, 4);
    const contact = [phone && `Phone: ${phone}`, email && `Email: ${email}`].filter(Boolean).join(' · ');
    const notes = contact ? [{ by: 'QR form', date: today, text: `Contact given — ${contact}` }] : [];

    let seq = (await api.count(`maintenance_requests?code=like.MR-${year}-*&select=id`)) + 1;
    let created = null;
    for (let attempt = 0; attempt < 6 && !created; attempt++) {
      const code = `MR-${year}-${String(seq).padStart(4, '0')}`;
      const r = await api.insert('maintenance_requests', {
        code,
        resident_id: null, // a stranger's submission is never filed under a resident's account
        property_id: unit.propertyId,
        unit_id: unit.id,
        category, priority, description,
        status: 'new',
        source: 'qr_code',
        requester_name: name || null,
        submitted_date: today,
        notes,
        photos: [],
      });
      if (r.ok) { created = { code }; break; }
      if (r.body?.code === '23505') { seq += 1; continue; } // code taken: try the next number
      console.error('Public maintenance insert failed:', r.status, r.body?.code || '');
      return res.status(500).json({ error: 'We could not save your request. Please try again, or call the office.' });
    }
    if (!created) return res.status(500).json({ error: 'We could not save your request. Please try again, or call the office.' });

    // Tell staff. The request is already saved, so a notification failure is
    // logged, not shown to the person who submitted.
    try {
      await notifyStaffOfNewRequest({
        requestId: created.code, unit: unit.number, category, priority, description,
        propertyName: unit.propertyName, propertySlug: unit.propertySlug,
        residentName: name, source: 'qr_code', contact,
      }, {
        apiKey: process.env.RESEND_API_KEY,
        fromEmail: process.env.FROM_EMAIL || 'BCLT HomeBase <residentportal@bolinaslandtrust.org>',
        supabaseUrl: api.supabaseUrl, serviceKey: api.serviceKey,
      });
    } catch (err) {
      console.warn('Public maintenance: staff notification failed:', err.message);
    }

    return res.status(200).json({ success: true, requestId: created.code });
  } catch (err) {
    console.error('Public maintenance error:', err.message);
    return res.status(500).json({ error: 'Something went wrong. Please try again, or call the office.' });
  }
}
