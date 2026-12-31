import { supabase } from './supabase';
import { todayPT, monthPT, yearPT } from './dates';

// ── PROPERTIES ──

export async function fetchProperties() {
  const { data, error } = await supabase
    .from('properties')
    .select('*')
    .order('name');
  if (error) throw error;
  return data.map(p => ({
    id: p.slug,
    _uuid: p.id,
    name: p.name,
    address: [p.street, p.city, p.state, p.zip].filter(Boolean).join(', ') || p.address || '',
    street: p.street || p.address || '',
    city: p.city || '',
    state: p.state || 'CA',
    zip: p.zip || '',
    type: p.type,
    yearBuilt: p.year_built,
    lastRenovation: p.last_renovation,
    totalUnits: p.total_units,
    unitBreakdown: p.unit_breakdown,
    totalSF: p.total_sf,
    commonAreaSF: p.common_area_sf,
    lotSize: p.lot_size,
    adaUnits: p.ada_units,
    manager: p.manager,
    managerPhone: p.manager_phone,
    managerEmail: p.manager_email,
    officeHours: p.office_hours,
    documents: p.documents || [],
    appliances: Array.isArray(p.appliances) ? p.appliances : (typeof p.appliances === 'string' ? (() => { try { return JSON.parse(p.appliances); } catch { return []; } })() : []),
    finishes: Array.isArray(p.finishes) ? p.finishes : (typeof p.finishes === 'string' ? (() => { try { return JSON.parse(p.finishes); } catch { return []; } })() : []),
    stripeAccountId: p.stripe_account_id || null,
    stripeOnboarded: p.stripe_onboarded || false,
  }));
}

export async function insertProperty(prop) {
  const slug = prop.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '') + '-' + Math.random().toString(36).slice(2, 6);
  const { data, error } = await supabase.from('properties').insert({
    slug,
    name: prop.name,
    address: [prop.street, prop.city, prop.state, prop.zip].filter(Boolean).join(', ') || prop.address || '',
    street: prop.street || '',
    city: prop.city || '',
    state: prop.state || 'CA',
    zip: prop.zip || '',
    type: prop.type || '',
    year_built: prop.yearBuilt || null,
    total_units: prop.totalUnits || 0,
    unit_breakdown: prop.unitBreakdown || {},
    total_sf: prop.totalSF || 0,
    common_area_sf: prop.commonAreaSF || 0,
    lot_size: prop.lotSize || '',
    ada_units: prop.adaUnits || 0,
    manager: prop.manager || '',
    manager_phone: prop.managerPhone || '',
    manager_email: prop.managerEmail || '',
    office_hours: prop.officeHours || '',
    documents: [],
  }).select().single();
  if (error) throw error;
  return { id: data.slug, _uuid: data.id, ...prop, documents: [] };
}

export async function insertUnit(unit, propertyUuid) {
  const row = {
    property_id: propertyUuid,
    number: unit.number,
    bedrooms: unit.bedrooms || 1,
    bathrooms: unit.bathrooms || 1,
    sqft: unit.sqft || 0,
    floor_plan: unit.floorPlan || '',
  };
  if (unit.is_rv !== undefined) row.is_rv = unit.is_rv;
  if (unit.rv_info !== undefined) row.rv_info = unit.rv_info;
  if (unit.amiSetAside !== undefined) row.ami_set_aside = unit.amiSetAside || null;
  if (unit.appliances !== undefined) row.appliances = unit.appliances;
  if (unit.finishes !== undefined) row.finishes = unit.finishes;
  if (unit.unitType !== undefined) {
    row.unit_type = unit.unitType || 'apartment';
    // keep is_rv in sync for any legacy code still reading it
    row.is_rv = unit.unitType === 'rv';
  }
  const { data, error } = await supabase.from('units').insert(row).select().single();
  if (error) throw error;
  // Update property total_units count
  const { count } = await supabase.from('units').select('*', { count: 'exact', head: true }).eq('property_id', propertyUuid);
  await supabase.from('properties').update({ total_units: count || 1 }).eq('id', propertyUuid);
  return { id: data.id, _uuid: data.id, number: data.number, bedrooms: data.bedrooms, bathrooms: data.bathrooms, sqft: data.sqft, is_rv: data.is_rv || false, rv_info: data.rv_info || {}, ami_set_aside: data.ami_set_aside || null, unit_type: data.unit_type || (data.is_rv ? 'rv' : 'apartment') };
}

export async function updateProperty(propUuid, changes) {
  const mapped = {};
  if (changes.name !== undefined) mapped.name = changes.name;
  if (changes.street !== undefined) mapped.street = changes.street;
  if (changes.city !== undefined) mapped.city = changes.city;
  if (changes.state !== undefined) mapped.state = changes.state;
  if (changes.zip !== undefined) mapped.zip = changes.zip;
  if (changes.street !== undefined || changes.city !== undefined || changes.state !== undefined || changes.zip !== undefined) {
    mapped.address = [changes.street, changes.city, changes.state, changes.zip].filter(Boolean).join(', ');
  }
  if (changes.address !== undefined && !changes.street) mapped.address = changes.address;
  if (changes.type !== undefined) mapped.type = changes.type;
  if (changes.totalUnits !== undefined) mapped.total_units = changes.totalUnits;
  if (changes.totalSF !== undefined) mapped.total_sf = changes.totalSF;
  if (changes.manager !== undefined) mapped.manager = changes.manager;
  if (changes.managerPhone !== undefined) mapped.manager_phone = changes.managerPhone;
  if (changes.managerEmail !== undefined) mapped.manager_email = changes.managerEmail;
  if (changes.officeHours !== undefined) mapped.office_hours = changes.officeHours;
  if (changes.lotSize !== undefined) mapped.lot_size = changes.lotSize;
  if (changes.adaUnits !== undefined) mapped.ada_units = changes.adaUnits;
  if (changes.yearBuilt !== undefined) mapped.year_built = changes.yearBuilt;
  if (changes.appliances !== undefined) mapped.appliances = changes.appliances;
  if (changes.finishes !== undefined) mapped.finishes = changes.finishes;
  const { error } = await supabase.from('properties').update(mapped).eq('id', propUuid);
  if (error) throw error;
}

export async function updateUnit(unitUuid, changes) {
  const mapped = {};
  if (changes.number !== undefined) mapped.number = changes.number;
  if (changes.bedrooms !== undefined) mapped.bedrooms = changes.bedrooms;
  if (changes.bathrooms !== undefined) mapped.bathrooms = changes.bathrooms;
  if (changes.sqft !== undefined) mapped.sqft = changes.sqft;
  if (changes.floorPlan !== undefined) mapped.floor_plan = changes.floorPlan;
  if (changes.is_rv !== undefined) mapped.is_rv = changes.is_rv;
  if (changes.rv_info !== undefined) mapped.rv_info = changes.rv_info;
  if (changes.amiSetAside !== undefined) mapped.ami_set_aside = changes.amiSetAside || null;
  if (changes.appliances !== undefined) mapped.appliances = changes.appliances;
  if (changes.finishes !== undefined) mapped.finishes = changes.finishes;
  if (changes.unitType !== undefined) {
    mapped.unit_type = changes.unitType || 'apartment';
    mapped.is_rv = changes.unitType === 'rv';
  }
  const { error } = await supabase.from('units').update(mapped).eq('id', unitUuid);
  if (error) throw error;
}

export async function deleteUnit(unitUuid) {
  const { error } = await supabase.from('units').delete().eq('id', unitUuid);
  if (error) throw error;
}

export async function deleteProperty(propertyUuid) {
  // Cascade delete in dependency order.
  // Note: DB should have ON DELETE CASCADE for most FKs, but we explicitly
  // delete residents and units to ensure dependent records (leases,
  // lease_documents, household_members, rent_payments, income_certifications,
  // onboarding_workflows, user_profiles, etc.) are cleaned up.
  try {
    // 1. Delete maintenance requests referencing this property
    await supabase.from('maintenance_requests').delete().eq('property_id', propertyUuid);

    // 2. Get resident IDs for this property (needed for dependent tables)
    const { data: residents } = await supabase.from('residents').select('id').eq('property_id', propertyUuid);
    const residentIds = (residents || []).map(r => r.id);

    if (residentIds.length > 0) {
      // 3. Delete onboarding workflows for these residents
      await supabase.from('onboarding_workflows').delete().in('resident_id', residentIds);
      // 4. Delete user_profiles for these residents (if table exists)
      await supabase.from('user_profiles').delete().in('resident_id', residentIds).then(() => {}, () => {});
    }

    // 5. Delete residents (cascades to leases, lease_documents, household_members, etc.)
    await supabase.from('residents').delete().eq('property_id', propertyUuid);

    // 6. Delete units
    await supabase.from('units').delete().eq('property_id', propertyUuid);

    // 7. Delete the property itself
    const { error } = await supabase.from('properties').delete().eq('id', propertyUuid);
    if (error) throw error;
  } catch (err) {
    console.error('deleteProperty cascade error:', err);
    throw err;
  }
}

export async function fetchUnits(propertyUuid) {
  const { data, error } = await supabase
    .from('units')
    .select('*')
    .eq('property_id', propertyUuid)
    .order('number');
  if (error) throw error;
  return data;
}

export async function fetchAllUnits() {
  const { data, error } = await supabase
    .from('units')
    .select('*, properties(slug, name)')
    .order('number');
  if (error) throw error;
  return (data || []).map(u => ({
    _uuid: u.id,
    number: u.number,
    propertyId: u.properties?.slug || '',
    propertyName: u.properties?.name || '',
    bedrooms: u.bedrooms,
    bathrooms: u.bathrooms,
    sqft: u.sqft,
    is_rv: u.is_rv || false,
    unit_type: u.unit_type || (u.is_rv ? 'rv' : 'apartment'),
    amiSetAside: u.ami_set_aside || null,
  }));
}

// ── RESIDENTS (with property slug + unit number) ──

