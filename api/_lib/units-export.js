// The daily units file for the BCLT Financial Dashboard.
// The underscore folder keeps Vercel from deploying this as its own function.
//
// One row per unit: property, unit, type, beds, the AMI limit the unit is regulated at, its rent
// as a percent of AMI, and the household's percent of AMI. Nothing that names or locates a person
// goes in: no resident name, phone, email, income in dollars or rent in dollars. The rows are built
// from fields picked one by one below, so a new column on a table can't leak into the file.

const TYPES = { apartment: 'Apartment', house: 'House', sro: 'SRO', rv: 'RV', adu: 'ADU' };
const round1 = (n) => Math.round(n * 10) / 10;
const percent = (v) => {
  const m = /(\d+(\.\d+)?)/.exec(String(v ?? ''));
  return m ? Number(m[1]) : '';
};

// A rent as a percent of AMI: measured against the rent limit for that many bedrooms, scaled from
// whichever AMI tier the limits table has (a $1,500 rent against a $2,000 limit at 80% is 60%).
export function rentPercentOfAmi(rent, bedrooms, limits) {
  const rows = (limits || []).filter((l) => Number(l.bedrooms) === Number(bedrooms || 0) && Number(l.rent_limit) > 0);
  if (!rows.length || !(Number(rent) > 0)) return '';
  const top = rows.reduce((a, b) => (Number(b.ami_pct) > Number(a.ami_pct) ? b : a));
  return round1((Number(rent) * Number(top.ami_pct)) / Number(top.rent_limit));
}

// tables: { properties, units, residents (active), leases (active), certs (approved), limits (one year) }.
// Returns rows of plain values, header first.
export function buildUnitRows({ properties, units, residents, leases, certs, limits }) {
  const propertyName = new Map((properties || []).map((p) => [p.id, p.name]));
  const livesIn = new Map(); // unit id -> resident ids
  for (const r of residents || []) if (r.unit_id) livesIn.set(r.unit_id, [...(livesIn.get(r.unit_id) || []), r.id]);
  const newest = (list, field) => list.reduce((a, b) => (!a || String(b[field] || '') > String(a[field] || '') ? b : a), null);

  const rows = [['Property', 'Unit', 'Type', 'Beds', 'AMI limit %', 'Rent % of AMI', 'Household % of AMI']];
  const sorted = [...(units || [])].sort((a, b) =>
    String(propertyName.get(a.property_id) || '').localeCompare(String(propertyName.get(b.property_id) || ''))
    || String(a.number).localeCompare(String(b.number), undefined, { numeric: true }));
  for (const u of sorted) {
    const property = propertyName.get(u.property_id);
    if (!property) continue;
    const people = new Set(livesIn.get(u.id) || []);
    const lease = newest((leases || []).filter((l) => l.unit_id === u.id), 'start_date');
    const cert = newest((certs || []).filter((c) => people.has(c.resident_id) && c.ami_percentage !== null && c.ami_percentage !== undefined), 'effective_date');
    rows.push([
      property,
      String(u.number ?? ''),
      TYPES[String(u.unit_type || '').toLowerCase()] || '',
      u.bedrooms ?? '',
      percent(u.ami_set_aside),
      lease ? rentPercentOfAmi(lease.rent_amount, u.bedrooms, limits) : '',
      cert ? round1(Number(cert.ami_percentage)) : '',
    ]);
  }
  return rows;
}

const cell = (v) => {
  const s = String(v ?? '');
  // A leading = + - @ would be read as a formula by a spreadsheet; a quote in front keeps it text.
  const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

// The file itself: a three-line title the dashboard recognises, a blank line, then the rows.
export function unitsCsv(rows, date) {
  return [['BCLT HomeBase'], ['Units'], [`As of ${date}`], [], ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
