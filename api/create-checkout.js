import Stripe from 'stripe';
import { requireUser, serviceSelect, isStaff } from './_lib/auth.js';

const CARD_FEE_RATE = 0.029;

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const stripeKey = (process.env.STRIPE_SECRET_KEY || '').trim();

  if (!stripeKey) {
    return res.status(500).json({ error: 'STRIPE_SECRET_KEY not configured' });
  }

  const stripe = new Stripe(stripeKey);
  const portalUrl = (process.env.PORTAL_URL || 'https://bclt-resident-portal.vercel.app').trim();

  const caller = await requireUser(req, res);
  if (!caller) return;

  const body = req.body || {};
  const method = ['ach', 'debit', 'credit'].includes(body.method) ? body.method : 'credit';
  const PAY_TYPES = { rent: 'Rent', late_fee: 'Late Fee', deposit: 'Deposit', utility: 'Utility', other: 'Other' };
  const payType = PAY_TYPES[body.payType] ? body.payType : 'rent';

  const amount = Math.round(parseFloat(body.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) {
    return res.status(400).json({ error: 'Enter a valid amount' });
  }
  if (amount > 25000) {
    return res.status(400).json({ error: 'Amount is too large for an online payment' });
  }

  // Who is being paid for: a resident pays for their own household only.
  // Staff (e.g. an admin using View As) may name the resident.
  let residentFilter;
  if (caller.role === 'resident') {
    if (!caller.residentId) return res.status(403).json({ error: 'Your login is not linked to a resident record' });
    residentFilter = `id=eq.${encodeURIComponent(caller.residentId)}`;
  } else if (isStaff(caller) && body.residentId) {
    residentFilter = `slug=eq.${encodeURIComponent(body.residentId)}`;
  } else {
    return res.status(400).json({ error: 'Missing resident' });
  }
  const [resident] = await serviceSelect(
    `residents?${residentFilter}&select=slug,name,units(number),properties(slug,stripe_account_id,stripe_onboarded)&limit=1`
  );
  if (!resident) return res.status(404).json({ error: 'Resident not found' });

  const residentId = resident.slug;
  const residentName = resident.name || '';
  const unit = resident.units?.number || '';
  const propertyId = resident.properties?.slug || '';

  // The card fee is set here, not by the browser.
  const fee = method !== 'ach' ? Math.round(amount * CARD_FEE_RATE * 100) / 100 : 0;
  const totalCents = Math.round((amount + fee) * 100);
  if (totalCents < 50) {
    return res.status(400).json({ error: 'Amount must be at least $0.50' });
  }

  const stripeAccountId = resident.properties?.stripe_account_id && resident.properties?.stripe_onboarded
    ? resident.properties.stripe_account_id
    : null;

  if (!stripeAccountId) {
    return res.status(400).json({ error: 'Online payments are not set up for this property yet. Contact your property manager.' });
  }

  const paymentMethodTypes = method === 'ach' ? ['us_bank_account'] : ['card'];
  const description = `${PAY_TYPES[payType]} payment — ${residentName || 'Resident'} (${unit || 'N/A'})`;
  const feeCents = Math.round(fee * 100);

  try {
    const sessionParams = {
      mode: 'payment',
      payment_method_types: paymentMethodTypes,
      line_items: [{
        price_data: {
          currency: 'usd',
          unit_amount: totalCents,
          product_data: {
            name: `${PAY_TYPES[payType]} Payment`,
            description,
          },
        },
        quantity: 1,
      }],
      payment_intent_data: {
        application_fee_amount: feeCents,
        transfer_data: {
          destination: stripeAccountId,
        },
      },
      metadata: {
        residentId,
        residentName,
        unit,
        payType,
        method,
        baseAmount: String(amount),
        fee: String(fee),
        propertyId,
      },
      success_url: `${portalUrl}/#/rent?payment=success`,
      cancel_url: `${portalUrl}/#/rent?payment=cancelled`,
    };

    if (method === 'ach') {
      sessionParams.payment_method_options = {
        us_bank_account: {
          financial_connections: { permissions: ['payment_method'] },
        },
      };
    }

    const session = await stripe.checkout.sessions.create(sessionParams);
    return res.status(200).json({ url: session.url });
  } catch (err) {
    console.error('Stripe checkout error:', err);
    return res.status(500).json({ error: err.message });
  }
}