export async function fetchResidents() {
  const { data, error } = await supabase
    .from('residents')
    .select('*, units(number, ami_set_aside, bedrooms, unit_type), properties(slug)')
    .order('name');
  if (error) throw error;
  return data.map(r => ({
    id: r.slug,
    _uuid: r.id,
    propertyId: r.properties?.slug || '',
    name: [r.first_name, r.last_name].filter(Boolean).join(' ') || r.name,
    firstName: r.first_name || r.name?.split(' ')[0] || '',
    lastName: r.last_name || r.name?.split(' ').slice(1).join(' ') || '',
    unit: r.units?.number || '',
    unitId: r.unit_id || null,
    unitAmiSetAside: r.units?.ami_set_aside || null,
    unitBedrooms: r.units?.bedrooms || null,
    unitType: r.units?.unit_type || 'apartment',
    phone: r.phone,
    email: r.email,
    preferredChannel: r.preferred_channel,
    smsConsent: !!r.sms_consent,
    status: r.status || 'active',
    mailingStreet: r.mailing_street || '',
    mailingCity: r.mailing_city || '',
    mailingState: r.mailing_state || '',
    mailingZip: r.mailing_zip || '',
    mailingAddress: [r.mailing_street, r.mailing_city, r.mailing_state, r.mailing_zip].filter(Boolean).join(', '),
    businessName: r.business_name || '',
    startingBalance: Number(r.starting_balance) || 0,
  }));
}

// A resident saving their own phone, email or SMS consent. Residents cannot
// UPDATE the residents table directly (the update silently touches no rows), so
// this goes through the update_resident_contact database function, which only
// changes those fields on the caller's own record.
export async function updateResidentContact(residentUuid, { phone, email, smsConsent, preferredChannel } = {}) {
  if (!residentUuid) throw new Error('No resident record is linked to this login.');
  const missing = (e) => e && (e.code === 'PGRST202' || e.code === '42883');
  const args = {
    p_resident_id: residentUuid,
    p_phone: phone ?? null,
    p_email: email ?? null,
    p_sms_consent: smsConsent ?? null,
  };
  let { error } = await supabase.rpc('update_resident_contact', { ...args, p_preferred_channel: preferredChannel ?? null });
  if (!error) return;
  // Older install of the function, without the preferred-channel argument.
  if (missing(error) && preferredChannel === undefined) {
    ({ error } = await supabase.rpc('update_resident_contact', args));
    if (!error) return;
  }
  // Function not installed (supabase/resident-contact-self-update.sql): fall
  // back to the direct update, which works for admins only.
  if (missing(error)) {
    const { data, error: updErr } = await supabase.from('residents')
      .update({
        ...(phone !== undefined ? { phone } : {}),
        ...(email !== undefined ? { email } : {}),
        ...(smsConsent !== undefined ? { sms_consent: smsConsent } : {}),
        ...(preferredChannel !== undefined ? { preferred_channel: preferredChannel } : {}),
      })
      .eq('id', residentUuid).select('id');
    if (updErr) throw updErr;
    if (!data?.length) throw new Error('Your changes could not be saved. Please contact the office.');
    return;
  }
  throw error;
}

// ── RESIDENTS EXTENDED (keyed by slug, includes lease data) ──

export async function fetchResidentsExtended() {
  const { data, error } = await supabase
    .from('residents')
    .select('slug, status, move_in_date, properties(slug), units(number, bedrooms), leases(start_date, end_date, rent_amount, tenant_portion, hap_payment, status, lease_type)')
    .order('name');
  if (error) throw error;
  const result = {};
  for (const r of data) {
    // Pick the active lease, or the most recent one
    const lease = r.leases?.find(l => l.status === 'active') || r.leases?.[0];
    result[r.slug] = {
      propertyId: r.properties?.slug || '',
      unit: r.units?.number || '',
      leaseStart: lease?.start_date || null,
      leaseEnd: lease?.end_date || null,
      leaseType: lease?.lease_type || "fixed",
      rentAmount: lease ? Number(lease.rent_amount) : 0,
      tenantPortion: lease ? Number(lease.tenant_portion) : 0,
      hapPayment: lease ? Number(lease.hap_payment) : 0,
      bedrooms: r.units?.bedrooms || 0,
      moveIn: r.move_in_date,
      status: r.status,
    };
  }
  return result;
}

// ── LEASE DOCUMENTS (keyed by resident slug) ──

export async function fetchLeaseDocsByResident() {
  const { data, error } = await supabase
    .from('lease_documents')
    .select('*, residents(slug)')
    .order('uploaded_at', { ascending: false });
  if (error) throw error;
  const result = {};
  for (const d of data) {
    const slug = d.residents?.slug;
    if (!slug) continue;
    if (!result[slug]) result[slug] = [];
    result[slug].push({
      id: d.id,
      name: d.name,
      type: d.type,
      size: d.size,
      uploadedAt: d.uploaded_at,
      uploadedBy: d.uploaded_by,
      storagePath: d.storage_path,
    });
  }
  return result;
}

// ── WRITES ──

export async function insertResident(resident, propertyUuid, unitUuid) {
  const baseSlug = resident.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-+$/, '');
  // Always generate unique slug with random suffix — retry on collision
  for (let attempt = 0; attempt < 3; attempt++) {
    const slug = baseSlug + '-' + Math.random().toString(36).slice(2, 7);
    const { data, error } = await supabase.from('residents').insert({
      slug,
      property_id: propertyUuid,
      unit_id: unitUuid,
      name: resident.name,
      first_name: resident.firstName || resident.name?.split(' ')[0] || '',
      last_name: resident.lastName || resident.name?.split(' ').slice(1).join(' ') || '',
      phone: resident.phone,
      email: resident.email,
      preferred_channel: resident.preferredChannel || 'email',
      mailing_street: resident.mailingStreet || null,
      mailing_city: resident.mailingCity || null,
      mailing_state: resident.mailingState || null,
      mailing_zip: resident.mailingZip || null,
      status: resident.status || 'active',
      move_in_date: resident.moveInDate || null,
      business_name: resident.businessName || null,
    }).select().single();
    if (!error) return data;
    if (!error?.message?.includes('slug') || attempt === 2) throw error;
  }
}

export async function updateResident(residentUuid, changes) {
  const mapped = {};
  if (changes.name !== undefined) {
    mapped.name = changes.name;
    const parts = changes.name.trim().split(/\s+/);
    mapped.first_name = parts[0] || '';
    mapped.last_name = parts.slice(1).join(' ') || '';
  }
  if (changes.phone !== undefined) mapped.phone = changes.phone;
  if (changes.email !== undefined) mapped.email = changes.email;
  if (changes.preferredChannel !== undefined) mapped.preferred_channel = changes.preferredChannel;
  if (changes.smsConsent !== undefined) mapped.sms_consent = changes.smsConsent;
  if (changes.mailingStreet !== undefined) mapped.mailing_street = changes.mailingStreet;
  if (changes.mailingCity !== undefined) mapped.mailing_city = changes.mailingCity;
  if (changes.mailingState !== undefined) mapped.mailing_state = changes.mailingState;
  if (changes.mailingZip !== undefined) mapped.mailing_zip = changes.mailingZip;
  if (changes.status !== undefined) mapped.status = changes.status;
  if (changes.businessName !== undefined) mapped.business_name = changes.businessName;
  if (changes.startingBalance !== undefined) mapped.starting_balance = changes.startingBalance;
  const { error } = await supabase.from('residents').update(mapped).eq('id', residentUuid);
  if (error) throw error;
}

export async function deleteResident(residentUuid) {
  // Clean up dependents that don't have ON DELETE CASCADE.
  // Only household_members cascades automatically per the schema; everything
  // else has to be removed (or unlinked) explicitly or the residents delete
  // throws an FK violation.
  try { await supabase.from('rent_payments').delete().eq('resident_id', residentUuid); } catch (_) {}
  try { await supabase.from('leases').delete().eq('resident_id', residentUuid); } catch (_) {}
  try { await supabase.from('lease_documents').delete().eq('resident_id', residentUuid); } catch (_) {}
  try { await supabase.from('maintenance_requests').delete().eq('resident_id', residentUuid); } catch (_) {}
  try { await supabase.from('income_certifications').delete().eq('resident_id', residentUuid); } catch (_) {}
  try { await supabase.from('onboarding_workflows').delete().eq('resident_id', residentUuid); } catch (_) {}
  try { await supabase.from('compliance_docs').delete().eq('resident_id', residentUuid); } catch (_) {}
  try { await supabase.from('admin_notes').delete().eq('resident_id', residentUuid); } catch (_) {}
  try { await supabase.from('user_profiles').update({ resident_id: null }).eq('resident_id', residentUuid); } catch (_) {}
  const { error } = await supabase.from('residents').delete().eq('id', residentUuid);
  if (error) throw error;
}

export async function updateLease(leaseUuid, changes) {
  const mapped = {};
  if (changes.startDate !== undefined) mapped.start_date = changes.startDate;
  if (changes.endDate !== undefined) mapped.end_date = changes.endDate || null;
  if (changes.rentAmount !== undefined) mapped.rent_amount = changes.rentAmount;
  if (changes.tenantPortion !== undefined) mapped.tenant_portion = changes.tenantPortion;
  if (changes.hapPayment !== undefined) mapped.hap_payment = changes.hapPayment;
  if (changes.leaseType !== undefined) mapped.lease_type = changes.leaseType;
  const { error } = await supabase.from('leases').update(mapped).eq('id', leaseUuid);
  if (error) throw error;
}

export async function fetchResidentLease(residentUuid) {
  // Newest active lease. A resident with two active rows (a renewal entered
  // before the old lease was closed) still gets an answer instead of nothing.
  const { data, error } = await supabase.from('leases').select('*').eq('resident_id', residentUuid).eq('status', 'active')
    .order('start_date', { ascending: false, nullsFirst: false }).limit(1);
  if (error) throw error;
  return data?.[0] || null;
}

export async function insertLease(lease, residentUuid, unitUuid) {
  const resId = lease.residentId || residentUuid;
  const uId = lease.unitId || unitUuid || null;
  const { data, error } = await supabase.from('leases').insert({
    resident_id: resId,
    unit_id: uId,
    start_date: lease.startDate || null,
    end_date: lease.endDate || null,
    rent_amount: lease.rentAmount || 0,
    tenant_portion: lease.tenantPortion || 0,
    hap_payment: lease.hapPayment || 0,
    lease_type: lease.leaseType || 'fixed',
    status: 'active',
  }).select().single();
  if (error) throw error;
  return data;
}

export async function insertLeaseDocument(doc, residentUuid) {
  const { error } = await supabase.from('lease_documents').insert({
    resident_id: residentUuid,
    name: doc.name,
    type: doc.type,
    size: doc.size,
    uploaded_by: doc.uploadedBy || 'Admin',
    storage_path: doc.storagePath || null,
  });
  if (error) throw error;
}

export async function deleteLeaseDocument(docId) {
  const { error } = await supabase.from('lease_documents').delete().eq('id', docId);
  if (error) throw error;
}

// ── MESSAGE THREADS ──

