// Rules for the Import page: turn the spreadsheet into rows, check them against
// what HomeBase already holds, and list exactly what would be added.
// Pure (no network, no browser), so it can be tested on its own.
//
// The import only ever ADDS records. It never changes or deletes one. Running
// the same file twice adds nothing the second time, and re-running after a
// failure picks up where it stopped.

export const UNIT_SHEET = 'Units and tenants';
export const HOUSEHOLD_SHEET = 'Household members';

export const UNIT_COLUMNS = [
  ['property', 'Property'], ['unit', 'Unit number'], ['type', 'Unit type'],
  ['bedrooms', 'Bedrooms'], ['bathrooms', 'Bathrooms'], ['sqft', 'Square feet'], ['ami', 'AMI set-aside'],
  ['first', 'First name'], ['last', 'Last name'], ['business', 'Business name'],
  ['phone', 'Phone'], ['email', 'Email'],
  ['mailingStreet', 'Mailing street'], ['mailingCity', 'Mailing city'], ['mailingState', 'Mailing state'], ['mailingZip', 'Mailing zip'],
  ['moveIn', 'Move-in date'],
  ['leaseStart', 'Lease start'], ['leaseEnd', 'Lease end'], ['leaseType', 'Lease type'],
  ['rent', 'Total rent'], ['tenantPortion', 'Tenant portion'], ['hap', 'Housing authority portion'],
  ['balance', 'Starting balance'],
];
export const HOUSEHOLD_COLUMNS = [
  ['property', 'Property'], ['unit', 'Unit number'], ['first', 'First name'], ['last', 'Last name'],
  ['relationship', 'Relationship'], ['phone', 'Phone'], ['email', 'Email'], ['adult', 'Adult'],
];

const UNIT_TYPES = { apartment: 'apartment', house: 'house', sro: 'sro', rv: 'rv', commercial: 'commercial', 'commercial space': 'commercial' };
const AMI = ['30%', '40%', '50%', '60%', '70%', '80%', '100%', '120%', 'Market'];

const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const key = (v) => text(v).toLowerCase();
// "Unit 3", "#3" and "3" are the same unit; "6 Wharf LLC" is not "6 Wharf".
const unitKey = (v) => key(v).replace(/^(unit|apt\.?|#)\s*#?\s*/, '');
const propKey = (v) => key(v).replace(/[.,]/g, '').replace(/\b(road)\b/g, 'rd').replace(/\b(avenue)\b/g, 'ave').replace(/\b(street)\b/g, 'st').replace(/\b(lane)\b/g, 'ln');

const pad = (n) => String(n).padStart(2, '0');
export function parseDate(v, dateOffset = 0) {
  if (text(v) === '') return { value: null };
  let y, m, d;
  if (typeof v === 'number') {
    if (v < 1 || v > 100000) return { error: true };
    const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(v + dateOffset) * 86400000);
    [y, m, d] = [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
  } else {
    const s = text(v);
    let x = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:T.*)?$/.exec(s);
    if (x) [y, m, d] = [+x[1], +x[2], +x[3]];
    else {
      x = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})$/.exec(s);
      if (!x) return { error: true };
      [y, m, d] = [x[3].length === 2 ? 2000 + +x[3] : +x[3], +x[1], +x[2]];
    }
  }
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d || y < 1950 || y > 2100) return { error: true };
  return { value: `${y}-${pad(m)}-${pad(d)}` };
}

export function parseMoney(v) {
  if (text(v) === '') return { value: null };
  if (typeof v === 'number') return { value: Math.round(v * 100) / 100 };
  let s = text(v).replace(/[$,\s]/g, '');
  if (/^\(.*\)$/.test(s)) s = '-' + s.slice(1, -1);
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(s)) return { error: true };
  return { value: Math.round(Number(s) * 100) / 100 };
}

const parseWhole = (v) => {
  if (text(v) === '') return { value: null };
  const n = typeof v === 'number' ? v : Number(text(v).replace(/,/g, ''));
  return Number.isInteger(n) && n >= 0 ? { value: n } : { error: true };
};

