// Vercel Serverless Function — Inbound email webhook
// Called by Google Apps Script when replies arrive in Gmail
import { createClient } from '@supabase/supabase-js';
import { safeEqual } from './_lib/auth.js';

function getSupabase() {
  // Trim defensively — Vercel UI sometimes captures stray newlines on paste,
  // which would silently produce a malformed URL (and an empty query result).
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  let key = null;
  let keySource = 'none';
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) { key = process.env.SUPABASE_SERVICE_ROLE_KEY.trim(); keySource = 'SUPABASE_SERVICE_ROLE_KEY'; }
  else if (process.env.Supabase_service_role_key) { key = process.env.Supabase_service_role_key.trim(); keySource = 'Supabase_service_role_key (legacy name)'; }
  else if (process.env.VITE_SUPABASE_ANON_KEY) { key = process.env.VITE_SUPABASE_ANON_KEY.trim(); keySource = 'VITE_SUPABASE_ANON_KEY (anon — RLS will block!)'; }
  if (!url || !key) return { client: null, keySource };
  return { client: createClient(url, key), keySource };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Fail closed: without a configured secret nobody can post messages in.
  const secret = (process.env.INBOUND_WEBHOOK_SECRET || '').trim();
  if (!secret) {
    console.error('Inbound webhook: INBOUND_WEBHOOK_SECRET is not set — rejecting');
    return res.status(500).json({ error: 'Webhook not configured' });
  }
  if (!safeEqual(req.headers['x-webhook-secret'], secret)) {
    return res.status(401).json({ error: 'Invalid webhook secret' });
  }

  const { from, subject, body, threadCode, date } = req.body || {};
  if (typeof from !== 'string' || typeof body !== 'string' || !from || !body) {
    return res.status(400).json({ error: 'Missing from or body' });
  }

  const { client: supabase, keySource } = getSupabase();
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase not configured' });
  }

  try {
    // Find the thread by code (e.g. THR-1234567890)
    let threadId = threadCode;
    if (!threadId) {
      // Match THR- followed by digits OR base36 chars (timestamp.toString(36))
      const match = subject?.match(/\[?(THR-[A-Za-z0-9]+)\]?/);
      threadId = match ? match[1] : null;
    }

    if (!threadId) {
      return res.status(400).json({ error: 'Could not determine thread from subject' });
    }

    // Look up the thread UUID (include unread so we increment instead of clobber)
    const { data: thread, error: threadErr } = await supabase
      .from('message_threads')
      .select('id, code, participants, unread')
      .eq('code', threadId)
      .maybeSingle();

    if (threadErr) {
      console.error('Inbound webhook: thread lookup failed', threadErr.message, { keySource });
      return res.status(500).json({ error: 'Thread lookup failed' });
    }
    if (!thread) {
      return res.status(404).json({ error: `Thread ${threadId} not found` });
    }

    // Determine sender slug from email
    const { data: residents } = await supabase
      .from('residents')
      .select('slug, email')
      .ilike('email', from.trim().replace(/[%_\\]/g, '\\$&'));

    // A sender we can't match to a resident is recorded by address, never as a
    // bare name, so a reply can't pose as "admin" or as another resident.
    const fromAddr = from.trim().toLowerCase();
    const senderSlug = residents?.[0]?.slug || (fromAddr.includes('@') ? fromAddr : `email:${fromAddr}`);

    // Insert the reply message
    const msgCode = `MSG-${Date.now()}`;
    const sentAt = date || new Date().toISOString();

    const { error: insertErr } = await supabase.from('messages').insert({
      code: msgCode,
      thread_id: thread.id,
      sender: senderSlug,
      body: body.trim(),
      sent_at: sentAt,
      status: 'delivered',
    });

    if (insertErr) {
      console.error('Message insert failed:', insertErr);
      return res.status(500).json({ error: 'Failed to insert message' });
    }

    // Update thread's last message
    await supabase.from('message_threads').update({
      last_message: body.trim().slice(0, 200),
      last_date: sentAt,
      unread: (thread.unread || 0) + 1,
    }).eq('code', threadId);
    // A reply brings an archived conversation back to the inbox (best effort:
    // harmless where the archived_at column does not exist yet).
    await supabase.from('message_threads').update({ archived_at: null }).eq('code', threadId).not('archived_at', 'is', null);

    return res.status(200).json({ success: true, messageCode: msgCode, threadCode: threadId });
  } catch (err) {
    console.error('Inbound webhook error:', err);
    return res.status(500).json({ error: 'Inbound processing failed' });
  }
}