export async function fetchThreads() {
  const { data, error } = await supabase.from('message_threads').select('*').order('last_date', { ascending: false });
  if (error) throw error;
  return (data || []).map(t => ({
    id: t.code, _uuid: t.id, participants: t.participants || [],
    subject: t.subject, lastMessage: t.last_message, lastDate: t.last_date,
    unread: t.unread, channel: t.channel, type: t.type, priority: t.priority,
    archivedAt: t.archived_at || null,
  }));
}

export async function fetchMessages() {
  // Try join first; fall back to plain select if PostgREST can't resolve the FK
  let { data, error } = await supabase.from('messages').select('*, message_threads(code)').order('sent_at');
  if (error) {
    const fallback = await supabase.from('messages').select('*').order('sent_at');
    if (fallback.error) throw fallback.error;
    const { data: threads } = await supabase.from('message_threads').select('id, code');
    const threadMap = Object.fromEntries((threads || []).map(t => [t.id, t.code]));
    return (fallback.data || []).map(m => ({
      id: m.code, _uuid: m.id, threadId: threadMap[m.thread_id] || '',
      from: m.sender, body: m.body, date: m.sent_at, status: m.status,
    }));
  }
  return (data || []).map(m => ({
    id: m.code, _uuid: m.id, threadId: m.message_threads?.code || '',
    from: m.sender, body: m.body, date: m.sent_at, status: m.status,
  }));
}

export async function insertThread(t) {
  const { data, error } = await supabase.from('message_threads').insert({
    code: t.id || `THR-${Date.now()}`, participants: t.participants || [],
    subject: t.subject, last_message: t.lastMessage || '', last_date: t.lastDate || new Date().toISOString(),
    unread: t.unread || 0, channel: t.channel || 'email', type: t.type || 'direct', priority: t.priority || null,
  }).select().single();
  if (error) throw error;
  return data;
}

export async function insertMessage(msg) {
  const { data: thread } = await supabase.from('message_threads').select('id').eq('code', msg.threadId).single();
  const { data, error } = await supabase.from('messages').insert({
    code: msg.id || `MSG-${Date.now()}`, thread_id: thread?.id,
    sender: msg.from, body: msg.body, sent_at: msg.date || new Date().toISOString(), status: msg.status || 'delivered',
  }).select().single();
  if (error) throw error;
  // Update thread's last message
  await supabase.from('message_threads').update({ last_message: msg.body, last_date: msg.date || new Date().toISOString() }).eq('code', msg.threadId);
  return data;
}

export async function updateThread(code, changes) {
  const updateData = {};
  if (changes.unread !== undefined) updateData.unread = changes.unread;
  if (changes.lastMessage !== undefined) updateData.last_message = changes.lastMessage;
  if (changes.lastDate !== undefined) updateData.last_date = changes.lastDate;
  if (changes.archivedAt !== undefined) updateData.archived_at = changes.archivedAt;
  const { error } = await supabase.from('message_threads').update(updateData).eq('code', code);
  if (error) {
    if (changes.archivedAt !== undefined && (error.code === 'PGRST204' || error.code === '42703')) {
      throw new Error('Archiving is not set up yet: run supabase/message-thread-archive.sql.');
    }
    throw error;
  }
  // A new message brings an archived conversation back to the inbox. Kept as a
  // separate best-effort call so replies still save where the column is missing.
  if (changes.lastMessage !== undefined && changes.archivedAt === undefined) {
    await supabase.from('message_threads').update({ archived_at: null }).eq('code', code).not('archived_at', 'is', null);
  }
}

// Archive or restore several conversations at once.
export async function setThreadsArchived(codes, archived) {
  if (!codes?.length) return;
  const { error } = await supabase.from('message_threads')
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .in('code', codes);
  if (error) {
    if (error.code === 'PGRST204' || error.code === '42703') {
      throw new Error('Archiving is not set up yet: run supabase/message-thread-archive.sql.');
    }
    throw error;
  }
}

// Permanently delete a conversation and its messages (admins only, by
// database rule). Throws unless the conversation is really gone, so the
// screen never shows something as deleted when it is not.
export async function deleteThread(code) {
  const { data: thread, error: findErr } = await supabase.from('message_threads').select('id').eq('code', code).maybeSingle();
  if (findErr) throw findErr;
  if (!thread) return;
  const { error: msgErr } = await supabase.from('messages').delete().eq('thread_id', thread.id);
  if (msgErr) throw msgErr;
  const { data: gone, error: thrErr } = await supabase.from('message_threads').delete().eq('id', thread.id).select('id');
  if (thrErr) throw thrErr;
  if (!gone?.length) throw new Error('Only an admin can permanently delete a conversation.');
}

export async function fetchCommTemplates() {
  const { data, error } = await supabase.from('comm_templates').select('*').order('name');
  if (error) throw error;
  return (data || []).map(t => ({
    id: t.code, name: t.name, channel: t.channel, subject: t.subject || undefined, body: t.body,
  }));
}

// ── AUDIT LOG ──

export async function fetchAuditLog(limit = 50) {
  const { data, error } = await supabase
    .from('audit_log')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data || []).map(a => ({
    id: a.id, table: a.table_name, recordId: a.record_id,
    action: a.action, changedBy: a.changed_by_email || 'System',
    oldData: a.old_data, newData: a.new_data, createdAt: a.created_at,
  }));
}

// ── FILE STORAGE (Lease Documents) ──

// ── MESSAGE ATTACHMENTS ──
// Public bucket; uploads return a long-lived public URL we can paste into
// message bodies and outgoing emails.
export async function uploadMessageAttachment(file, threadCode) {
  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, '_');
  const path = `${threadCode || 'misc'}/${Date.now()}_${safeName}`;
  const { error } = await supabase.storage.from('message-attachments').upload(path, file, { upsert: false });
  if (error) throw error;
  const { data } = supabase.storage.from('message-attachments').getPublicUrl(path);
  return { path, url: data?.publicUrl || null, name: file.name };
}

export async function uploadLeaseFile(file, residentSlug) {
  const path = `${residentSlug}/${Date.now()}_${file.name}`;
  const { error } = await supabase.storage.from('lease-documents').upload(path, file);
  if (error) throw error;
  return path;
}

export async function getLeaseFileUrl(path) {
  const { data } = await supabase.storage.from('lease-documents').createSignedUrl(path, 3600); // 1hr
  return data?.signedUrl || null;
}

export async function deleteLeaseFile(path) {
  const { error } = await supabase.storage.from('lease-documents').remove([path]);
  if (error) throw error;
}

// ── INSPECTION ATTACHMENTS (dedicated inspection-attachments bucket) ──

export async function uploadInspectionAttachment(file, checklistId, itemKey) {
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const path = `${checklistId}/${itemKey}/${Date.now()}_${safeName}`;
  const { error } = await supabase.storage.from('inspection-attachments').upload(path, file);
  if (error) throw error;
  return { path, name: file.name };
}

export async function getInspectionAttachmentUrl(path) {
  const { data } = await supabase.storage.from('inspection-attachments').createSignedUrl(path, 3600);
  return data?.signedUrl || null;
}

export async function deleteInspectionAttachment(path) {
  const { error } = await supabase.storage.from('inspection-attachments').remove([path]);
  if (error) throw error;
}

// ── VENDORS ──

export async function fetchVendors() {
  const { data, error } = await supabase.from('vendors').select('*').order('company');
  if (error) throw error;
  return (data || []).map(v => ({
    id: v.id, company: v.company, contact: v.contact, phone: v.phone, email: v.email,
    trade: v.trade, license: v.license, licenseExp: v.license_exp, insured: v.insured,
    coiExp: v.coi_exp, active: v.active, notes: v.notes || '',
  }));
}

export async function insertVendor(v) {
  const { data, error } = await supabase.from('vendors').insert({
    company: v.company, contact: v.contact, phone: v.phone, email: v.email,
    trade: v.trade, license: v.license, license_exp: v.licenseExp,
    insured: v.insured !== false, coi_exp: v.coiExp || null,
    active: v.active !== false, notes: v.notes || '',
  }).select().single();
  if (error) throw error;
  return { ...data, id: data.id, licenseExp: data.license_exp, coiExp: data.coi_exp };
}

export async function updateVendor(vendorUuid, changes) {
  const mapped = {};
  if (changes.company !== undefined) mapped.company = changes.company;
  if (changes.contact !== undefined) mapped.contact = changes.contact;
  if (changes.trade !== undefined) mapped.trade = changes.trade;
  if (changes.phone !== undefined) mapped.phone = changes.phone;
  if (changes.email !== undefined) mapped.email = changes.email;
  if (changes.license !== undefined) mapped.license = changes.license;
  if (changes.licenseExp !== undefined) mapped.license_exp = changes.licenseExp;
  if (changes.insured !== undefined) mapped.insured = changes.insured;
  if (changes.coiExp !== undefined) mapped.coi_exp = changes.coiExp;
  if (changes.active !== undefined) mapped.active = changes.active;
  if (changes.notes !== undefined) mapped.notes = changes.notes;
  const { error } = await supabase.from('vendors').update(mapped).eq('id', vendorUuid);
  if (error) throw error;
}

// ── UNIT INSPECTIONS ──

export async function fetchUnitInspections() {
  const { data, error } = await supabase
    .from('unit_inspections')
    .select('*, properties(slug), units(number)')
    .order('inspection_date', { ascending: false });
  if (error) throw error;
  return (data || []).map(i => ({
    id: i.code, _uuid: i.id, propertyId: i.properties?.slug || '', unit: i.units?.number || '',
    category: i.category, date: i.inspection_date, timeWindow: i.time_window || '', inspector: i.inspector,
    result: i.result, score: i.score,
    failedItems: Array.isArray(i.failed_items) ? i.failed_items : (typeof i.failed_items === 'string' ? (() => { try { return JSON.parse(i.failed_items); } catch { return []; } })() : []),
    notes: i.notes || '',
    // Added by supabase/inspections-rework.sql (absent until it is run)
    unitId: i.unit_id || null, residentId: i.resident_id || null, type: i.type || null,
    responses: i.responses || null, signoff: i.signoff || null,
    startedAt: i.started_at || null, completedAt: i.completed_at || null, notifiedAt: i.notified_at || null,
  }));
}

// The columns added by supabase/inspections-rework.sql are missing until it is run.
const inspectionsNotUpgraded = (e) => e && (e.code === 'PGRST204' || e.code === '42703');
const INSPECTIONS_UPGRADE_MSG = 'Inspections need a database update first: run supabase/inspections-rework.sql.';