function parseAmi(v) {
  const s = text(v);
  if (!s) return { value: null };
  if (key(s) === 'market') return { value: 'Market' };
  let n = Number(s.replace('%', ''));
  if (n <= 2 && !s.includes('%')) n = Math.round(n * 100);
  const label = `${n}%`;
  return AMI.includes(label) ? { value: label } : { error: true };
}

// Find the header row by its labels, so a title row above it does no harm.
function readSheet(sheet, columns, required) {
  if (!sheet) return null;
  const wanted = columns.map(([k, label]) => [k, key(label)]);
  for (let h = 0; h < Math.min(sheet.rows.length, 10); h++) {
    const header = Array.from(sheet.rows[h] || [], c => key(c).replace(/\s*\*$/, ''));
    const at = Object.fromEntries(wanted.map(([k, label]) => [k, header.indexOf(label)]));
    if (!required.every(k => at[k] >= 0)) continue;
    const missing = columns.filter(([k]) => at[k] < 0).map(([, label]) => label);
    const rows = [];
    for (let i = h + 1; i < sheet.rows.length; i++) {
      const cells = sheet.rows[i] || [];
      const row = { line: i + 1 };
      for (const [k] of wanted) row[k] = at[k] >= 0 ? (cells[at[k]] ?? '') : '';
      if (wanted.some(([k]) => text(row[k]) !== '')) rows.push(row);
    }
    return { rows, missing, dateOffset: sheet.dateOffset || 0 };
  }
  return { error: true };
}

export function parseWorkbook(sheets) {
  const find = (name) => sheets[Object.keys(sheets).find(k => key(k) === key(name))];
  const units = readSheet(find(UNIT_SHEET), UNIT_COLUMNS, ['property', 'unit']);
  if (!units || units.error) throw new Error(`This file has no "${UNIT_SHEET}" tab with the expected column headings. Start from the blank spreadsheet on this page.`);
  const household = readSheet(find(HOUSEHOLD_SHEET), HOUSEHOLD_COLUMNS, ['property', 'unit']);
  if (household?.error) throw new Error(`The "${HOUSEHOLD_SHEET}" tab is missing its column headings. Start from the blank spreadsheet on this page.`);
  const missing = [...units.missing, ...(household?.missing || []).map(m => `${m} (${HOUSEHOLD_SHEET})`)];
  return { units: units.rows, household: household?.rows || [], dateOffset: units.dateOffset, missing };
}

const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

