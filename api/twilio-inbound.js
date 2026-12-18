// Vercel Serverless Function — Inbound SMS webhook (Twilio)
// Twilio Console → Phone Numbers → set "A message comes in" to this URL.
// Twilio POSTs application/x-www-form-urlencoded with at least: From, Body, MessageSid.
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { safeEqual } from './_lib/auth.js';

function getSupabase() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  let key = null;
  let keySource = 'none';
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) { key = process.env.SUPABASE_SERVICE_ROLE_KEY.trim(); keySource = 'SUPABASE_SERVICE_ROLE_KEY'; }
  else if (process.env.Supabase_service_role_key) { key = process.env.Supabase_service_role_key.trim(); keySource = 'Supabase_service_role_key (legacy)'; }
  else if (process.env.VITE_SUPABASE_ANON_KEY) { key = process.env.VITE_SUPABASE_ANON_KEY.trim(); keySource = 'VITE_SUPABASE_ANON_KEY (anon — RLS will block!)'; }
  if (!url || !key) return { client: null, keySource };
  return { client: createClient(url, key), keySource };
}

// Strip every non-digit so we can match e.g. "(415) 555-0142" === "+14155550142"
const normalizePhone = (raw) => (raw || '').replace(/\D/g, '');

// Build a TwiML response — Twilio expects 200 with optional XML
const twimlEmpty = '<?xml version="1.0" encoding="UTF-8"?><Response/>';

// The waitlist app texts applicants through the same Twilio account, so their
// replies arrive here too. Texts from numbers that are not residents are passed
// to the waitlist's receive-sms function with Twilio's original signature and
// the URL it signed, which that function verifies.
const WAITLIST_SMS_URL = 'https://nkbhimxfsdgattijjgmp.supabase.co/functions/v1/receive-sms';

