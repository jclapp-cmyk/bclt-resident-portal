// Staff notifications shared by the serverless functions (email via Resend,
// text via Twilio). The underscore folder keeps Vercel from deploying this as
// its own function.

export function esc(str) {
  if (!str) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ── Shared Helpers ──

// Look up staff members who should receive notifications
export async function getStaffRecipients(supabaseUrl, serviceKey, { roles, propertySlug } = {}) {
  const recipients = [];
  const allowedRoles = roles || ['admin', 'manager', 'property_manager', 'maintenance'];

  if (supabaseUrl && serviceKey) {
    try {
      const staffResp = await fetch(
        `${supabaseUrl}/rest/v1/staff_members?active=eq.true&select=name,email,phone,role,notify_email,notify_sms`,
        { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
      );
      const staff = await staffResp.json();
      if (Array.isArray(staff)) {
        for (const s of staff) {
          if (allowedRoles.includes(s.role)) {
            recipients.push({
              email: (s.notify_email !== false) ? s.email : null,
              phone: (s.notify_sms !== false) ? s.phone : null,
              name: s.name,
            });
          }
        }
      }

      // Also check the property's manager_email
      if (propertySlug) {
        const propResp = await fetch(
          `${supabaseUrl}/rest/v1/properties?slug=eq.${encodeURIComponent(propertySlug)}&select=manager_email`,
          { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
        );
        const props = await propResp.json();
        const mgrEmail = props?.[0]?.manager_email;
        if (mgrEmail && !recipients.some(r => r.email === mgrEmail)) {
          recipients.push({ email: mgrEmail, phone: null, name: 'Property Manager' });
        }
      }
    } catch (err) {
      console.warn('Failed to look up staff:', err.message);
    }
  }

  // Fallback to env vars
  if (recipients.length === 0) {
    const fallbackEmail = (process.env.ADMIN_NOTIFY_EMAIL || '').trim();
    const fallbackPhone = (process.env.ADMIN_NOTIFY_PHONE || '').trim();
    if (fallbackEmail || fallbackPhone) {
      recipients.push({ email: fallbackEmail || null, phone: fallbackPhone || null, name: 'Admin' });
    }
  }

  return recipients;
}

// Send emails to a list of recipients
export async function sendEmails(recipients, { apiKey, fromEmail, subject, htmlBody }) {
  const results = { sent: [], errors: [] };
  for (const r of recipients.filter(r => r.email)) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: fromEmail, to: r.email, subject, html: wrapHtml(htmlBody) }),
      });
      if (response.ok) {
        const result = await response.json();
        results.sent.push({ to: r.email, id: result.id });
      } else {
        results.errors.push({ type: 'email', to: r.email, error: await response.text() });
      }
    } catch (err) {
      results.errors.push({ type: 'email', to: r.email, error: err.message });
    }
  }
  return results;
}