export async function insertUnitInspection(insp) {
  // Property lookup — accept either a slug or a UUID
  let prop = null;
  if (insp.propertyId) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(insp.propertyId);
    if (isUuid) {
      const { data } = await supabase.from('properties').select('id').eq('id', insp.propertyId).maybeSingle();
      prop = data;
    } else {
      const { data } = await supabase.from('properties').select('id').eq('slug', insp.propertyId).maybeSingle();
      prop = data;
    }
  }
  if (!prop) {
    const { data: fallback } = await supabase.from('properties').select('id').limit(1).single();
    if (!fallback) throw new Error('No properties found');
    prop = fallback;
  }
  // Prefer the unit's id: unit numbers repeat across buildings.
  let unitRow = null;
  if (insp.unitId) {
    const { data } = await supabase.from('units').select('id, property_id').eq('id', insp.unitId).maybeSingle();
    unitRow = data;
    if (unitRow?.property_id) prop = { id: unitRow.property_id };
  }
  if (!unitRow) {
    const { data } = await supabase.from('units').select('id').eq('number', insp.unit).eq('property_id', prop.id).maybeSingle();
    unitRow = data;
  }
  const code = insp.code || `UI-${Date.now().toString(36)}`;
  const payload = {
    code, property_id: prop.id, unit_id: unitRow?.id || null,
    category: insp.category, inspection_date: insp.date,
    inspector: insp.inspector || null,
    result: insp.result || 'Pass', score: insp.score || null,
    failed_items: insp.failedItems || [], notes: insp.notes || '',
  };
  // Only include time_window if the column likely exists (post-migration).
  // We try with it first; if that fails with a column-doesn't-exist error,
  // retry without it.
  if (insp.timeWindow) payload.time_window = insp.timeWindow;
  if (insp.type) payload.type = insp.type;
  if (insp.residentId) payload.resident_id = insp.residentId;
  if (insp.responses) payload.responses = insp.responses;
  if (insp.signoff) payload.signoff = insp.signoff;
  if (insp.startedAt) payload.started_at = insp.startedAt;
  if (insp.completedAt) payload.completed_at = insp.completedAt;
  if (insp.notifiedAt) payload.notified_at = insp.notifiedAt;
  let { data, error } = await supabase.from('unit_inspections').insert(payload).select().single();
  if (error && insp.type && inspectionsNotUpgraded(error)) throw new Error(INSPECTIONS_UPGRADE_MSG);
  if (error && error.message?.includes('time_window')) {
    delete payload.time_window;
    ({ data, error } = await supabase.from('unit_inspections').insert(payload).select().single());
  }
  if (error) throw error;
  return {
    ...insp,
    id: code,
    _uuid: data.id,
    unitId: data.unit_id || insp.unitId || null,
    propertyId: insp.propertyId, // keep as-is for caller consistency
  };
}

export async function updateUnitInspection(code, changes) {
  const mapped = {};
  if (changes.result !== undefined) mapped.result = changes.result;
  if (changes.score !== undefined) mapped.score = changes.score;
  if (changes.failedItems !== undefined) mapped.failed_items = changes.failedItems;
  if (changes.notes !== undefined) mapped.notes = changes.notes;
  if (changes.date !== undefined) mapped.inspection_date = changes.date;
  if (changes.timeWindow !== undefined) mapped.time_window = changes.timeWindow || null;
  if (changes.inspector !== undefined) mapped.inspector = changes.inspector;
  if (changes.responses !== undefined) mapped.responses = changes.responses;
  if (changes.signoff !== undefined) mapped.signoff = changes.signoff;
  if (changes.residentId !== undefined) mapped.resident_id = changes.residentId || null;
  if (changes.startedAt !== undefined) mapped.started_at = changes.startedAt;
  if (changes.completedAt !== undefined) mapped.completed_at = changes.completedAt;
  if (changes.notifiedAt !== undefined) mapped.notified_at = changes.notifiedAt;
  const { data, error } = await supabase.from('unit_inspections').update(mapped).eq('code', code).select('id');
  if (error) throw inspectionsNotUpgraded(error) ? new Error(INSPECTIONS_UPGRADE_MSG) : error;
  // An update that matches no row is not an error to the database, but nothing was saved.
  if (!data?.length) throw new Error('The inspection could not be saved. Reload and try again.');
}

export async function deleteUnitInspection(code) {
  const { error } = await supabase.from('unit_inspections').delete().eq('code', code);
  if (error) throw error;
}

// ── REGULATORY INSPECTIONS ──

export async function fetchRegInspections() {
  const { data, error } = await supabase
    .from('reg_inspections')
    .select('*, properties(slug)')
    .order('next_due');
  if (error) throw error;
  return (data || []).map(i => ({
    id: i.code, _uuid: i.id, propertyId: i.properties?.slug || '',
    type: i.type, authority: i.authority, date: i.inspection_date,
    timeWindow: i.time_window || '',
    result: i.result, score: i.score, nextDue: i.next_due,
    units: i.units_inspected, deficiencies: i.deficiencies,
  }));
}

export async function insertRegInspection(insp) {
  // Resolve property UUID from slug
  let propertyId = null;
  if (insp.propertyId) {
    const { data: prop } = await supabase.from('properties').select('id').eq('slug', insp.propertyId).maybeSingle();
    propertyId = prop?.id || null;
  }
  if (!propertyId) {
    const { data: fallback } = await supabase.from('properties').select('id').limit(1).maybeSingle();
    propertyId = fallback?.id || null;
  }
  const code = insp.code || `RI-${Date.now().toString(36)}`;
  const { data, error } = await supabase.from('reg_inspections').insert({
    code,
    property_id: propertyId,
    type: insp.type,
    authority: insp.authority,
    inspection_date: insp.date || null,
    time_window: insp.timeWindow || null,
    result: insp.result || 'Scheduled',
    score: insp.score || null,
    next_due: insp.nextDue || null,
    units_inspected: insp.units || null,
    deficiencies: insp.deficiencies || 0,
  }).select().single();
  if (error) throw error;
  return { ...insp, id: code, _uuid: data.id };
}

export async function updateRegInspection(code, changes) {
  const mapped = {};
  if (changes.type !== undefined) mapped.type = changes.type;
  if (changes.authority !== undefined) mapped.authority = changes.authority;
  if (changes.date !== undefined) mapped.inspection_date = changes.date || null;
  if (changes.timeWindow !== undefined) mapped.time_window = changes.timeWindow || null;
  if (changes.result !== undefined) mapped.result = changes.result;
  if (changes.score !== undefined) mapped.score = changes.score;
  if (changes.nextDue !== undefined) mapped.next_due = changes.nextDue || null;
  if (changes.units !== undefined) mapped.units_inspected = changes.units;
  if (changes.deficiencies !== undefined) mapped.deficiencies = changes.deficiencies;
  const { error } = await supabase.from('reg_inspections').update(mapped).eq('code', code);
  if (error) throw error;
}

export async function deleteRegInspection(code) {
  const { error } = await supabase.from('reg_inspections').delete().eq('code', code);
  if (error) throw error;
}

// ── PROPERTY DOCUMENTS (plans, manuals, regulatory agreements) ──

export async function fetchPropertyDocuments(propertyUuid) {
  if (!propertyUuid) return [];
  const { data, error } = await supabase
    .from('property_documents')
    .select('*')
    .eq('property_id', propertyUuid)
    .order('uploaded_at', { ascending: false });
  if (error) { console.warn('fetchPropertyDocuments:', error.message); return []; }
  return data || [];
}

export async function uploadPropertyDocument(file, propertyUuid, docType, name, notes, uploadedBy) {
  const safeName = (file.name || 'doc').replace(/[^A-Za-z0-9._-]/g, '_');
  const path = `${propertyUuid}/${Date.now()}_${safeName}`;
  const { error: upErr } = await supabase.storage.from('property-documents').upload(path, file, { upsert: false });
  if (upErr) throw upErr;
  const { data, error } = await supabase.from('property_documents').insert({
    property_id: propertyUuid, doc_type: docType || 'other',
    name: name || file.name, path, notes: notes || null,
    uploaded_by: uploadedBy || null,
  }).select().single();
  if (error) {
    // Roll back the storage object so we don't orphan it
    await supabase.storage.from('property-documents').remove([path]).catch(() => {});
    throw error;
  }
  return data;
}

export async function getPropertyDocumentUrl(path) {
  const { data } = await supabase.storage.from('property-documents').createSignedUrl(path, 3600);
  return data?.signedUrl || null;
}

export async function deletePropertyDocument(id, path) {
  if (path) await supabase.storage.from('property-documents').remove([path]).catch(() => {});
  const { error } = await supabase.from('property_documents').delete().eq('id', id);
  if (error) throw error;
}

// ── INSPECTION TEMPLATES (custom checklists) ──

export async function fetchInspectionTemplates() {
  const { data, error } = await supabase
    .from('inspection_templates')
    .select('*')
    .order('name');
  if (error) {
    // Table may not exist yet — return empty list rather than crashing the app
    console.warn('fetchInspectionTemplates:', error.message);
    return [];
  }
  return (data || []).map(t => ({
    id: t.code, _uuid: t.id, name: t.name, description: t.description || '',
    frequency: t.frequency || '', scoring: t.scoring || 'yesNoNa',
    sections: Array.isArray(t.sections) ? t.sections : (typeof t.sections === 'string' ? (() => { try { return JSON.parse(t.sections); } catch { return []; } })() : []),
    active: t.active !== false,
    createdAt: t.created_at,
  }));
}

export async function insertInspectionTemplate(tpl) {
  const code = tpl.code || `TPL-${Date.now().toString(36)}`;
  const { data, error } = await supabase.from('inspection_templates').insert({
    code,
    name: tpl.name,
    description: tpl.description || null,
    frequency: tpl.frequency || null,
    scoring: tpl.scoring || 'yesNoNa',
    sections: tpl.sections || [],
    active: tpl.active !== false,
  }).select().single();
  if (error) throw error;
  return { ...tpl, id: code, _uuid: data.id };
}

export async function updateInspectionTemplate(code, changes) {
  const mapped = {};
  if (changes.name !== undefined) mapped.name = changes.name;
  if (changes.description !== undefined) mapped.description = changes.description;
  if (changes.frequency !== undefined) mapped.frequency = changes.frequency;
  if (changes.scoring !== undefined) mapped.scoring = changes.scoring;
  if (changes.sections !== undefined) mapped.sections = changes.sections;
  if (changes.active !== undefined) mapped.active = changes.active;
  mapped.updated_at = new Date().toISOString();
  const { error } = await supabase.from('inspection_templates').update(mapped).eq('code', code);
  if (error) throw error;
}

