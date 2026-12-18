// Vercel Serverless Function — Email Notifications via Resend
// Env vars required: RESEND_API_KEY

import { requireUser, serviceSelect, isStaff } from './_lib/auth.js';
import { esc, getStaffRecipients, sendEmails, sendSmsMessages, wrapHtml, notifyStaffOfNewRequest } from './_lib/notifications.js';

const PORTAL_MAILBOX = 'residentportal@bolinaslandtrust.org';
// Types a resident may trigger: both only notify staff.
const RESIDENT_TYPES = ['maintenance_new', 'message_new'];

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const caller = await requireUser(req, res);
  if (!caller) return;

  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(500).json({ error: 'RESEND_API_KEY not configured' });
  }

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.Supabase_service_role_key || '').trim();

  const { type, data } = req.body || {};
  if (!type || !data || typeof data !== 'object') {
    return res.status(400).json({ error: 'Missing type or data' });
  }

  // Staff may send any notification. A resident may notify staff, and may send
  // a 'custom' email only to the portal mailbox or to their own address.
  if (!isStaff(caller)) {
    if (type === 'custom') {
      const allowed = new Set([PORTAL_MAILBOX, caller.email]);
      if (caller.residentId) {
        const [own] = await serviceSelect(`residents?id=eq.${encodeURIComponent(caller.residentId)}&select=email&limit=1`);
        if (own?.email) allowed.add(own.email.toLowerCase());
      }
      const to = typeof data.to === 'string' ? data.to.trim().toLowerCase() : '';
      if (!to || !allowed.has(to)) return res.status(403).json({ error: 'Not allowed' });
    } else if (!RESIDENT_TYPES.includes(type)) {
      return res.status(403).json({ error: 'Not allowed' });
    }
  }

  const fromEmail = process.env.FROM_EMAIL || 'BCLT HomeBase <residentportal@bolinaslandtrust.org>';

  // ── maintenance_new: look up staff contacts and send email + SMS to each ──
  if (type === 'maintenance_new') {
    return handleMaintenanceNew(req, res, data, apiKey, fromEmail, supabaseUrl, serviceKey);
  }

  // ── message_new: resident sent a message, notify staff ──
  if (type === 'message_new') {
    return handleMessageNew(req, res, data, apiKey, fromEmail, supabaseUrl, serviceKey);
  }

  let email;
  try {
    switch (type) {
      case 'maintenance_update':
        email = buildMaintenanceEmail(data);
        break;
      case 'payment_receipt':
        email = buildPaymentReceiptEmail(data);
        break;
      case 'rent_reminder':
        email = buildRentReminderEmail(data);
        break;
      case 'inspection_notice':
        email = buildInspectionNoticeEmail(data);
        break;
      case 'custom':
        email = { to: data.to, subject: String(data.subject || 'BCLT HomeBase Message').slice(0, 300), body: String(data.body || '') };
        break;
      default:
        return res.status(400).json({ error: `Unknown notification type: ${type}` });
    }

    if (!email.to || (Array.isArray(email.to) && email.to.length === 0)) {
      return res.status(400).json({ error: 'Missing recipient' });
    }

    // Encode the thread code in the reply-to address via Gmail plus-addressing.
    // Replies go to "residentportal+THR-xxx@bolinaslandtrust.org" which Gmail routes
    // to the base inbox while preserving the +tag in the To: header — the Apps Script
    // reads it back to match the thread. Keeps the visible subject clean.
    const threadCode = /^[A-Za-z0-9_-]{1,64}$/.test(String(data.threadCode || '')) ? data.threadCode : null;
    const replyTo = threadCode
      ? `residentportal+${threadCode}@bolinaslandtrust.org`
      : 'residentportal@bolinaslandtrust.org';

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        reply_to: replyTo,
        to: email.to,
        subject: email.subject,
        html: wrapHtml(email.body),
      }),
    });

    if (!response.ok) {
      const err = await response.text();
      console.error('Resend error:', err);
      return res.status(500).json({ error: 'Email send failed' });
    }

    const result = await response.json();
    return res.status(200).json({ success: true, id: result.id });
  } catch (err) {
    console.error('Notification error:', err);
    return res.status(500).json({ error: err.message });
  }
}

// ── HTML Escaping ──

// ── Email Builders ──