// Send SMS to a list of recipients
export async function sendSmsMessages(recipients, smsBody) {
  const results = { sent: [], errors: [] };
  const twilioSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const twilioToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const twilioMsgSvc = (process.env.TWILIO_MESSAGING_SERVICE_SID || '').trim();
  const twilioFrom = (process.env.TWILIO_PHONE_NUMBER || '').trim();

  if (!twilioSid || !twilioToken) return results;
  if (!twilioMsgSvc && !twilioFrom) {
    console.warn('Twilio: neither TWILIO_MESSAGING_SERVICE_SID nor TWILIO_PHONE_NUMBER is set — skipping SMS');
    return results;
  }

  for (const r of recipients.filter(r => r.phone)) {
    try {
      const phone = r.phone.startsWith('+') ? r.phone : `+1${r.phone.replace(/\D/g, '')}`;
      const params = new URLSearchParams({ To: phone, Body: smsBody });
      if (twilioMsgSvc) params.set('MessagingServiceSid', twilioMsgSvc);
      else params.set('From', twilioFrom);

      const response = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`,
        {
          method: 'POST',
          headers: {
            'Authorization': 'Basic ' + Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64'),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: params.toString(),
        }
      );
      const smsData = await response.json();
      if (response.ok) results.sent.push({ to: phone, sid: smsData.sid });
      else results.errors.push({ type: 'sms', to: phone, error: smsData.message });
    } catch (err) {
      results.errors.push({ type: 'sms', to: r.phone, error: err.message });
    }
  }
  return results;
}

// Tell staff about a new maintenance request by email and text. Returns counts
// only. `contact` (phone / email typed into the public form) goes in the email,
// not the text.
export async function notifyStaffOfNewRequest(data, { apiKey, fromEmail, supabaseUrl, serviceKey }) {
  const { requestId, unit, category, priority, description, propertyName, propertySlug, residentName, source, contact } = data;

  const priorityEmoji = { critical: '🚨', emergency: '🚨', urgent: '🔴', high: '🔴' }[priority] || '🔧';
  const subject = `${priorityEmoji} New Maintenance Request — ${unit ? `Unit ${unit}` : 'Unknown Unit'}`;
  const smsBody = `${priorityEmoji} BCLT Maintenance: New ${priority || ''} request for ${unit ? `unit ${unit}` : 'a unit'}${propertyName ? ` at ${propertyName}` : ''} — ${(description || '').slice(0, 100)}${description?.length > 100 ? '…' : ''}. Check HomeBase for details.`;
  const row = (label, value) => `<tr><td style="padding:8px;border:1px solid #ddd;font-weight:600;">${label}</td><td style="padding:8px;border:1px solid #ddd;">${value}</td></tr>`;

  const emailBody = `
    <h2>${priorityEmoji} New Maintenance Request</h2>
    <p>A new maintenance request has been submitted${source === 'qr_code' ? ' through a unit QR code, by someone who was not signed in' : ''}.</p>
    <table style="width:100%;border-collapse:collapse;margin:16px 0;">
      ${row('Request ID', esc(requestId) || '—')}
      ${row('Unit', esc(unit) || '—')}
      ${propertyName ? row('Property', esc(propertyName)) : ''}
      ${row('Category', esc(category) || '—')}
      ${row('Priority', esc(priority) || 'routine')}
      ${row('Submitted By', esc(residentName) || (source === 'qr_code' ? 'Not given' : 'Resident'))}
      ${contact ? row('Contact', esc(contact)) : ''}
      ${row('Description', esc(description) || '—')}
    </table>
    <p><a href="https://bclt-resident-portal.vercel.app" style="display:inline-block;background:#2E5090;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;font-weight:600;">Open HomeBase</a></p>
  `;

  const recipients = await getStaffRecipients(supabaseUrl, serviceKey, { propertySlug });
  if (recipients.length === 0) return { emails: 0, sms: 0, errors: 0, recipients: 0 };

  const emails = apiKey ? await sendEmails(recipients, { apiKey, fromEmail, subject, htmlBody: emailBody }) : { sent: [], errors: [] };
  const sms = await sendSmsMessages(recipients, smsBody);
  const errors = [...emails.errors, ...sms.errors];
  if (errors.length) console.warn('Staff notification errors:', errors.length);
  return { emails: emails.sent.length, sms: sms.sent.length, errors: errors.length, recipients: recipients.length };
}

// ── HTML Wrapper ──

export function wrapHtml(body) {
  return `
    <!DOCTYPE html>
    <html>
    <body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#333;max-width:600px;margin:0 auto;padding:20px;">
      <div style="border-bottom:3px solid #2E5090;padding-bottom:12px;margin-bottom:20px;">
        <h1 style="color:#2E5090;margin:0;font-size:20px;">BCLT HomeBase</h1>
        <p style="color:#888;margin:4px 0 0;font-size:13px;">Bolinas Community Land Trust</p>
      </div>
      ${body}
      <div style="border-top:1px solid #ddd;margin-top:24px;padding-top:12px;font-size:11px;color:#999;">
        <p>This is an automated message from the BCLT HomeBase. Please do not reply to this email.</p>
        <p>Bolinas Community Land Trust · 123 Wharf Rd, Bolinas, CA 94924 · (415) 555-0100</p>
      </div>
    </body>
    </html>
  `;
}
