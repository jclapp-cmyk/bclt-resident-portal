// Design preview: made-up data for looking at screens locally without signing
// in. Loaded only from the dev server (`?design=admin|maintenance|resident`);
// the production build never includes it. Every name and number is invented.

const month = (offset = 0) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + offset);
  return d.toISOString().slice(0, 7);
};
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString();

export const properties = [
  { id: "mesa-commons", _uuid: "p1", name: "Mesa Commons", address: "12 Mesa Rd, Bolinas, CA, 94924", street: "12 Mesa Rd", city: "Bolinas", state: "CA", zip: "94924", type: "Multifamily", yearBuilt: 1978, lastRenovation: 2019, totalUnits: 6, unitBreakdown: "4 × 2BR, 2 × 1BR", totalSF: 5400, manager: "Sam Rivera", managerPhone: "(415) 555-0142", managerEmail: "manager@example.org", officeHours: "Tue & Thu 9–1", documents: [], appliances: [], finishes: [], stripeAccountId: null, stripeOnboarded: false },
  { id: "lagoon-cottages", _uuid: "p2", name: "Lagoon Cottages", address: "40 Wharf Rd, Bolinas, CA, 94924", street: "40 Wharf Rd", city: "Bolinas", state: "CA", zip: "94924", type: "Cottages", yearBuilt: 1952, lastRenovation: 2021, totalUnits: 4, unitBreakdown: "4 × 1BR", totalSF: 2600, manager: "Sam Rivera", managerPhone: "(415) 555-0142", managerEmail: "manager@example.org", officeHours: "Tue & Thu 9–1", documents: [], appliances: [], finishes: [], stripeAccountId: "acct_preview", stripeOnboarded: true },
];

const residentRows = [
  ["maya-chen", "Maya", "Chen", "mesa-commons", "1A", 2, 1850, 650, 1200],
  ["luis-ortega", "Luis", "Ortega", "mesa-commons", "1B", 2, 1850, 1850, 0],
  ["ruth-adler", "Ruth", "Adler", "mesa-commons", "2A", 1, 1400, 420, 980],
  ["dev-patel", "Dev", "Patel", "mesa-commons", "2B", 2, 1850, 1850, 0],
  ["nora-quinn", "Nora", "Quinn", "lagoon-cottages", "C1", 1, 1500, 1500, 0],
  ["eli-brooks", "Eli", "Brooks", "lagoon-cottages", "C2", 1, 1500, 510, 990],
  ["ana-silva", "Ana", "Silva", "lagoon-cottages", "C3", 1, 1500, 1500, 0],
];

export const residents = residentRows.map(([slug, first, last, prop, unit, beds], i) => ({
  id: slug, _uuid: `r${i}`, propertyId: prop, name: `${first} ${last}`, firstName: first, lastName: last,
  unit, unitId: `u${i}`, unitAmiSetAside: i % 2 ? "60%" : "80%", unitBedrooms: beds, unitType: "apartment",
  phone: `(415) 555-01${String(10 + i)}`, email: `${first.toLowerCase()}@example.com`, preferredChannel: "email",
  status: "active", mailingStreet: "", mailingCity: "", mailingState: "", mailingZip: "", mailingAddress: "",
  businessName: "", startingBalance: i === 2 ? 240 : 0,
}));

export const residentsExtended = Object.fromEntries(residentRows.map(([slug, , , prop, unit, beds, rent, tenant, hap], i) => [slug, {
  propertyId: prop, unit, leaseStart: `202${3 + (i % 3)}-0${(i % 8) + 1}-01`, leaseEnd: null, leaseType: "month-to-month",
  rentAmount: rent, tenantPortion: tenant, hapPayment: hap, bedrooms: beds, moveIn: `202${3 + (i % 3)}-0${(i % 8) + 1}-01`, status: "active",
}]));

export const allUnits = residentRows.map(([, , , prop, unit, beds], i) => ({
  _uuid: `u${i}`, number: unit, propertyId: prop, propertyName: properties.find(p => p.id === prop).name,
  bedrooms: beds, bathrooms: 1, sqft: beds === 2 ? 900 : 650, is_rv: false, unit_type: "apartment", amiSetAside: i % 2 ? "60%" : "80%",
}));

// Units as the units table returns them, including vacant ones, keyed by
// property uuid, so the property page has something to list.
const vacant = [["mesa-commons", "3A", 2, "apartment"], ["mesa-commons", "3B", 0, "sro"], ["lagoon-cottages", "C4", 1, "house"]];
export const unitsByProperty = Object.fromEntries(properties.map(p => [p._uuid, [
  ...allUnits.filter(u => u.propertyId === p.id).map(u => ({ id: u._uuid, _uuid: u._uuid, number: u.number, bedrooms: u.bedrooms, bathrooms: u.bathrooms, sqft: u.sqft, ami_set_aside: u.amiSetAside, unit_type: u.unit_type, is_rv: false })),
  ...vacant.filter(v => v[0] === p.id).map(([, number, bedrooms, unit_type]) => ({ id: `v-${number}`, _uuid: `v-${number}`, number, bedrooms, bathrooms: 1, sqft: 600, ami_set_aside: "60%", unit_type, is_rv: false })),
]]));