// snapshot: { properties, units, residents, leases, household } as raw rows.
// trackFrom: YYYY-MM, the first month HomeBase should expect rent for.
export function buildPlan(parsed, snapshot, { today, trackFrom }) {
  const propIndex = new Map();
  for (const p of snapshot.properties) {
    for (const k of new Set([propKey(p.name), propKey(p.street)])) {
      if (k) propIndex.set(k, propIndex.has(k) && propIndex.get(k) !== p ? null : p);
    }
  }
  // An exact property name always wins over another property's street address.
  for (const p of snapshot.properties) propIndex.set(propKey(p.name), p);

  const fullName = (r) => [r.first_name, r.last_name].filter(Boolean).join(' ') || r.name || '';
  const isActive = (r) => (r.status || 'active') !== 'inactive';
  const emails = new Map(snapshot.residents.filter(r => isActive(r) && r.email).map(r => [key(r.email), r]));
  const seenUnits = new Map();
  const seenEmails = new Map();
  const byUnit = new Map();
  const { dateOffset } = parsed;

  const locate = (raw, errors) => {
    const unit = text(raw.unit);
    if (!text(raw.property)) { errors.push('Property is blank'); return {}; }
    if (!unitKey(unit)) errors.push('Unit number is blank');
    const property = propIndex.get(propKey(raw.property));
    if (!property) errors.push(property === null ? 'More than one property matches this name' : 'No property with this name in HomeBase');
    return { property, unit, id: property ? `${property.id}|${unitKey(unit)}` : null };
  };

  const rows = parsed.units.map(raw => {
    const errors = [], warnings = [];
    const take = (res, label, hint) => { if (res.error) errors.push(`${label} ${hint}`); return res.value ?? null; };
    const { property, unit, id } = locate(raw, errors);

    const typeText = key(raw.type);
    const type = typeText ? UNIT_TYPES[typeText] : 'apartment';
    if (!type) errors.push('Unit type must be Apartment, House, SRO, RV or Commercial');
    const bedrooms = take(parseWhole(raw.bedrooms), 'Bedrooms', 'must be a whole number');
    const bathrooms = take(parseWhole(raw.bathrooms), 'Bathrooms', 'must be a whole number (HomeBase does not store halves)');
    const sqft = take(parseWhole(raw.sqft), 'Square feet', 'must be a whole number');
    const ami = take(parseAmi(raw.ami), 'AMI set-aside', `must be one of ${AMI.join(', ')}`);

    const dateHint = 'is not a date HomeBase can read (use month/day/year)';
    const moveIn = take(parseDate(raw.moveIn, dateOffset), 'Move-in date', dateHint);
    const leaseStart = take(parseDate(raw.leaseStart, dateOffset), 'Lease start', dateHint);
    let leaseEnd = take(parseDate(raw.leaseEnd, dateOffset), 'Lease end', dateHint);
    const rent = take(parseMoney(raw.rent), 'Total rent', 'is not an amount');
    let tenantPortion = take(parseMoney(raw.tenantPortion), 'Tenant portion', 'is not an amount');
    let hap = take(parseMoney(raw.hap), 'Housing authority portion', 'is not an amount');
    const balance = take(parseMoney(raw.balance), 'Starting balance', 'is not an amount') || 0;

    const first = text(raw.first), last = text(raw.last), business = text(raw.business);
    const name = [first, last].filter(Boolean).join(' ') || business;
    const email = text(raw.email).toLowerCase();
    if (email && !validEmail(email)) errors.push('Email address is not valid');

    if (id) {
      if (seenUnits.has(id)) errors.push(`Same unit as row ${seenUnits.get(id)}. Put other people in the household on the "${HOUSEHOLD_SHEET}" tab`);
      else seenUnits.set(id, raw.line);
    }
    const existingUnit = property && snapshot.units.find(u => u.property_id === property.id && unitKey(u.number) === unitKey(unit));

    const hasLease = rent !== null || leaseStart !== null;
    const tenantDetails = email || text(raw.phone) || moveIn || leaseEnd || hasLease || text(raw.leaseType) || tenantPortion !== null || hap !== null || balance;
    let resident = null, existingResident = null, lease = null;

    if (!name && tenantDetails) errors.push('There are tenant or lease details but no tenant name');
    if (name) {
      const inUnit = existingUnit ? snapshot.residents.filter(r => r.unit_id === existingUnit.id) : [];
      const active = inUnit.filter(isActive);
      existingResident = active.find(r => key(fullName(r)) === key(name) || key(r.name) === key(name)) || null;
      if (!existingResident && active.length) errors.push('HomeBase already has a different active resident in this unit');
      if (!existingResident && !active.length) {
        if (inUnit.some(r => key(fullName(r)) === key(name))) warnings.push('HomeBase has an inactive record for this person in this unit. A new active record will be added');
        if (snapshot.residents.some(r => isActive(r) && r.unit_id !== existingUnit?.id && key(fullName(r)) === key(name))) warnings.push('An active resident with this name is already in another unit');
        if (email) {
          if (emails.has(email)) errors.push('This email already belongs to another active resident');
          else if (seenEmails.has(email)) errors.push(`Same email as row ${seenEmails.get(email)}. Each resident needs their own to sign in`);
          else seenEmails.set(email, raw.line);
        } else warnings.push('No email, so this tenant cannot be invited to the portal');
      }

      if (rent !== null && rent < 0) errors.push('Total rent cannot be negative');
      if (rent !== null && !leaseStart && !errors.some(e => e.startsWith('Lease start'))) errors.push('Lease start is needed when there is a rent amount');
      if (leaseStart && rent === null && !errors.some(e => e.startsWith('Total rent'))) errors.push('Total rent is needed when there is a lease start');
      if (rent === null && (tenantPortion !== null || hap !== null || leaseEnd) && !leaseStart) errors.push('Total rent and lease start are needed for the lease');
      if (rent !== null) {
        if (tenantPortion === null && hap === null) { tenantPortion = rent; hap = 0; }
        else if (tenantPortion === null) tenantPortion = Math.round((rent - hap) * 100) / 100;
        else if (hap === null) hap = Math.round((rent - tenantPortion) * 100) / 100;
        if (tenantPortion < 0 || hap < 0) errors.push('A rent portion is more than the total rent');
        else if (Math.round((tenantPortion + hap) * 100) !== Math.round(rent * 100)) errors.push('Tenant and housing authority portions do not add up to the total rent');
      }
      const lt = key(raw.leaseType).replace(/[\s-]+/g, '-');
      const leaseType = !lt ? (leaseEnd || !hasLease ? 'fixed' : 'month-to-month') : ({ fixed: 'fixed', 'fixed-term': 'fixed', 'month-to-month': 'month-to-month' })[lt];
      if (!leaseType) errors.push('Lease type must be Fixed or Month-to-month');
      if (leaseStart && leaseEnd && leaseEnd < leaseStart) errors.push('Lease end is before lease start');
      if (leaseType === 'month-to-month' && leaseEnd) { warnings.push('Month-to-month, so the lease end date will be left out'); leaseEnd = null; }
      if (leaseType === 'fixed' && hasLease && !leaseEnd) warnings.push('Fixed lease with no end date');
      if (leaseEnd && leaseEnd < today) warnings.push('The lease end date has passed');
      if (!hasLease) warnings.push('No lease details, so rent will not be tracked');

      if (!existingResident) {
        resident = { firstName: first, lastName: last, name, business, phone: text(raw.phone), email, mailingStreet: text(raw.mailingStreet), mailingCity: text(raw.mailingCity), mailingState: text(raw.mailingState), mailingZip: text(raw.mailingZip), moveIn: moveIn || leaseStart, balance, trackFrom };
      } else if (balance && Number(existingResident.starting_balance || 0) !== balance) {
        warnings.push('This resident is already in HomeBase, so the starting balance here will not be applied');
      }
      const hasActiveLease = existingResident && snapshot.leases.some(l => l.resident_id === existingResident.id && l.status === 'active');
      if (hasLease && !hasActiveLease) lease = { startDate: leaseStart, endDate: leaseEnd, leaseType, rentAmount: rent, tenantPortion, hapPayment: hap };
      if (lease && existingResident && !existingResident.rent_tracked_from && leaseStart && leaseStart.slice(0, 7) < trackFrom) {
        warnings.push('Adding a lease to a resident already in HomeBase: rent will be expected from the lease start');
      }
    }
    if (type === 'commercial' && !business && name) warnings.push('Commercial unit with no business name');

    const row = {
      line: raw.line, property, propertyName: property?.name || text(raw.property), unit, name, errors, warnings,
      existingUnit: existingUnit || null, existingResident, lease, resident,
      newUnit: existingUnit ? null : { number: unit, unitType: type, bedrooms: bedrooms ?? (type === 'commercial' ? 0 : 1), bathrooms: bathrooms ?? 1, sqft: sqft ?? 0, ami },
      household: [],
    };
    if (!existingUnit && type !== 'commercial' && bedrooms === null && !errors.length) warnings.push('Bedrooms is blank, so 1 will be used');
    if (id && !byUnit.has(id)) byUnit.set(id, row);
    return row;
  });

  const household = parsed.household.map(raw => {
    const errors = [], warnings = [];
    const { property, unit, id } = locate(raw, errors);
    const name = [text(raw.first), text(raw.last)].filter(Boolean).join(' ');
    if (!name) errors.push('Name is blank');
    const email = text(raw.email).toLowerCase();
    if (email && !validEmail(email)) errors.push('Email address is not valid');
    const adultText = key(raw.adult);
    const isAdult = ['', 'yes', 'y', 'true', '1', 'adult'].includes(adultText) ? true : ['no', 'n', 'false', '0', 'child', 'minor'].includes(adultText) ? false : null;
    if (isAdult === null) errors.push('Adult must be Yes or No');
    const parent = id && byUnit.get(id);
    let existingResident = parent?.existingResident || null;
    if (id && !parent) {
      const u = snapshot.units.find(x => x.property_id === property.id && unitKey(x.number) === unitKey(unit));
      const active = u ? snapshot.residents.filter(r => r.unit_id === u.id && isActive(r)) : [];
      if (active.length === 1) existingResident = active[0];
      else if (active.length > 1) errors.push('This unit has more than one active resident in HomeBase');
    }
    if (id && !existingResident && !parent?.resident && !errors.length) errors.push('No tenant for this unit in HomeBase or on the first tab');
    const headName = existingResident ? fullName(existingResident) : parent?.name;
    const already = (existingResident && snapshot.household.some(h => h.resident_id === existingResident.id && key(h.name) === key(name)))
      || (name && headName && key(headName) === key(name));
    const member = { name, relationship: text(raw.relationship) || 'Other', phone: text(raw.phone), email, isAdult };
    const row = { line: raw.line, propertyName: property?.name || text(raw.property), unit, name, errors, warnings, already, member, existingResident, parent: parent || null };
    if (!errors.length && !already) {
      if (parent && parent.household.some(h => key(h.name) === key(name))) row.already = true;
      else if (parent) parent.household.push(member);
    }
    return row;
  });
  // A household member cannot be added if their tenant's row has a problem.
  for (const h of household) if (h.parent?.errors.length && !h.errors.length && !h.already) h.errors.push(`Fix row ${h.parent.line} on the first tab first`);

  const toAdd = household.filter(h => !h.errors.length && !h.already);
  const summary = {
    units: rows.filter(r => r.newUnit).length,
    residents: rows.filter(r => r.resident).length,
    leases: rows.filter(r => r.lease).length,
    household: toAdd.length,
    unchanged: rows.filter(r => !r.errors.length && !r.newUnit && !r.resident && !r.lease).length,
    errors: rows.filter(r => r.errors.length).length + household.filter(h => h.errors.length).length,
    warnings: rows.filter(r => r.warnings.length).length,
  };
  summary.total = summary.units + summary.residents + summary.leases + summary.household;
  return { rows, household, summary };
}