export async function deleteInspectionTemplate(code) {
  const { error } = await supabase.from('inspection_templates').delete().eq('code', code);
  if (error) throw error;
}

// ── MAINTENANCE REQUESTS ──

export async function fetchMaintenanceRequests() {
  const { data, error } = await supabase
    .from('maintenance_requests')
    .select('*, residents(slug, name), properties(slug), units(number)')
    .order('submitted_date', { ascending: false });
  if (error) throw error;
  return (data || []).map(m => ({
    id: m.code,
    _uuid: m.id,
    propertyId: m.properties?.slug || '',
    unit: m.units?.number || '',
    residentSlug: m.residents?.slug || '',
    residentName: m.residents?.name || m.requester_name || '',
    requesterName: m.requester_name || '',
    source: m.source || 'resident',
    category: m.category,
    priority: m.priority,
    status: m.status,
    description: m.description,
    submitted: m.submitted_date,
    assignedTo: m.assigned_to,
    vendorId: m.vendor_id,
    queuePos: m.queue_pos,
    projectedComplete: m.projected_complete,
    completedDate: m.completed_date,
    convertedAt: m.converted_at,
    rejectionReason: m.rejection_reason,
    notes: Array.isArray(m.notes) ? m.notes : (typeof m.notes === 'string' ? (() => { try { return JSON.parse(m.notes); } catch { return []; } })() : []),
    photos: Array.isArray(m.photos) ? m.photos : (typeof m.photos === 'string' ? (() => { try { return JSON.parse(m.photos); } catch { return []; } })() : []),
  }));
}

// Upload a maintenance photo to the public maintenance-photos bucket.
// Returns the public URL we store on the row.
export async function uploadMaintenancePhoto(file, unit) {
  const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, '_');
  const path = `${unit || 'unknown'}/${Date.now()}_${safeName}`;
  const { error } = await supabase.storage.from('maintenance-photos').upload(path, file, { upsert: false });
  if (error) throw error;
  const { data } = supabase.storage.from('maintenance-photos').getPublicUrl(path);
  return { path, url: data?.publicUrl || null, name: file.name };
}

export async function insertMaintenanceRequest({ unit, category, priority, description, propertySlug, source, requesterName, assignedTo, vendorId, status, photos }) {
  // Look up property first so we can scope the unit lookup
  let propertyId = null;
  if (propertySlug) {
    const { data: prop } = await supabase.from('properties').select('id').eq('slug', propertySlug).single();
    propertyId = prop?.id || null;
  }
  if (!propertyId) {
    const { data: firstProp } = await supabase.from('properties').select('id').limit(1).single();
    propertyId = firstProp?.id || null;
  }

  // Look up unit row scoped to property to avoid cross-property collisions
  let unitRow = null;
  if (unit) {
    let unitQuery = supabase.from('units').select('id, property_id').eq('number', unit);
    if (propertyId) unitQuery = unitQuery.eq('property_id', propertyId);
    const { data } = await unitQuery.limit(1).maybeSingle();
    unitRow = data;
  }

  if (!propertyId && unitRow?.property_id) {
    propertyId = unitRow.property_id;
  }

  // Look up resident by unit (for resident-submitted requests)
  let resident = null;
  if (unitRow?.id) {
    const { data } = await supabase.from('residents').select('id').eq('unit_id', unitRow.id).limit(1).maybeSingle();
    resident = data;
  }

  // Determine initial status based on source
  const reqSource = source || 'resident';
  const initialStatus = status || (reqSource === 'resident' ? 'new' : 'todo');

  // Generate a readable MR code: MR-{year}-{4-digit sequence within that year}.
  // The sequence is "count of MRs this year + 1". If two requests race and land
  // on the same code, the unique constraint trips and we retry with the next
  // number — up to 5 attempts.
  const year = new Date().getFullYear();
  const generateCode = async () => {
    const { count } = await supabase
      .from('maintenance_requests')
      .select('*', { count: 'exact', head: true })
      .like('code', `MR-${year}-%`);
    return `MR-${year}-${String((count || 0) + 1).padStart(4, '0')}`;
  };

  let code = await generateCode();
  let data, error;
  for (let attempt = 0; attempt < 5; attempt++) {
    ({ data, error } = await supabase.from('maintenance_requests').insert({
      code,
      resident_id: resident?.id || null,
      property_id: propertyId,
      unit_id: unitRow?.id || null,
      category,
      priority,
      status: initialStatus,
      description,
      assigned_to: assignedTo || null,
      vendor_id: vendorId || null,
      source: reqSource,
      requester_name: requesterName || null,
      photos: Array.isArray(photos) && photos.length > 0 ? photos : [],
    }).select().single());
    if (!error) break;
    // Unique-constraint violation on `code` → bump the suffix and try again.
    if (error.code === '23505' && error.message?.includes('code')) {
      const next = parseInt(code.split('-').pop(), 10) + 1;
      code = `MR-${year}-${String(next).padStart(4, '0')}`;
      continue;
    }
    throw error;
  }
  if (error) throw error;
  return { ...data, id: data.code };
}

export async function updateMaintenanceRequest(code, changes) {
  const updateData = {};
  if (changes.status !== undefined) updateData.status = changes.status;
  if (changes.assignedTo !== undefined) updateData.assigned_to = changes.assignedTo || null;
  if (changes.vendorId !== undefined) updateData.vendor_id = changes.vendorId || null;
  if (changes.priority !== undefined) updateData.priority = changes.priority;
  if (changes.category !== undefined) updateData.category = changes.category;
  if (changes.description !== undefined) updateData.description = changes.description;
  if (changes.completedDate !== undefined) updateData.completed_date = changes.completedDate;
  if (changes.projectedComplete !== undefined) updateData.projected_complete = changes.projectedComplete;
  if (changes.queuePos !== undefined) updateData.queue_pos = changes.queuePos;
  if (changes.rejectionReason !== undefined) updateData.rejection_reason = changes.rejectionReason;
  if (changes.convertedAt !== undefined) updateData.converted_at = changes.convertedAt;
  if (changes.notes !== undefined) updateData.notes = JSON.stringify(changes.notes);
  if (changes.photos !== undefined) updateData.photos = changes.photos;
  updateData.updated_at = new Date().toISOString();

  const { error } = await supabase
    .from('maintenance_requests')
    .update(updateData)
    .eq('code', code);
  if (error) throw error;
}

// ── COMPLIANCE DOCS ──

export async function fetchComplianceDocs() {
  const { data, error } = await supabase
    .from('compliance_docs')
    .select('*, properties(slug), residents(slug)')
    .order('created_at');
  if (error) throw error;
  return (data || []).map(d => ({
    propertyId: d.properties?.slug || '', residentId: d.residents?.slug || '',
    unit: d.unit, docType: d.doc_type, status: d.status,
    expires: d.expires, lastUploaded: d.last_uploaded,
  }));
}

// ── ONBOARDING WORKFLOWS ──

export async function fetchOnboardingWorkflows() {
  const { data, error } = await supabase
    .from('onboarding_workflows')
    .select('*, properties(slug), residents(slug)')
    .order('created_at');
  if (error) throw error;
  return (data || []).map(o => ({
    id: o.code, _uuid: o.id, propertyId: o.properties?.slug || '',
    residentId: o.residents?.slug || '', type: o.type, status: o.status,
    startDate: o.start_date, targetDate: o.target_date, steps: o.steps || {},
  }));
}

export async function insertOnboardingWorkflow(w) {
  const { data: prop } = await supabase.from('properties').select('id').eq('slug', w.propertyId || 'wharf').single();
  const { data: resident } = await supabase.from('residents').select('id').eq('slug', w.residentId).single();
  const code = `OB-${Date.now().toString(36)}`;
  const { data, error } = await supabase.from('onboarding_workflows').insert({
    code, property_id: prop?.id, resident_id: resident?.id,
    type: w.type, status: w.status || 'not-started',
    start_date: w.startDate, target_date: w.targetDate || null,
    steps: JSON.stringify(w.steps),
  }).select().single();
  if (error) throw error;
  return { ...w, id: code, _uuid: data.id };
}

export async function updateOnboardingWorkflow(code, changes) {
  const updateData = { updated_at: new Date().toISOString() };
  if (changes.status !== undefined) updateData.status = changes.status;
  if (changes.steps !== undefined) updateData.steps = JSON.stringify(changes.steps);
  const { error } = await supabase.from('onboarding_workflows').update(updateData).eq('code', code);
  if (error) throw error;
}

// ── RENT LEDGER (computed view) ──

export async function fetchRentLedger() {
  // The ledger has a row per resident per month since lease start, which passes
  // Supabase's 1,000-row limit per request once every tenant is loaded. Read it
  // in pages, or later rows silently go missing.
  const PAGE = 1000;
  const all = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from('rent_ledger')
      .select('*')
      .order('resident_id').order('month')
      .range(from, from + PAGE - 1);
    if (error) throw error;
    all.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  // Imported residents keep their real lease start but have no payment history
  // here, so months before rent_tracked_from are left out of the ledger; what
  // was owed by then is their starting balance. The column comes from
  // supabase/import-residents.sql; until that is run nothing is left out.
  const { data: tracked } = await supabase
    .from('residents').select('id, rent_tracked_from').not('rent_tracked_from', 'is', null);
  const trackedFrom = new Map((tracked || []).map(r => [r.id, r.rent_tracked_from]));
  const data = all.filter(r => !r.month || !(r.month < trackedFrom.get(r.resident_uuid)));
  return (data || []).map(r => ({
    _key: `${r.resident_id}-${r.month || 'current'}`,
    propertyId: r.property_id,
    residentId: r.resident_id,
    unit: r.unit,
    name: r.name,
    rentDue: Number(r.rent_due),
    tenantPortion: Number(r.tenant_portion),
    hapPayment: Number(r.hap_payment),
    tenantPaid: Number(r.tenant_paid),
    hapReceived: Number(r.hap_received),
    balance: Number(r.balance),
    status: r.status,
    month: r.month || monthPT(),
  }));
}

// ── IMPORT FROM SPREADSHEET ──
// Used only by the Import page. Rules live in importResidents.js.

export async function fetchImportSnapshot() {
  const get = async (table, columns) => {
    const { data, error } = await supabase.from(table).select(columns);
    if (error) throw error;
    return data || [];
  };
  // Without the column a resident cannot be imported safely, so say so up front.
  const { error: setupError } = await supabase.from('residents').select('rent_tracked_from').limit(1);
  const ready = !setupError;
  if (setupError && !/rent_tracked_from/.test(setupError.message || '')) throw setupError;
  const [properties, units, residents, leases, household] = await Promise.all([
    get('properties', 'id, name, street'),
    get('units', 'id, property_id, number'),
    get('residents', `id, unit_id, name, first_name, last_name, email, status, starting_balance${ready ? ', rent_tracked_from' : ''}`),
    get('leases', 'id, resident_id, status'),
    get('household_members', 'id, resident_id, name'),
  ]);
  return { ready, properties, units, residents, leases, household };
}