function buildMaintenanceEmail({ residentEmail, residentName, requestId, description, status, assignedTo, note }) {
  const statusLabels = { submitted: 'Submitted', 'in-progress': 'In Progress', completed: 'Completed' };
  return {
    to: residentEmail,
    subject: `BCLT — Maintenance ${esc(requestId)} ${statusLabels[status] || esc(status)}`,
    body: `
      <h2>Maintenance Request Update</h2>
      <p>Hi ${esc(residentName?.split(' ')[0]) || 'Resident'},</p>
      <p>Your maintenance request <strong>${esc(requestId)}</strong> has been updated:</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;">
        <tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">Status</td><td style="padding:8px;border:1px solid #ddd;">${statusLabels[status] || esc(status)}</td></tr>
        <tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">Description</td><td style="padding:8px;border:1px solid #ddd;">${esc(description) || '—'}</td></tr>
        ${assignedTo ? `<tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">Assigned To</td><td style="padding:8px;border:1px solid #ddd;">${esc(assignedTo)}</td></tr>` : ''}
        ${note ? `<tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">Note</td><td style="padding:8px;border:1px solid #ddd;">${esc(note)}</td></tr>` : ''}
      </table>
      <p>Log in to your <a href="https://bclt-resident-portal.vercel.app">BCLT HomeBase</a> to view details.</p>
    `,
  };
}

function buildPaymentReceiptEmail({ residentEmail, residentName, amount, method, date, balance }) {
  return {
    to: residentEmail,
    subject: `BCLT — Payment Receipt $${Number(amount).toFixed(2)}`,
    body: `
      <h2>Payment Received</h2>
      <p>Hi ${esc(residentName?.split(' ')[0]) || 'Resident'},</p>
      <p>We've received your payment. Here are the details:</p>
      <table style="width:100%;border-collapse:collapse;margin:16px 0;">
        <tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">Amount</td><td style="padding:8px;border:1px solid #ddd;">$${Number(amount).toFixed(2)}</td></tr>
        <tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">Method</td><td style="padding:8px;border:1px solid #ddd;">${esc(method)}</td></tr>
        <tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">Date</td><td style="padding:8px;border:1px solid #ddd;">${esc(date)}</td></tr>
        ${balance !== undefined ? `<tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">Remaining Balance</td><td style="padding:8px;border:1px solid #ddd;">$${Number(balance).toFixed(2)}</td></tr>` : ''}
      </table>
      <p>View your full payment history in your <a href="https://bclt-resident-portal.vercel.app">BCLT HomeBase</a>.</p>
    `,
  };
}

function buildRentReminderEmail({ residentEmail, residentName, amount, dueDate }) {
  return {
    to: residentEmail,
    subject: 'BCLT — Rent Payment Reminder',
    body: `
      <h2>Rent Payment Reminder</h2>
      <p>Hi ${esc(residentName?.split(' ')[0]) || 'Resident'},</p>
      <p>This is a friendly reminder that your rent payment of <strong>$${Number(amount).toFixed(2)}</strong> is due on <strong>${esc(dueDate)}</strong>.</p>
      <p>You can pay online through your <a href="https://bclt-resident-portal.vercel.app">BCLT HomeBase</a>, or contact the office to arrange payment by cash or check.</p>
      <p>If you've already paid, please disregard this notice.</p>
    `,
  };
}

function buildInspectionNoticeEmail({ residentEmail, residentName, inspectionType, date, unit }) {
  return {
    to: residentEmail,
    subject: `BCLT — ${esc(inspectionType)} Inspection Scheduled`,
    body: `
      <h2>Inspection Notice</h2>
      <p>Hi ${esc(residentName?.split(' ')[0]) || 'Resident'},</p>
      <p>A <strong>${esc(inspectionType)}</strong> inspection has been scheduled for your unit <strong>${esc(unit)}</strong> on <strong>${esc(date)}</strong>.</p>
      <p>Please ensure access to all rooms and review the preparation checklist on your <a href="https://bclt-resident-portal.vercel.app">BCLT HomeBase</a>.</p>
      <p>If you need to reschedule, please contact the office at (415) 555-0100.</p>
    `,
  };
}

// ── Maintenance New Request Handler ──

async function handleMaintenanceNew(req, res, data, apiKey, fromEmail, supabaseUrl, serviceKey) {
  // Signed-in callers never supply free-text contact details here.
  const { contact: _ignored, ...safe } = data || {};
  const sent = await notifyStaffOfNewRequest(safe, { apiKey, fromEmail, supabaseUrl, serviceKey });
  if (sent.recipients === 0) {
    return res.status(200).json({ success: true, warning: 'No recipients found — no notifications sent' });
  }
  return res.status(200).json({ success: true, sent: { emails: sent.emails, sms: sent.sms, errors: sent.errors } });
}

// ── Message New Handler ──

async function handleMessageNew(req, res, data, apiKey, fromEmail, supabaseUrl, serviceKey) {
  const { subject, body, senderName } = data;

  const emailSubject = `💬 New Message from ${esc(senderName) || 'Resident'}: ${esc(subject) || '(no subject)'}`;
  const smsBody = `💬 BCLT: New message from ${senderName || 'Resident'} — "${(subject || body || '').slice(0, 80)}${(subject || body || '').length > 80 ? '…' : ''}". Check HomeBase.`;

  const emailBody = `
    <h2>💬 New Message</h2>
    <p><strong>${esc(senderName) || 'A resident'}</strong> sent a message in HomeBase.</p>
    <table style="width:100%;border-collapse:collapse;margin:16px 0;">
      <tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">Subject</td><td style="padding:8px;border:1px solid #ddd;">${esc(subject) || '—'}</td></tr>
      <tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">From</td><td style="padding:8px;border:1px solid #ddd;">${esc(senderName) || 'Resident'}</td></tr>
      ${body ? `<tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">Message</td><td style="padding:8px;border:1px solid #ddd;">${esc(body.length > 500 ? body.slice(0, 500) + '…' : body)}</td></tr>` : ''}
    </table>
    <p><a href="https://bclt-resident-portal.vercel.app/#/communications" style="display:inline-block;background:#2E5090;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:600;">Open HomeBase</a></p>
  `;

  const recipients = await getStaffRecipients(supabaseUrl, serviceKey, { roles: ['admin', 'property_manager', 'manager'] });
  if (recipients.length === 0) {
    return res.status(200).json({ success: true, warning: 'No recipients found' });
  }

  const emails = await sendEmails(recipients, { apiKey, fromEmail, subject: emailSubject, htmlBody: emailBody });
  const sms = await sendSmsMessages(recipients, smsBody);

  const errors = [...emails.errors, ...sms.errors];
  if (errors.length) console.warn('Staff notification errors:', errors);
  return res.status(200).json({
    success: true,
    sent: { emails: emails.sent.length, sms: sms.sent.length, errors: errors.length },
  });
}