// The public URL Twilio called, as this deployment sees it.
function requestUrl(req) {
  const proto = (req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  return `${proto}://${host}${req.url}`;
}

// Twilio signs each webhook: base64(HMAC-SHA1(auth token, URL + every POST
// field as key+value, sorted by key)). Without the auth token nobody can
// produce a valid signature for any URL, so checking against the URL we were
// called on (and the configured portal URL) is safe.
function hasValidTwilioSignature(req) {
  const authToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const signature = req.headers['x-twilio-signature'];
  if (!authToken || !signature) return false;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const fields = Object.keys(body).sort().map(k => {
    const v = body[k];
    return Array.isArray(v) ? [...v].sort().map(item => k + String(item)).join('') : k + String(v);
  }).join('');
  const portalUrl = (process.env.PORTAL_URL || 'https://bclt-resident-portal.vercel.app').trim().replace(/\/$/, '');
  const candidates = new Set([requestUrl(req), `${portalUrl}${req.url}`]);
  for (const url of candidates) {
    const expected = crypto.createHmac('sha1', authToken).update(url + fields, 'utf8').digest('base64');
    if (safeEqual(signature, expected)) return true;
  }
  return false;
}

async function forwardToWaitlist(req) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(req.body || {})) {
    for (const item of Array.isArray(v) ? v : [v]) params.append(k, String(item));
  }
  const res = await fetch(WAITLIST_SMS_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Twilio-Signature': req.headers['x-twilio-signature'] || '',
      'X-Twilio-Original-Url': requestUrl(req),
    },
    body: params.toString(),
  });
  if (!res.ok) console.error('Twilio inbound: waitlist forward failed', res.status);
  return res.ok;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // Reject anything Twilio did not sign, before touching the database.
  if (!hasValidTwilioSignature(req)) {
    console.error('Twilio inbound: invalid or missing signature', { url: requestUrl(req) });
    return res.status(403).json({ error: 'Invalid signature' });
  }

  // Twilio sends form-encoded — Vercel parses it into req.body for us
  const fromRaw = req.body?.From || req.body?.from || '';
  const body = (req.body?.Body || req.body?.body || '').trim();
  const messageSid = req.body?.MessageSid || req.body?.messageSid || '';

  if (!fromRaw || !body) {
    res.setHeader('Content-Type', 'text/xml');
    return res.status(200).send(twimlEmpty);
  }

  const { client: supabase, keySource } = getSupabase();
  if (!supabase) {
    console.error('Twilio inbound: supabase not configured', { keySource });
    res.setHeader('Content-Type', 'text/xml');
    return res.status(200).send(twimlEmpty);
  }

  try {
    const fromDigits = normalizePhone(fromRaw);
    const last10 = fromDigits.slice(-10);

    // Pull all residents and match on normalized phone (last 10 digits handles
    // the +1 prefix difference between Twilio and stored numbers).
    const { data: residents, error: resErr } = await supabase
      .from('residents')
      .select('id, slug, name, phone, unit_id, status');
    if (resErr) throw resErr;

    // A number can sit on an old inactive record as well as a current one;
    // the current record wins.
    const matches = (residents || []).filter(r => last10.length === 10 && normalizePhone(r.phone).slice(-10) === last10);
    const resident = matches.find(r => r.status !== 'inactive') || matches[0];

    if (!resident) {
      // Not a resident — most likely a waitlist applicant answering a text.
      try { await forwardToWaitlist(req); } catch (e) { console.error('Twilio inbound: waitlist forward error', e.message); }
      res.setHeader('Content-Type', 'text/xml');
      return res.status(200).send(twimlEmpty);
    }

    // Find the most recent thread for this resident (within ~60 days)
    const cutoff = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
    const { data: existingThreads } = await supabase
      .from('message_threads')
      .select('id, code, participants, last_date, subject, unread, type')
      .gte('last_date', cutoff)
      .order('last_date', { ascending: false })
      .limit(50);

    let thread = (existingThreads || []).find(t => {
      // Never file a private text under a broadcast or group thread.
      const p = Array.isArray(t.participants) ? t.participants : [];
      if (t.type === 'broadcast' || p.length !== 1) return false;
      return p.includes(resident.slug) || p.includes(resident.id);
    });

    // No recent thread → create a new one
    if (!thread) {
      const code = `THR-${Date.now()}`;
      const { data: created, error: createErr } = await supabase.from('message_threads').insert({
        code,
        participants: [resident.slug],
        subject: `SMS from ${resident.name}`,
        last_message: body.slice(0, 200),
        last_date: new Date().toISOString(),
        unread: 1,
        channel: 'sms',
        type: 'direct',
        priority: 'normal',
      }).select().single();
      if (createErr) throw createErr;
      thread = created;
    }

    // Append the message. The code is derived from Twilio's id, so a redelivered
    // webhook hits the unique constraint instead of storing a duplicate.
    const msgCode = messageSid ? `MSG-${messageSid}` : `MSG-${Date.now()}`;
    const sentAt = new Date().toISOString();
    const { error: insertErr } = await supabase.from('messages').insert({
      code: msgCode,
      thread_id: thread.id,
      sender: resident.slug,
      body,
      sent_at: sentAt,
      status: 'delivered',
    });
    if (insertErr) {
      if (insertErr.code === '23505') {
        res.setHeader('Content-Type', 'text/xml');
        return res.status(200).send(twimlEmpty);
      }
      throw insertErr;
    }

    // Update thread's preview + unread
    await supabase.from('message_threads').update({
      last_message: body.slice(0, 200),
      last_date: sentAt,
      unread: (thread.unread || 0) + 1,
    }).eq('id', thread.id);
    // A reply brings an archived conversation back to the inbox (best effort:
    // harmless where the archived_at column does not exist yet).
    await supabase.from('message_threads').update({ archived_at: null }).eq('id', thread.id).not('archived_at', 'is', null);

    console.log('Twilio inbound: stored message', { from: resident.slug, threadCode: thread.code, messageSid });
    res.setHeader('Content-Type', 'text/xml');
    return res.status(200).send(twimlEmpty);
  } catch (err) {
    console.error('Twilio inbound error:', err);
    // A 5xx shows up as a failed webhook in the Twilio console instead of the
    // text silently disappearing.
    return res.status(500).json({ error: 'Could not store message' });
  }
}