export const importWrites = {
  async addUnit(u, propertyUuid) {
    const { data, error } = await supabase.from('units').insert({
      property_id: propertyUuid, number: u.number, bedrooms: u.bedrooms, bathrooms: u.bathrooms,
      sqft: u.sqft, floor_plan: '', unit_type: u.unitType, is_rv: u.unitType === 'rv', ami_set_aside: u.ami,
    }).select('id').single();
    if (error) throw error;
    return data.id;
  },
  async addResident(r, propertyUuid, unitUuid) {
    const base = r.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'resident';
    const { data, error } = await supabase.from('residents').insert({
      slug: `${base}-${Math.random().toString(36).slice(2, 9)}`,
      property_id: propertyUuid, unit_id: unitUuid,
      name: r.name, first_name: r.firstName || r.name, last_name: r.lastName, business_name: r.business || null,
      phone: r.phone || null, email: r.email || null, preferred_channel: 'email', status: 'active',
      mailing_street: r.mailingStreet || null, mailing_city: r.mailingCity || null,
      mailing_state: r.mailingState || null, mailing_zip: r.mailingZip || null,
      move_in_date: r.moveIn, starting_balance: r.balance, rent_tracked_from: r.trackFrom,
    }).select('id').single();
    if (error) throw error;
    return data.id;
  },
  async addLease(l, residentUuid, unitUuid) {
    await insertLease(l, residentUuid, unitUuid);
  },
  async addHousehold(m, residentUuid) {
    await insertHouseholdMember({ ...m, residentId: residentUuid });
  },
  // Raise the property's unit count if it is now too low; never lower it.
  async updateUnitCount(propertyUuid) {
    const { count, error } = await supabase.from('units').select('id', { count: 'exact', head: true }).eq('property_id', propertyUuid);
    if (error) throw error;
    const { error: e2 } = await supabase.from('properties').update({ total_units: count }).eq('id', propertyUuid).lt('total_units', count);
    if (e2) throw e2;
  },
};

// ── DEPOSITS RECORDED FROM THE PAYMENT FORM ──
// A security deposit is not rent. It must land in tenant_deposits, or the
// rent_ledger view counts it as rent paid and the month reads over-collected.
export async function recordDeposit({ residentSlug, amount, method, dateCollected, depositType, note }) {
  const { data: resident } = await supabase
    .from('residents')
    .select('id, property_id')
    .eq('slug', residentSlug)
    .single();
  if (!resident) throw new Error('Resident not found');

  const { data, error } = await supabase.from('tenant_deposits').insert({
    resident_id: resident.id,
    property_id: resident.property_id,
    deposit_type: depositType || 'security',
    amount,
    date_collected: dateCollected || todayPT(),
    method: method || 'check',
    status: 'held',
    note: note || null,
    recorded_by: 'Admin',
  }).select().single();
  if (error) throw error;
  return data;
}

// ── RENT PAYMENTS ──

export async function fetchRentPayments(month) {
  let query = supabase
    .from('rent_payments')
    .select('*, residents(slug, name, units(number)), properties(slug)')
    .order('payment_date', { ascending: false });
  if (month) query = query.eq('month', month);
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map(p => ({
    id: p.id,
    residentId: p.residents?.slug,
    residentName: p.residents?.name,
    unit: p.residents?.units?.number,
    propertyId: p.properties?.slug,
    amount: Number(p.amount),
    method: p.method,
    paymentDate: p.payment_date,
    month: p.month,
    payType: p.pay_type || 'rent',
    note: p.note,
    recordedBy: p.recorded_by,
    createdAt: p.created_at,
  }));
}

export async function recordPayment({ residentSlug, amount, method, paymentDate, month, note, payType }) {
  // Look up resident UUID from slug
  const { data: resident } = await supabase
    .from('residents')
    .select('id, property_id')
    .eq('slug', residentSlug)
    .single();
  if (!resident) throw new Error('Resident not found');

  const { data, error } = await supabase.from('rent_payments').insert({
    resident_id: resident.id,
    property_id: resident.property_id,
    amount,
    method,
    payment_date: paymentDate,
    month: month || paymentDate?.slice(0, 7) || monthPT(),
    // Only 'rent' counts toward collections in rent_ledger. Late fees,
    // utilities and the like are money received but are not rent.
    pay_type: payType || 'rent',
    note: note || null,
    recorded_by: 'Admin',
  }).select().single();
  if (error) throw error;
  return data;
}

// ── EMAIL TEMPLATES ──

export async function fetchEmailTemplates() {
  const { data, error } = await supabase
    .from('email_templates')
    .select('*')
    .order('name');
  if (error) throw error;
  return data || [];
}

export async function updateEmailTemplate(id, changes) {
  const mapped = { updated_at: new Date().toISOString() };
  if (changes.subject !== undefined) mapped.subject = changes.subject;
  if (changes.bodyHtml !== undefined) mapped.body_html = changes.bodyHtml;
  if (changes.name !== undefined) mapped.name = changes.name;
  if (changes.description !== undefined) mapped.description = changes.description;
  const { error } = await supabase.from('email_templates').update(mapped).eq('id', id);
  if (error) throw error;
}

export async function insertEmailTemplate({ templateKey, name, subject, bodyHtml, description }) {
  const { data, error } = await supabase.from('email_templates').insert({
    template_key: templateKey,
    name,
    subject,
    body_html: bodyHtml,
    description: description || '',
  }).select().single();
  if (error) throw error;
  return data;
}

export async function deleteEmailTemplate(id) {
  const { error } = await supabase.from('email_templates').delete().eq('id', id);
  if (error) throw error;
}

// ── TENANT DEPOSITS ──