// Inspections: one scheduled, one part-way through, two finished.
const insp = (i, n, extra) => ({
  id: `UI-demo${n}`, unitId: allUnits[i]._uuid, unit: allUnits[i].number, propertyId: allUnits[i].propertyId,
  residentId: residents[i]._uuid, timeWindow: "", inspector: "Sam Rivera", score: null, failedItems: [], notes: "",
  responses: null, signoff: null, ...extra,
});
export const unitInspections = [
  insp(0, 1, { type: "annual", category: "Annual", date: "2099-01-12", timeWindow: "9am–12pm", result: "Scheduled", notifiedAt: "2026-12-20T18:00:00Z" }),
  insp(1, 2, { type: "move_in", category: "Move-In", date: "2026-12-22", result: "In progress",
    responses: { answers: { "living.door": { value: "Good" }, "living.walls": { value: "Fair", notes: "Scuffs by the door" }, "living.floor": { value: "Good" } } } }),
  insp(2, 3, { type: "annual", category: "Annual", date: "2026-11-04", result: "Fail", score: "29/29",
    failedItems: ["Kitchen: Sink, faucet and drain: no leaks", "Care of the home: Walkways and exits not blocked by belongings"],
    responses: { answers: { "safety.smoke": { value: "OK" }, "kitchen.sink": { value: "Repair", notes: "Slow drip under the sink" }, "care.paths": { value: "Resident", notes: "Boxes in front of the bedroom window" } } },
    signoff: { inspector: "Sam Rivera", residentPresent: "Yes", residentName: "", comments: "Home is well kept.", signedAt: "2026-11-04T19:00:00Z" } }),
  insp(3, 4, { type: null, category: "Pest", date: "2025-09-15", result: "Pass", notes: "No activity found.", residentId: null }),
];

export const rentLedger = residentRows.flatMap(([slug, first, last, prop, unit, , rent, tenant, hap], i) =>
  [-2, -1, 0].map(off => {
    const short = off === 0 && i === 2 ? 200 : 0;
    const tenantPaid = off === 0 && i === 5 ? 0 : tenant - short;
    return {
      _key: `r${i}-${month(off)}`, propertyId: prop, residentId: slug, unit, name: `${first} ${last}`,
      rentDue: rent, tenantPortion: tenant, hapPayment: hap, tenantPaid, hapReceived: hap,
      balance: tenant - tenantPaid, status: tenantPaid >= tenant ? "paid" : tenantPaid > 0 ? "partial" : "unpaid", month: month(off),
    };
  })
);

export const rentPayments = rentLedger.filter(l => l.tenantPaid > 0).map((l, i) => ({
  id: `pay${i}`, residentId: l.residentId, amount: l.tenantPaid, method: i % 3 ? "ach" : "check",
  paymentDate: `${l.month}-0${(i % 6) + 1}`, month: l.month, payType: "rent", note: "",
}));

export const maintenance = [
  { id: "MR-1042", unit: "1A", propertyId: "mesa-commons", residentSlug: "maya-chen", residentName: "Maya Chen", category: "Plumbing", priority: "urgent", status: "in-progress", description: "Kitchen sink drains slowly and backs up when the dishwasher runs.", submitted: daysAgo(3).slice(0, 10), assignedTo: "Jordan Lee" },
  { id: "MR-1041", unit: "C2", propertyId: "lagoon-cottages", residentSlug: "eli-brooks", residentName: "Eli Brooks", category: "Electrical", priority: "routine", status: "new", description: "Porch light flickers at night.", submitted: daysAgo(4).slice(0, 10) },
  { id: "MR-1040", unit: "2A", propertyId: "mesa-commons", residentSlug: "ruth-adler", residentName: "Ruth Adler", category: "Appliance", priority: "critical", status: "todo", description: "Refrigerator stopped cooling overnight.", submitted: daysAgo(5).slice(0, 10), assignedTo: "Jordan Lee" },
  { id: "MR-1038", unit: "C3", propertyId: "lagoon-cottages", residentSlug: "ana-silva", residentName: "Ana Silva", category: "General", priority: "low", status: "needs-info", description: "Bedroom window is hard to open.", submitted: daysAgo(9).slice(0, 10) },
  { id: "MR-1035", unit: "1B", propertyId: "mesa-commons", residentSlug: "luis-ortega", residentName: "Luis Ortega", category: "Heating", priority: "routine", status: "done", description: "Wall heater makes a clicking noise.", submitted: daysAgo(16).slice(0, 10), completedDate: daysAgo(11).slice(0, 10), assignedTo: "Jordan Lee" },
  { id: "MR-1031", unit: "C1", propertyId: "lagoon-cottages", residentSlug: "nora-quinn", residentName: "Nora Quinn", category: "Plumbing", priority: "routine", status: "done", description: "Shower head leaking.", submitted: daysAgo(24).slice(0, 10), completedDate: daysAgo(20).slice(0, 10), assignedTo: "Coast Plumbing" },
].map((m, i) => ({ _uuid: `m${i}`, requesterName: "", source: "resident", vendorId: null, queuePos: null, projectedComplete: null, completedDate: null, convertedAt: null, rejectionReason: null, notes: [], photos: [], ...m }));

