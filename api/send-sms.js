// Vercel Serverless Function — SMS via Twilio
// Env vars required: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_MESSAGING_SERVICE_SID or TWILIO_PHONE_NUMBER

import { requireUser, serviceSelect, isStaff, last10 } from './_lib/auth.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const caller = await requireUser(req, res);
  if (!caller) return;

  const { to, body } = req.body || {};
  if (typeof to !== 'string' || typeof body !== 'string' || !to || !body) {
    return res.status(400).json({ error: 'Missing to or body' });
  }
  if (body.length > 1600) return res.status(400).json({ error: 'Message is too long' });

  // US/Canada numbers only — no international or premium destinations.
  const digits = to.replace(/\D/g, '');
  const toNumber = digits.length === 10 ? `+1${digits}` : (digits.length === 11 && digits.startsWith('1')) ? `+${digits}` : null;
  if (!toNumber) return res.status(400).json({ error: 'Not a valid US phone number' });

  // Staff may text anyone; a resident may only text the number on their own record
  // (the portal's confirmation texts).
  if (!isStaff(caller)) {
    const [own] = caller.residentId
      ? await serviceSelect(`residents?id=eq.${encodeURIComponent(caller.residentId)}&select=phone&limit=1`)
      : [];
    if (!own?.phone || last10(own.phone) !== last10(toNumber)) {
      return res.status(403).json({ error: 'Not allowed' });
    }
  }

  const accountSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const authToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const messagingServiceSid = (process.env.TWILIO_MESSAGING_SERVICE_SID || '').trim();
  const fromNumber = (process.env.TWILIO_PHONE_NUMBER || '').trim();

  if (!accountSid || !authToken) {
    return res.status(500).json({ error: 'Twilio credentials not configured' });
  }

  try {
    const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
    const params = new URLSearchParams({
      To: toNumber,
      Body: body,
    });
    if (messagingServiceSid) {
      params.set('MessagingServiceSid', messagingServiceSid);
    } else if (fromNumber) {
      params.set('From', fromNumber);
    }

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': 'Basic ' + Buffer.from(`${accountSid}:${authToken}`).toString('base64'),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({ error: data.message || 'Twilio error', code: data.code });
    }

    return res.status(200).json({ success: true, sid: data.sid });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