export async function fetchAllDeposits() {
  const { data, error } = await supabase
    .from('tenant_deposits')
    .select('*')
    .order('date_collected', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function fetchTenantDeposits(residentUuid) {
  const { data, error } = await supabase
    .from('tenant_deposits')
    .select('*')
    .eq('resident_id', residentUuid)
    .order('date_collected', { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function insertTenantDeposit({ residentId, propertyId, depositType, amount, dateCollected, method, note }) {
  const { data, error } = await supabase.from('tenant_deposits').insert({
    resident_id: residentId,
    property_id: propertyId,
    deposit_type: depositType || 'security',
    amount,
    date_collected: dateCollected || todayPT(),
    method: method || 'check',
    note: note || null,
  }).select().single();
  if (error) throw error;
  return data;
}

export async function updateTenantDeposit(id, changes) {
  const mapped = {};
  if (changes.status !== undefined) mapped.status = changes.status;
  if (changes.refundAmount !== undefined) mapped.refund_amount = changes.refundAmount;
  if (changes.refundDate !== undefined) mapped.refund_date = changes.refundDate;
  if (changes.deductions !== undefined) mapped.deductions = changes.deductions;
  if (changes.note !== undefined) mapped.note = changes.note;
  if (changes.amount !== undefined) mapped.amount = changes.amount;
  if (changes.depositType !== undefined) mapped.deposit_type = changes.depositType;
  if (changes.method !== undefined) mapped.method = changes.method;
  if (changes.dateCollected !== undefined) mapped.date_collected = changes.dateCollected;
  mapped.updated_at = new Date().toISOString();
  const { error } = await supabase.from('tenant_deposits').update(mapped).eq('id', id);
  if (error) throw error;
}

export async function deleteTenantDeposit(id) {
  const { error } = await supabase.from('tenant_deposits').delete().eq('id', id);
  if (error) throw error;
}

// ── HOUSEHOLD MEMBERS ──

// The household forms never asked adult or child, so is_adult is true on
// almost every row. Relationship and birth date are the reliable signals.
const CHILD_RELATIONSHIP = /child|son\b|daughter|minor|infant|baby|kid/i;
export function isChildMember(m) {
  if (m.is_adult === false) return true;
  if (m.date_of_birth) return (Date.now() - new Date(m.date_of_birth).getTime()) / 31557600000 < 18;
  return CHILD_RELATIONSHIP.test(m.relationship || '');
}

// Head counts only: which resident each household member belongs to and
// whether they are a child. No names leave the database for this.
export async function fetchHouseholdCounts() {
  const { data, error } = await supabase.from('household_members').select('resident_id, is_adult, relationship, date_of_birth');
  if (error) throw error;
  return (data || []).map(m => ({ resident_id: m.resident_id, is_adult: !isChildMember(m) }));
}

export async function fetchHouseholdMembers(residentUuid) {
  const { data, error } = await supabase
    .from('household_members')
    .select('*')
    .eq('resident_id', residentUuid)
    .order('created_at');
  if (error) throw error;
  return data || [];
}

export async function insertHouseholdMember(member) {
  const { data, error } = await supabase.from('household_members').insert({
    resident_id: member.residentId,
    name: member.name,
    relationship: member.relationship || 'Spouse',
    phone: member.phone || null,
    email: member.email || null,
    date_of_birth: member.dob || null,
    is_adult: member.isAdult ?? !isChildMember({ relationship: member.relationship, date_of_birth: member.dob || null }),
    notes: member.notes || null,
  }).select().single();
  if (error) throw error;
  return data;
}

export async function updateHouseholdMember(id, changes) {
  const mapped = {};
  if (changes.name !== undefined) mapped.name = changes.name;
  if (changes.relationship !== undefined) mapped.relationship = changes.relationship;
  if (changes.phone !== undefined) mapped.phone = changes.phone || null;
  if (changes.email !== undefined) mapped.email = changes.email || null;
  if (changes.dob !== undefined) mapped.date_of_birth = changes.dob || null;
  if (changes.isAdult !== undefined) mapped.is_adult = changes.isAdult;
  if (changes.notes !== undefined) mapped.notes = changes.notes || null;
  const { error } = await supabase.from('household_members').update(mapped).eq('id', id);
  if (error) throw error;
}

export async function deleteHouseholdMember(id) {
  const { error } = await supabase.from('household_members').delete().eq('id', id);
  if (error) throw error;
}

// ── STAFF MEMBERS ──

export async function fetchStaffMembers() {
  const { data, error } = await supabase
    .from('staff_members')
    .select('*, properties(name)')
    .order('name');
  if (error) throw error;
  return (data || []).map(s => ({
    id: s.id,
    name: s.name,
    role: s.role,
    email: s.email,
    phone: s.phone,
    propertyId: s.property_id,
    propertyName: s.properties?.name || null,
    active: s.active,
    notifyEmail: s.notify_email ?? true,
    notifySms: s.notify_sms ?? true,
  }));
}

export async function insertStaffMember(staff) {
  const { data, error } = await supabase.from('staff_members').insert({
    name: staff.name,
    role: staff.role || 'maintenance',
    email: staff.email || null,
    phone: staff.phone || null,
    property_id: staff.propertyId || null,
    active: true,
  }).select().single();
  if (error) throw error;
  return data;
}

export async function updateStaffMember(id, changes) {
  const mapped = {};
  if (changes.name !== undefined) mapped.name = changes.name;
  if (changes.role !== undefined) mapped.role = changes.role;
  if (changes.email !== undefined) mapped.email = changes.email;
  if (changes.phone !== undefined) mapped.phone = changes.phone;
  if (changes.propertyId !== undefined) mapped.property_id = changes.propertyId;
  if (changes.active !== undefined) mapped.active = changes.active;
  if (changes.notifyEmail !== undefined) mapped.notify_email = changes.notifyEmail;
  if (changes.notifySms !== undefined) mapped.notify_sms = changes.notifySms;
  const { error } = await supabase.from('staff_members').update(mapped).eq('id', id);
  if (error) throw error;
}

export async function deleteStaffMember(id) {
  const { error } = await supabase.from('staff_members').delete().eq('id', id);
  if (error) throw error;
}

// ── INCOME CERTIFICATIONS ──

export async function fetchIncomeCertifications(propertyFilter) {
  let q = supabase.from('income_certifications').select('*, residents(name, slug, units(number), properties(name, slug))').order('created_at', { ascending: false });
  const { data, error } = await q;
  if (error) throw error;
  return (data || []).map(mapIncomeCert);
}

// One shape for a certification everywhere in the app, whether it was just
// created or loaded from the list. Screens read residentId, certType, etc.
function mapIncomeCert(c) {
  return {
    id: c.id, residentId: c.resident_id,
    residentName: c.residents?.name, residentSlug: c.residents?.slug,
    unit: c.residents?.units?.number, propertyName: c.residents?.properties?.name, propertySlug: c.residents?.properties?.slug,
    certType: c.cert_type, effectiveDate: c.effective_date, status: c.status,
    stepsCompleted: c.steps_completed || {},
    householdSize: c.household_size, totalAnnualIncome: Number(c.total_annual_income || 0),
    totalAssetValue: Number(c.total_asset_value || 0), totalAssetIncome: Number(c.total_asset_income || 0),
    imputedAssetIncome: Number(c.imputed_asset_income || 0), incomeForDetermination: Number(c.income_for_determination || 0),
    amiPercentage: c.ami_percentage ? Number(c.ami_percentage) : null, amiCategory: c.ami_category, incomeEligible: c.income_eligible,
    tenantRent: Number(c.tenant_rent || 0), utilityAllowance: Number(c.utility_allowance || 0), grossRent: Number(c.gross_rent || 0),
    hapPayment: Number(c.hap_payment || 0), rentLimit: c.rent_limit ? Number(c.rent_limit) : null, rentCompliant: c.rent_compliant,
    programType: c.program_type, allStudentHousehold: c.all_student_household,
    residentSignature: c.resident_signature, residentSignedAt: c.resident_signed_at,
    adminSignature: c.admin_signature, adminSignedAt: c.admin_signed_at, adminSignerName: c.admin_signer_name,
    demographics: c.demographics, createdAt: c.created_at, updatedAt: c.updated_at,
    deadline: c.deadline || null,
    rejectionReason: c.rejection_reason || null,
    infoRequest: c.info_request || null,
    lastNotifiedAt: c.last_notified_at || null,
  };
}

export async function insertIncomeCertification(cert) {
  const { data, error } = await supabase.from('income_certifications').insert({
    resident_id: cert.residentId, cert_type: cert.certType || 'annual',
    effective_date: cert.effectiveDate || todayPT(),
    deadline: cert.deadline || null,
    status: cert.status || 'draft', steps_completed: cert.stepsCompleted || {},
  }).select('*, residents(name, slug, units(number), properties(name, slug))').single();
  if (error) throw error;
  return mapIncomeCert(data);
}

export async function updateIncomeCertification(id, changes) {
  const mapped = {};
  if (changes.status !== undefined) mapped.status = changes.status;
  if (changes.stepsCompleted !== undefined) mapped.steps_completed = changes.stepsCompleted;
  if (changes.householdSize !== undefined) mapped.household_size = changes.householdSize;
  if (changes.totalAnnualIncome !== undefined) mapped.total_annual_income = changes.totalAnnualIncome;
  if (changes.totalAssetValue !== undefined) mapped.total_asset_value = changes.totalAssetValue;
  if (changes.totalAssetIncome !== undefined) mapped.total_asset_income = changes.totalAssetIncome;
  if (changes.imputedAssetIncome !== undefined) mapped.imputed_asset_income = changes.imputedAssetIncome;
  if (changes.incomeForDetermination !== undefined) mapped.income_for_determination = changes.incomeForDetermination;
  if (changes.amiPercentage !== undefined) mapped.ami_percentage = changes.amiPercentage;
  if (changes.amiCategory !== undefined) mapped.ami_category = changes.amiCategory;
  if (changes.incomeEligible !== undefined) mapped.income_eligible = changes.incomeEligible;
  if (changes.tenantRent !== undefined) mapped.tenant_rent = changes.tenantRent;
  if (changes.utilityAllowance !== undefined) mapped.utility_allowance = changes.utilityAllowance;
  if (changes.grossRent !== undefined) mapped.gross_rent = changes.grossRent;
  if (changes.hapPayment !== undefined) mapped.hap_payment = changes.hapPayment;
  if (changes.rentLimit !== undefined) mapped.rent_limit = changes.rentLimit;
  if (changes.rentCompliant !== undefined) mapped.rent_compliant = changes.rentCompliant;
  if (changes.programType !== undefined) mapped.program_type = changes.programType;
  if (changes.allStudentHousehold !== undefined) mapped.all_student_household = changes.allStudentHousehold;
  if (changes.studentExemption !== undefined) mapped.student_exemption = changes.studentExemption;
  if (changes.residentSignature !== undefined) mapped.resident_signature = changes.residentSignature;
  if (changes.residentSignedAt !== undefined) mapped.resident_signed_at = changes.residentSignedAt;
  if (changes.adminSignature !== undefined) mapped.admin_signature = changes.adminSignature;
  if (changes.adminSignedAt !== undefined) mapped.admin_signed_at = changes.adminSignedAt;
  if (changes.adminSignerName !== undefined) mapped.admin_signer_name = changes.adminSignerName;
  if (changes.demographics !== undefined) mapped.demographics = changes.demographics;
  if (changes.deadline !== undefined) mapped.deadline = changes.deadline || null;
  if (changes.rejectionReason !== undefined) mapped.rejection_reason = changes.rejectionReason || null;
  if (changes.infoRequest !== undefined) mapped.info_request = changes.infoRequest || null;
  if (changes.lastNotifiedAt !== undefined) mapped.last_notified_at = changes.lastNotifiedAt || null;
  mapped.updated_at = new Date().toISOString();
  const { error } = await supabase.from('income_certifications').update(mapped).eq('id', id);
  if (error) throw error;
}

export async function fetchTICMembers(certId) {
  const { data, error } = await supabase.from('tic_household_members').select('*').eq('certification_id', certId).order('sort_order');
  if (error) throw error;
  return (data || []).map(m => ({ id: m.id, certId: m.certification_id, name: m.member_name, relationship: m.relationship, dob: m.date_of_birth, ssn4: m.ssn_last4, ftStudent: m.is_full_time_student, ptStudent: m.is_part_time_student, disabled: m.is_disabled, race: m.race_code, ethnicity: m.ethnicity_code, order: m.sort_order }));
}

export async function insertTICMember(member) {
  const { data, error } = await supabase.from('tic_household_members').insert({
    certification_id: member.certId, member_name: member.name, relationship: member.relationship || 'Head of Household',
    date_of_birth: member.dob || null, ssn_last4: member.ssn4 || null,
    is_full_time_student: member.ftStudent || false, is_part_time_student: member.ptStudent || false,
    is_disabled: member.disabled || false, sort_order: member.order || 0,
  }).select().single();
  if (error) throw error;
  return { ...data, id: data.id };
}

export async function updateTICMember(id, changes) {
  const mapped = {};
  if (changes.name !== undefined) mapped.member_name = changes.name;
  if (changes.relationship !== undefined) mapped.relationship = changes.relationship;
  if (changes.dob !== undefined) mapped.date_of_birth = changes.dob || null;
  if (changes.ssn4 !== undefined) mapped.ssn_last4 = changes.ssn4 || null;
  if (changes.ftStudent !== undefined) mapped.is_full_time_student = changes.ftStudent;
  if (changes.ptStudent !== undefined) mapped.is_part_time_student = changes.ptStudent;
  if (changes.disabled !== undefined) mapped.is_disabled = changes.disabled;
  if (changes.race !== undefined) mapped.race_code = changes.race;
  if (changes.ethnicity !== undefined) mapped.ethnicity_code = changes.ethnicity;
  if (changes.order !== undefined) mapped.sort_order = changes.order;
  const { error } = await supabase.from('tic_household_members').update(mapped).eq('id', id);
  if (error) throw error;
}

export async function deleteTICMember(id) {
  const { error } = await supabase.from('tic_household_members').delete().eq('id', id);
  if (error) throw error;
}

export async function fetchTICIncome(certId) {
  const { data, error } = await supabase.from('tic_income_entries').select('*').eq('certification_id', certId);
  if (error) throw error;
  return (data || []).map(e => ({ id: e.id, certId: e.certification_id, memberId: e.member_id, category: e.category, source: e.source_description, amount: Number(e.annual_amount || 0), verified: e.verified, docPath: e.verification_doc_path }));
}

export async function insertTICIncome(entry) {
  const { data, error } = await supabase.from('tic_income_entries').insert({
    certification_id: entry.certId, member_id: entry.memberId, category: entry.category,
    source_description: entry.source || '', annual_amount: entry.amount || 0,
    verified: entry.verified || false, verification_doc_path: entry.docPath || null,
  }).select().single();
  if (error) throw error;
  return data;
}

export async function updateTICIncome(id, changes) {
  const mapped = {};
  if (changes.amount !== undefined) mapped.annual_amount = changes.amount;
  if (changes.source !== undefined) mapped.source_description = changes.source;
  if (changes.verified !== undefined) mapped.verified = changes.verified;
  if (changes.docPath !== undefined) mapped.verification_doc_path = changes.docPath;
  const { error } = await supabase.from('tic_income_entries').update(mapped).eq('id', id);
  if (error) throw error;
}

export async function deleteTICIncome(id) {
  const { error } = await supabase.from('tic_income_entries').delete().eq('id', id);
  if (error) throw error;
}

export async function fetchTICAssets(certId) {
  const { data, error } = await supabase.from('tic_asset_entries').select('*').eq('certification_id', certId);
  if (error) throw error;
  return (data || []).map(e => ({ id: e.id, certId: e.certification_id, memberId: e.member_id, assetType: e.asset_type, description: e.description, isImputed: e.is_imputed, cashValue: Number(e.cash_value || 0), annualIncome: Number(e.annual_income || 0) }));
}

export async function insertTICAsset(entry) {
  const { data, error } = await supabase.from('tic_asset_entries').insert({
    certification_id: entry.certId, member_id: entry.memberId, asset_type: entry.assetType || 'savings',
    description: entry.description || '', is_imputed: entry.isImputed || false,
    cash_value: entry.cashValue || 0, annual_income: entry.annualIncome || 0,
  }).select().single();
  if (error) throw error;
  return data;
}

export async function updateTICAsset(id, updates) {
  const mapped = {};
  if (updates.assetType !== undefined) mapped.asset_type = updates.assetType;
  if (updates.description !== undefined) mapped.description = updates.description;
  if (updates.cashValue !== undefined) mapped.cash_value = updates.cashValue;
  if (updates.annualIncome !== undefined) mapped.annual_income = updates.annualIncome;
  if (updates.isImputed !== undefined) mapped.is_imputed = updates.isImputed;
  const { error } = await supabase.from('tic_asset_entries').update(mapped).eq('id', id);
  if (error) throw error;
}

export async function deleteTICAsset(id) {
  const { error } = await supabase.from('tic_asset_entries').delete().eq('id', id);
  if (error) throw error;
}

// HUD publishes each year's income limits in the spring, so for the first
// months of a year the newest table on file is last year's. Use the newest
// year that is not in the future, rather than a year written into the code.
async function latestLimitYear(table, county) {
  const { data, error } = await supabase.from(table).select('year')
    .eq('county', county).lte('year', yearPT()).order('year', { ascending: false }).limit(1);
  if (error) throw error;
  return data?.[0]?.year ?? null;
}

export async function fetchAMIReference(year, county) {
  county = county || 'Marin';
  year = year || await latestLimitYear('ami_reference', county);
  if (!year) return {};
  const { data, error } = await supabase.from('ami_reference').select('*').eq('year', year).eq('county', county);
  if (error) throw error;
  // Convert to lookup: { householdSize: { 30: limit, 50: limit, ... } }
  const lookup = {};
  for (const r of (data || [])) {
    lookup[r.household_size] = { 100: Number(r.ami_100), 80: Number(r.ami_80), 60: Number(r.ami_60), 50: Number(r.ami_50), 30: Number(r.ami_30) };
  }
  // Non-enumerable, so code that walks household sizes is unaffected.
  Object.defineProperty(lookup, 'year', { value: year, enumerable: false });
  return lookup;
}

export async function fetchRentLimits(year, county) {
  county = county || 'Marin';
  year = year || await latestLimitYear('ami_rent_limits', county);
  if (!year) return {};
  const { data, error } = await supabase.from('ami_rent_limits').select('*').eq('year', year).eq('county', county);
  if (error) throw error;
  // Convert to lookup: { amiPct: { bedrooms: limit } }
  const lookup = {};
  for (const r of (data || [])) {
    if (!lookup[r.ami_pct]) lookup[r.ami_pct] = {};
    lookup[r.ami_pct][r.bedrooms] = Number(r.rent_limit);
  }
  Object.defineProperty(lookup, 'year', { value: year, enumerable: false });
  return lookup;
}

// Read a File as a base64 string (browser side).
async function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result || "";
      // Strip the "data:...;base64," prefix
      const idx = typeof result === "string" ? result.indexOf("base64,") : -1;
      if (idx === -1) return reject(new Error("Could not read file as base64"));
      resolve(result.slice(idx + 7));
    };
    reader.onerror = () => reject(reader.error || new Error("FileReader failed"));
    reader.readAsDataURL(file);
  });
}

// Upload TIC verification document — encrypted at rest via /api/cert-upload-doc.
// File is sent base64-encoded over HTTPS to a Vercel function which encrypts
// with AES-256-GCM using a key in Vercel env (Supabase never sees plaintext).
export async function uploadTICDocument(file, certId) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Not signed in');
  const fileBase64 = await fileToBase64(file);
  const resp = await fetch('/api/cert-upload-doc', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({
      certId,
      fileName: file.name,
      contentType: file.type || 'application/octet-stream',
      fileBase64,
    }),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `Upload failed (${resp.status})`);
  }
  const { path } = await resp.json();
  return path;
}

