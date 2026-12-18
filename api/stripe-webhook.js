import Stripe from 'stripe';

export const config = { api: { bodyParser: false } };

async function getRawBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const stripeKey = (process.env.STRIPE_SECRET_KEY || '').trim();
  const webhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.Supabase_service_role_key || '').trim();

  if (!stripeKey || !webhookSecret) {
    return res.status(500).json({ error: 'Stripe keys not configured' });
  }

  const stripe = new Stripe(stripeKey);
  const rawBody = await getRawBody(req);
  const sig = req.headers['stripe-signature'];

  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, sig, webhookSecret);
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).json({ error: 'Invalid signature' });
  }

  // Card payments arrive paid on checkout.session.completed. Bank (ACH) payments
  // complete as 'unpaid' and settle days later on async_payment_succeeded.
  const isPaidCheckout =
    (event.type === 'checkout.session.completed' &&
      (event.data.object.payment_status === 'paid' || event.data.object.payment_status === 'no_payment_required')) ||
    event.type === 'checkout.session.async_payment_succeeded';

  if (isPaidCheckout) {
    try {
      await recordCheckoutPayment(event.data.object, { supabaseUrl, serviceKey });
    } catch (err) {
      // A non-2xx makes Stripe retry, so a paid rent payment is not lost.
      console.error('Failed to record payment for session', event.data.object.id, err.message);
      return res.status(500).json({ error: 'Could not record payment' });
    }
  }

  if (event.type === 'checkout.session.async_payment_failed') {
    console.warn('Bank payment failed for session', event.data.object.id);
  }

  if (event.type === 'account.updated') {
    const account = event.data.object;
    const onboarded = account.charges_enabled && account.payouts_enabled;
    try {
      await fetch(
        `${supabaseUrl}/rest/v1/properties?stripe_account_id=eq.${encodeURIComponent(account.id)}`,
        {
          method: 'PATCH',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({ stripe_onboarded: onboarded }),
        }
      );
      console.log(`Account ${account.id} onboarded: ${onboarded}`);
    } catch (err) {
      console.error('Error updating account status:', err);
    }
  }

  return res.status(200).json({ received: true });
}

// Calendar date in the office's timezone, so an evening payment on the last day
// of the month is not booked to the next month.
function pacificDate(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

async function recordCheckoutPayment(session, { supabaseUrl, serviceKey }) {
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const meta = session.metadata || {};

  // Stripe can deliver the same event more than once.
  const dupResp = await fetch(
    `${supabaseUrl}/rest/v1/rent_payments?stripe_session_id=eq.${encodeURIComponent(session.id)}&select=id&limit=1`,
    { headers }
  );
  if (!dupResp.ok) throw new Error(`duplicate check failed (${dupResp.status})`);
  if ((await dupResp.json()).length > 0) return;

  const residentSlug = meta.residentId;
  const baseAmount = parseFloat(meta.baseAmount) || 0;
  const fee = parseFloat(meta.fee) || 0;
  const method = meta.method || 'ach';
  const payTypeLabels = { rent: 'Rent', late_fee: 'Late Fee', deposit: 'Deposit', utility: 'Utility', other: 'Other' };
  // Older sessions carried a display label here; anything unrecognised is rent.
  const payType = payTypeLabels[meta.payType] ? meta.payType : 'rent';

  const resResp = await fetch(
    `${supabaseUrl}/rest/v1/residents?slug=eq.${encodeURIComponent(residentSlug)}&select=id,property_id&limit=1`,
    { headers }
  );
  if (!resResp.ok) throw new Error(`resident lookup failed (${resResp.status})`);
  const resident = (await resResp.json())[0];
  if (!resident) {
    // Retrying will not help; this needs a person. Acknowledge and flag loudly.
    console.error('PAYMENT NOT RECORDED - resident not found for Stripe session', session.id);
    return;
  }

  const today = pacificDate();
  const feeNote = fee > 0 ? ` (fee: $${fee.toFixed(2)})` : '';
  const insertResp = await fetch(`${supabaseUrl}/rest/v1/rent_payments`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      resident_id: resident.id,
      property_id: resident.property_id,
      amount: baseAmount,
      method,
      // rent_payments uses rent / late_fee / utility / other. An online deposit
      // is kept out of rent collections and labelled in the note.
      pay_type: payType === 'deposit' ? 'other' : payType,
      payment_date: today,
      month: today.slice(0, 7),
      note: `${payTypeLabels[payType]} — online payment${feeNote}`,
      recorded_by: 'Stripe',
      stripe_session_id: session.id,
    }),
  });
  if (!insertResp.ok) throw new Error(`insert failed (${insertResp.status}): ${await insertResp.text()}`);
  console.log('Payment recorded for Stripe session', session.id);
}