export const vendors = [
  { id: "v1", company: "Coast Plumbing", contact: "Pat Moreno", phone: "(415) 555-0190", email: "pat@example.com", trade: "Plumbing", license: "C-36 100200", licenseExp: "2027-04-30", insured: true, coiExp: "2027-01-31", active: true, notes: "" },
  { id: "v2", company: "Mesa Electric", contact: "Kim Tran", phone: "(415) 555-0191", email: "kim@example.com", trade: "Electrical", license: "C-10 300400", licenseExp: "2026-12-31", insured: true, coiExp: "2026-11-15", active: true, notes: "" },
  { id: "v3", company: "Point Reyes Roofing", contact: "Lee Park", phone: "(415) 555-0192", email: "lee@example.com", trade: "Roofing", license: "C-39 500600", licenseExp: "2027-08-31", insured: false, coiExp: null, active: true, notes: "" },
];

export const threads = [
  { id: "T-210", _uuid: "t1", participants: ["maya-chen", "staff"], subject: "Sink repair timing", lastMessage: "Thursday morning works for me, thank you!", lastDate: daysAgo(1), unread: true, channel: "email", type: "maintenance", priority: "normal" },
  { id: "T-209", _uuid: "t2", participants: ["ruth-adler", "staff"], subject: "Income certification documents", lastMessage: "I uploaded my pay stubs this morning.", lastDate: daysAgo(2), unread: false, channel: "email", type: "general", priority: "normal" },
  { id: "T-207", _uuid: "t3", participants: ["all"], subject: "Water shutoff on Mesa Rd", lastMessage: "Water will be off Saturday 9am–noon.", lastDate: daysAgo(6), unread: false, channel: "email", type: "broadcast", priority: "high" },
  // An old quiet conversation and an archived one, so the inbox clean-up and the Archived view have something to show.
  { id: "T-150", _uuid: "t4", participants: ["luis-ortega", "staff"], subject: "Parking permit renewal", lastMessage: "Got it, thanks.", lastDate: daysAgo(140), unread: false, channel: "email", type: "general", priority: "normal" },
  { id: "T-120", _uuid: "t5", participants: ["dev-patel", "staff"], subject: "Laundry room hours", lastMessage: "Thanks for letting us know.", lastDate: daysAgo(200), unread: false, channel: "sms", type: "general", priority: "normal", archivedAt: daysAgo(60) },
];

export const messages = [
  { id: "M1", _uuid: "msg1", threadId: "T-210", from: "BCLT Staff", body: "Hi Maya, Jordan can come by Thursday morning to look at the sink. Does that work?", date: daysAgo(1.2), status: "sent" },
  { id: "M2", _uuid: "msg2", threadId: "T-210", from: "Maya Chen", body: "Thursday morning works for me, thank you!", date: daysAgo(1), status: "sent" },
  { id: "M3", _uuid: "msg3", threadId: "T-209", from: "Ruth Adler", body: "I uploaded my pay stubs this morning.", date: daysAgo(2), status: "sent" },
  { id: "M4", _uuid: "msg4", threadId: "T-207", from: "BCLT Staff", body: "Water will be off Saturday 9am–noon.", date: daysAgo(6), status: "sent" },
];

export const staffMembers = [
  { id: "s1", name: "Jordan Lee", role: "maintenance", email: "jordan@example.org", phone: "(415) 555-0170", propertyId: null, active: true },
  { id: "s2", name: "Sam Rivera", role: "admin", email: "sam@example.org", phone: "(415) 555-0142", propertyId: null, active: true },
];

export const profiles = {
  admin: { id: "preview-admin", role: "admin", displayName: "Sam Rivera", email: "sam@example.org" },
  maintenance: { id: "preview-maint", role: "maintenance", displayName: "Jordan Lee", email: "jordan@example.org" },
  resident: { id: "preview-resident", role: "resident", displayName: "Maya Chen", email: "maya@example.com", residentId: "r0", residentSlug: "maya-chen", residentName: "Maya Chen", unit: "1A", propertySlug: "mesa-commons", propertyName: "Mesa Commons" },
};
