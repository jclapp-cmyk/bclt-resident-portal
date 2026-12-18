import Stripe from 'stripe';
import { requireUser, supabaseEnv, serviceSelect, ADMIN_ROLES } from './_lib/auth.js';

// Stripe Connect management for a property. Admins only.
// The connected account is always read from the property's own row, never from
// the request, so a caller cannot point an action at someone else's account.
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const caller = await requireUser(req, res, ADMIN_ROLES);
  if (!caller) return;

  const stripeKey = (process.env.STRIPE_SECRET_KEY || '').trim();
  const { supabaseUrl, serviceKey } = supabaseEnv();
  const portalUrl = (process.env.PORTAL_URL || 'https://bclt-resident-portal.vercel.app').trim();

  if (!stripeKey) return res.status(500).json({ error: 'STRIPE_SECRET_KEY not configured' });

  const stripe = new Stripe(stripeKey);
  const { action, propertyId } = req.body || {};
  if (!propertyId) return res.status(400).json({ error: 'Missing propertyId' });

  const [property] = await serviceSelect(
    `properties?slug=eq.${encodeURIComponent(propertyId)}&select=slug,name,stripe_account_id,stripe_onboarded&limit=1`
  );
  if (!property) return res.status(404).json({ error: 'Property not found' });

  const patchProperty = (changes) => fetch(
    `${supabaseUrl}/rest/v1/properties?slug=eq.${encodeURIComponent(property.slug)}`,
    {
      method: 'PATCH',
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify(changes),
    }
  );
  const onboardingLink = (account) => stripe.accountLinks.create({
    account,
    refresh_url: `${portalUrl}/#/settings?stripe_refresh=${encodeURIComponent(property.slug)}`,
    return_url: `${portalUrl}/#/settings?stripe_return=${encodeURIComponent(property.slug)}`,
    type: 'account_onboarding',
  });

  try {
    // Create a new Express connected account for a property
    if (action === 'create') {
      // Replacing a live account would redirect that property's rent.
      if (property.stripe_account_id) {
        return res.status(409).json({ error: 'This property already has a Stripe account. Use Resume Onboarding or Check Status.' });
      }
      const account = await stripe.accounts.create({
        type: 'express',
        country: 'US',
        business_type: 'company',
        company: { name: `BCLT — ${property.name}` },
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
          us_bank_account_ach_payments: { requested: true },
        },
        metadata: { property_id: property.slug, property_name: property.name },
      });
      await patchProperty({ stripe_account_id: account.id, stripe_onboarded: false });
      const link = await onboardingLink(account.id);
      return res.status(200).json({ accountId: account.id, url: link.url });
    }

    const accountId = property.stripe_account_id;
    if (!accountId) return res.status(400).json({ error: 'This property has no Stripe account yet' });

    // Generate a new onboarding link for the existing account
    if (action === 'onboarding-link') {
      const link = await onboardingLink(accountId);
      return res.status(200).json({ url: link.url });
    }

    // Check account status
    if (action === 'status') {
      const account = await stripe.accounts.retrieve(accountId);
      const onboarded = !!(account.charges_enabled && account.payouts_enabled);
      await patchProperty({ stripe_onboarded: onboarded });
      return res.status(200).json({
        chargesEnabled: account.charges_enabled,
        payoutsEnabled: account.payouts_enabled,
        detailsSubmitted: account.details_submitted,
        requiresAction: (account.requirements?.currently_due?.length || 0) > 0,
      });
    }

    // Generate a Stripe Express dashboard login link
    if (action === 'dashboard-link') {
      const loginLink = await stripe.accounts.createLoginLink(accountId);
      return res.status(200).json({ url: loginLink.url });
    }

    return res.status(400).json({ error: 'Unknown action' });
  } catch (err) {
    console.error('Stripe Connect error:', action, err);
    return res.status(500).json({ error: err.message });
  }
}