// Build a URL that streams the decrypted document through /api/cert-download-doc.
// The browser must attach the user's bearer token, so this returns a function
// that performs the authenticated fetch and produces an object-URL for viewing.
export async function getTICDocumentUrl(path, opts = {}) {
  if (!path) return null;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Not signed in');
  const params = new URLSearchParams({ path });
  if (opts.contentType) params.set('ct', opts.contentType);
  if (opts.fileName) params.set('name', opts.fileName);
  const resp = await fetch(`/api/cert-download-doc?${params.toString()}`, {
    headers: { 'Authorization': `Bearer ${session.access_token}` },
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error || `Download failed (${resp.status})`);
  }
  const blob = await resp.blob();
  return URL.createObjectURL(blob);
}

// ── ADMIN NOTES ──

// ── EMERGENCY CONTACTS ──
// Table and access rules: supabase/emergency-contacts.sql. A resident sees
// only their own; staff see all. Returned grouped by resident uuid.
const emergencyContactsMissing = (e) => e && (e.code === 'PGRST205' || e.code === '42P01');
const shapeEmergencyContact = (c) => ({ id: c.id, name: c.name, relationship: c.relationship || '', phone: c.phone, email: c.email || '' });

export async function fetchEmergencyContacts() {
  const { data, error } = await supabase.from('emergency_contacts').select('*').order('created_at');
  if (error) {
    if (emergencyContactsMissing(error)) return {}; // table not created yet
    throw error;
  }
  const grouped = {};
  for (const c of (data || [])) (grouped[c.resident_id] = grouped[c.resident_id] || []).push(shapeEmergencyContact(c));
  return grouped;
}

// Insert when `contact.id` is absent, otherwise update. Returns the saved row.
export async function saveEmergencyContact(residentUuid, contact) {
  if (!residentUuid) throw new Error('No resident record is linked to this login.');
  const fields = {
    name: (contact.name || '').trim(),
    relationship: (contact.relationship || '').trim() || null,
    phone: (contact.phone || '').trim(),
    email: (contact.email || '').trim() || null,
  };
  const query = contact.id
    ? supabase.from('emergency_contacts').update({ ...fields, updated_at: new Date().toISOString() }).eq('id', contact.id).select()
    : supabase.from('emergency_contacts').insert({ ...fields, resident_id: residentUuid }).select();
  const { data, error } = await query;
  if (error) {
    if (emergencyContactsMissing(error)) throw new Error('Emergency contacts are not set up yet: run supabase/emergency-contacts.sql.');
    throw error;
  }
  if (!data?.length) throw new Error('Your changes could not be saved. Please contact the office.');
  return shapeEmergencyContact(data[0]);
}

export async function deleteEmergencyContact(contactId) {
  const { data, error } = await supabase.from('emergency_contacts').delete().eq('id', contactId).select('id');
  if (error) throw error;
  if (!data?.length) throw new Error('That contact could not be removed. Please contact the office.');
}

export async function fetchAdminNotes() {
  const { data, error } = await supabase
    .from('admin_notes')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  // Group by resident_id
  const grouped = {};
  (data || []).forEach(n => {
    const rid = n.resident_id;
    if (!grouped[rid]) grouped[rid] = [];
    grouped[rid].push({ id: n.id, date: n.note_date, by: n.author, text: n.text });
  });
  return grouped;
}

export async function insertAdminNote(residentUuid, note) {
  const { data, error } = await supabase.from('admin_notes').insert({
    resident_id: residentUuid,
    author: note.by || 'Admin',
    note_date: note.date || todayPT(),
    text: note.text,
  }).select().single();
  if (error) throw error;
  return { id: data.id, date: data.note_date, by: data.author, text: data.text };
}

export async function deleteAdminNote(noteUuid) {
  const { error } = await supabase.from('admin_notes').delete().eq('id', noteUuid);
  if (error) throw error;
}

// ── INSPECTION CHECKLISTS ──

export async function fetchInspectionChecklists() {
  const { data, error } = await supabase
    .from('inspection_checklists')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data || []).map(c => ({
    id: c.code,
    _uuid: c.id,
    procedureId: c.procedure_id,
    procedure: c.procedure_name,
    unit: c.unit,
    inspector: c.inspector,
    date: c.inspection_date,
    responses: c.responses || {},
    overallResult: c.overall_result,
    completedAt: c.completed_at,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
  }));
}

export async function insertInspectionChecklist(checklist) {
  const code = `CL-${Date.now()}`;
  const { data, error } = await supabase.from('inspection_checklists').insert({
    code,
    procedure_id: checklist.procedureId,
    procedure_name: checklist.procedure,
    unit: checklist.unit,
    inspector: checklist.inspector,
    inspection_date: checklist.date,
    responses: checklist.responses || {},
    overall_result: checklist.overallResult || 'Complete',
    completed_at: new Date().toISOString(),
  }).select().single();
  if (error) throw error;
  return { id: code, _uuid: data.id, ...checklist };
}

export async function updateInspectionChecklist(uuid, changes) {
  const mapped = {};
  if (changes.responses !== undefined) mapped.responses = changes.responses;
  if (changes.overallResult !== undefined) mapped.overall_result = changes.overallResult;
  if (changes.inspector !== undefined) mapped.inspector = changes.inspector;
  if (changes.date !== undefined) mapped.inspection_date = changes.date;
  mapped.updated_at = new Date().toISOString();
  if (changes.overallResult) mapped.completed_at = new Date().toISOString();
  const { error } = await supabase.from('inspection_checklists').update(mapped).eq('id', uuid);
  if (error) throw error;
}