// Two plans that would write the same records have the same fingerprint.
export const planFingerprint = (plan) => JSON.stringify([
  plan.rows.map(r => [r.line, r.existingUnit?.id, r.existingResident?.id, r.newUnit, r.resident, r.lease, r.errors]),
  plan.household.map(h => [h.line, h.already, h.member, h.existingResident?.id, h.errors]),
]);

// Carries out a plan. `db` supplies the writes, so this can be tested offline.
export async function runPlan(plan, db, onProgress = () => {}) {
  if (plan.summary.errors) throw new Error('Fix the rows marked with a problem first');
  const done = { units: 0, residents: 0, leases: 0, household: 0 };
  const unitProps = new Set();
  let where = '';
  try {
    for (const row of plan.rows) {
      where = `row ${row.line} (${row.propertyName}, unit ${row.unit})`;
      let unitId = row.existingUnit?.id;
      if (row.newUnit) { unitId = await db.addUnit(row.newUnit, row.property.id); unitProps.add(row.property.id); done.units++; onProgress(done); }
      let residentId = row.existingResident?.id;
      if (row.resident) { residentId = await db.addResident(row.resident, row.property.id, unitId); done.residents++; onProgress(done); }
      if (row.lease) { await db.addLease(row.lease, residentId, unitId); done.leases++; onProgress(done); }
      for (const m of row.household) { await db.addHousehold(m, residentId); done.household++; onProgress(done); }
    }
    for (const h of plan.household) {
      if (h.already || h.parent) continue;
      where = `row ${h.line} on the household tab`;
      await db.addHousehold(h.member, h.existingResident.id); done.household++; onProgress(done);
    }
    where = 'updating unit counts';
    for (const id of unitProps) await db.updateUnitCount(id);
  } catch (err) {
    const e = new Error(err.message || 'The import stopped');
    e.where = where; e.done = done;
    throw e;
  }
  return done;
}
