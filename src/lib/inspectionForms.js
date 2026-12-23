// Inspection forms and the rules that go with them. Pure data and functions:
// nothing here touches the database or React, so it can be checked on its own.
//
// Four kinds of inspection can be started:
//   move_in       room-by-room condition record at the start of a tenancy
//   annual        yearly health-and-safety check of an occupied home
//   rv_annual     the Annual RV Inspection Form (unchanged)
//   rv_quarterly  Quarterly Preventive Maintenance for RVs (unchanged)
// Older records of other kinds (move-out, pest, housekeeping…) stay readable
// in the history but can no longer be started.

export const INSPECTION_TYPES = [
  { id: 'move_in', label: 'Move-in', labelEs: 'Entrada', category: 'Move-In',
    blurb: 'Room-by-room record of the condition of the home when a resident moves in, signed by the resident.' },
  { id: 'annual', label: 'Annual', labelEs: 'Anual', category: 'Annual', everyMonths: 12,
    blurb: 'Yearly check of safety items, plumbing, heat and general condition. Problems become maintenance requests.' },
  { id: 'rv_annual', label: 'Annual RV', labelEs: 'Anual de RV', category: 'Annual RV Inspection Form', everyMonths: 12, rv: true,
    blurb: 'Full annual inspection of an RV: exterior, chassis, gas, electrical, plumbing and interior.' },
  { id: 'rv_quarterly', label: 'Quarterly RV maintenance', labelEs: 'Mantenimiento trimestral de RV', category: 'Quarterly Preventive Maintenance', everyMonths: 3, rv: true,
    blurb: 'Quarterly preventive maintenance for an RV: leveling, seals, gas, water and safety devices.' },
];

export const inspectionType = (id) => INSPECTION_TYPES.find(t => t.id === id) || null;

// Which kind a record is. New records carry `type`; older ones only have the
// free-text category they were saved with.
export function typeOf(row) {
  if (row?.type && inspectionType(row.type)) return row.type;
  const c = String(row?.category || '');
  if (/move[\s-]?in/i.test(c)) return 'move_in';
  if (/quarterly/i.test(c)) return 'rv_quarterly';
  if (/\brv\b/i.test(c)) return 'rv_annual';
  if (/annual/i.test(c)) return 'annual';
  return 'other';
}

export const typeLabel = (row, lang = 'en') => {
  const t = inspectionType(typeOf(row));
  if (!t) return row?.category || 'Inspection';
  return lang === 'es' ? t.labelEs : t.label;
};

// ── Lifecycle ──
// Stored in the `result` column, which older screens already read.
export const OPEN_RESULTS = ['Scheduled', 'In progress'];
export const isOpen = (row) => OPEN_RESULTS.includes(row?.result);
export const isDone = (row) => !!row?.result && !isOpen(row);
// Staff decided this one would not be carried out. It is kept as a record (never
// attached to a resident) and counts as the last one for working out what is
// due, so the item leaves the Due list until the next cycle.
export const isSkipped = (row) => row?.result === 'Skipped';
const RESULT_LABELS = {
  en: { Scheduled: 'Scheduled', 'In progress': 'In progress', Complete: 'Complete', Pass: 'No issues', Fail: 'Follow-up needed', Skipped: 'Skipped' },
  es: { Scheduled: 'Programada', 'In progress': 'En curso', Complete: 'Completada', Pass: 'Sin problemas', Fail: 'Requiere seguimiento', Skipped: 'Omitida' },
};
export const resultLabel = (result, lang = 'en') => (RESULT_LABELS[lang] || RESULT_LABELS.en)[result] || result || '';
// 'good' | 'warn' | 'info' | 'muted'
export const resultTone = (result) => result === 'Pass' || result === 'Complete' ? 'good' : result === 'Fail' ? 'warn' : result === 'Scheduled' ? 'info' : 'muted';

// ── Answers ──
// kind → the buttons offered for an item.
export const OPTIONS = {
  condition: ['Good', 'Fair', 'Poor', 'N/A'],        // move-in
  check: ['OK', 'Repair', 'Resident', 'N/A'],        // annual: Repair = BCLT fixes, Resident = resident's to take care of
  yesNoNa: ['Yes', 'No', 'N/A'],
  passFlagFail: ['Pass', 'Flag', 'Fail'],
};
const OPTION_ES = { Good: 'Bueno', Fair: 'Regular', Poor: 'Malo', 'N/A': 'N/A', OK: 'Bien', Repair: 'Reparar', Resident: 'Residente', Yes: 'Sí', No: 'No', Pass: 'Aprobado', Flag: 'Atención', Fail: 'Falla' };
export const optionLabel = (value, lang = 'en') => (lang === 'es' && OPTION_ES[value]) || value;
export const isChoice = (kind) => !!OPTIONS[kind];
// 'good' | 'warn' | 'bad' | 'none'
export function answerTone(value) {
  if (['Good', 'OK', 'Yes', 'Pass', 'Ok'].includes(value)) return 'good';
  if (['Fair', 'Flag', 'Resident', 'Issues noted'].includes(value)) return 'warn';
  if (['Poor', 'Repair', 'No', 'Fail'].includes(value)) return 'bad';
  return 'none';
}
// Worth a second look: shows up in the list of findings.
export const isFlagged = (value) => ['Poor', 'Repair', 'Resident', 'No', 'Fail', 'Flag'].includes(value);
// Bad enough to make an annual or RV inspection "Follow-up needed".
const isFailing = (value) => ['Repair', 'Resident', 'No', 'Fail'].includes(value);
// A written note is required before the inspection can be completed.
export const needsNote = (value) => ['Poor', 'Repair', 'Resident'].includes(value);

// ── Move-in form ──
const C = (id, text, es) => ({ id, text, es, kind: 'condition' });
const K = (id, text, es) => ({ id, text, es, kind: 'check' });
const Y = (id, text, es) => ({ id, text, es, kind: 'yesNoNa' });
const T = (id, text, es) => ({ id, text, es, kind: 'text' });

const LIVING = [
  C('door', 'Entry door, lock and deadbolt', 'Puerta de entrada, cerradura y cerrojo'),
  C('walls', 'Walls and ceiling', 'Paredes y techo'),
  C('floor', 'Flooring', 'Piso'),
  C('windows', 'Windows and screens', 'Ventanas y mosquiteros'),
  C('coverings', 'Blinds or curtains', 'Persianas o cortinas'),
  C('lights', 'Lights, switches and outlets', 'Luces, interruptores y enchufes'),
  C('heat', 'Heater and thermostat', 'Calefacción y termostato'),
  C('closets', 'Closets and shelving', 'Clósets y repisas'),
];
const KITCHEN = [
  C('walls', 'Walls and ceiling', 'Paredes y techo'),
  C('floor', 'Flooring', 'Piso'),
  C('cabinets', 'Cabinets and drawers', 'Gabinetes y cajones'),
  C('counters', 'Countertops', 'Mostradores'),
  C('sink', 'Sink, faucet and drain', 'Fregadero, llave y desagüe'),
  C('stove', 'Stove and oven', 'Estufa y horno'),
  C('hood', 'Range hood or fan', 'Campana o extractor'),
  C('fridge', 'Refrigerator', 'Refrigerador'),
  C('lights', 'Lights, switches and outlets', 'Luces, interruptores y enchufes'),
];
const BEDROOM = [
  C('door', 'Door', 'Puerta'),
  C('walls', 'Walls and ceiling', 'Paredes y techo'),
  C('floor', 'Flooring', 'Piso'),
  C('windows', 'Windows and screens', 'Ventanas y mosquiteros'),
  C('coverings', 'Blinds or curtains', 'Persianas o cortinas'),
  C('closet', 'Closet', 'Clóset'),
  C('lights', 'Lights, switches and outlets', 'Luces, interruptores y enchufes'),
];
const BATHROOM = [
  C('door', 'Door', 'Puerta'),
  C('walls', 'Walls and ceiling', 'Paredes y techo'),
  C('floor', 'Flooring', 'Piso'),
  C('sink', 'Sink and faucet', 'Lavamanos y llave'),
  C('toilet', 'Toilet', 'Inodoro'),
  C('tub', 'Tub or shower', 'Tina o regadera'),
  C('fan', 'Fan or window', 'Extractor o ventana'),
  C('cabinet', 'Cabinet and mirror', 'Gabinete y espejo'),
  C('lights', 'Lights, switches and outlets', 'Luces, interruptores y enchufes'),
];
const OUTSIDE = [
  C('patio', 'Patio, deck or yard', 'Patio, terraza o jardín'),
  C('exterior', 'Outside doors and lights', 'Puertas y luces exteriores'),
  C('storage', 'Storage area', 'Área de almacenamiento'),
  C('laundry', 'Laundry hookups or machines', 'Conexiones o máquinas de lavandería'),
  C('mailbox', 'Mailbox', 'Buzón'),
];
const MOVE_IN_SAFETY = [
  Y('smoke', 'Smoke alarms tested and working', 'Alarmas de humo probadas y funcionando'),
  Y('co', 'Carbon monoxide alarm tested and working', 'Alarma de monóxido de carbono probada y funcionando'),
  Y('water', 'Hot and cold water running', 'Agua caliente y fría funcionando'),
  C('clean', 'Overall cleanliness', 'Limpieza general'),
];
const KEYS = [
  T('door', 'Door keys given (how many)', 'Llaves de la puerta entregadas (cuántas)'),
  T('mail', 'Mailbox keys given (how many)', 'Llaves del buzón entregadas (cuántas)'),
  T('other', 'Other keys, remotes or cards', 'Otras llaves, controles o tarjetas'),
];

function moveInSections(unit) {
  const beds = Math.max(0, Math.min(6, Math.round(Number(unit?.bedrooms) || 0)));
  const baths = Math.max(1, Math.min(4, Math.ceil(Number(unit?.bathrooms) || 1)));
  const sections = [
    { id: 'living', name: beds === 0 ? 'Main room' : 'Entry and living room', es: beds === 0 ? 'Cuarto principal' : 'Entrada y sala', items: LIVING },
    { id: 'kitchen', name: 'Kitchen', es: 'Cocina', items: KITCHEN },
  ];
  for (let n = 1; n <= beds; n++) sections.push({ id: `bed${n}`, name: beds === 1 ? 'Bedroom' : `Bedroom ${n}`, es: beds === 1 ? 'Recámara' : `Recámara ${n}`, items: BEDROOM });
  for (let n = 1; n <= baths; n++) sections.push({ id: `bath${n}`, name: baths === 1 ? 'Bathroom' : `Bathroom ${n}`, es: baths === 1 ? 'Baño' : `Baño ${n}`, items: BATHROOM });
  sections.push(
    { id: 'outside', name: 'Outside and shared', es: 'Exterior y áreas comunes', items: OUTSIDE },
    { id: 'safety', name: 'Safety and cleanliness', es: 'Seguridad y limpieza', items: MOVE_IN_SAFETY },
    { id: 'keys', name: 'Keys', es: 'Llaves', items: KEYS },
  );
  return sections;
}

// ── Annual form ──
const ANNUAL_SECTIONS = [
  { id: 'safety', name: 'Safety', es: 'Seguridad', items: [
    K('smoke', 'Smoke alarms in place and working', 'Alarmas de humo instaladas y funcionando'),
    K('co', 'Carbon monoxide alarm in place and working', 'Alarma de monóxido de carbono instalada y funcionando'),
    K('exits', 'Doors and windows open freely, exits clear', 'Puertas y ventanas abren bien, salidas despejadas'),
    K('wiring', 'No exposed wiring, damaged or overloaded outlets', 'Sin cables expuestos ni enchufes dañados o sobrecargados'),
    K('heater', 'Nothing stored against heater or water heater', 'Nada almacenado junto al calentador o calentador de agua'),
  ] },
  { id: 'kitchen', name: 'Kitchen', es: 'Cocina', items: [
    K('sink', 'Sink, faucet and drain: no leaks', 'Fregadero, llave y desagüe: sin fugas'),
    K('stove', 'Stove and oven working', 'Estufa y horno funcionando'),
    K('hood', 'Range hood or fan working', 'Campana o extractor funcionando'),
    K('fridge', 'Refrigerator working, door seals OK', 'Refrigerador funcionando, sellos de la puerta bien'),
    K('cabinets', 'Cabinets and countertops', 'Gabinetes y mostradores'),
  ] },
  { id: 'bath', name: 'Bathrooms', es: 'Baños', items: [
    K('toilet', 'Toilet flushes, no leaks or running', 'Inodoro funciona, sin fugas'),
    K('sink', 'Sink and faucet: no leaks', 'Lavamanos y llave: sin fugas'),
    K('tub', 'Tub or shower, caulking and grout', 'Tina o regadera, sellador y lechada'),
    K('fan', 'Fan or window ventilation working', 'Ventilación (extractor o ventana) funcionando'),
    K('mold', 'No mold or moisture damage', 'Sin moho ni daño por humedad'),
  ] },
  { id: 'home', name: 'Throughout the home', es: 'En toda la vivienda', items: [
    K('walls', 'Walls and ceilings: no damage or water stains', 'Paredes y techos: sin daños ni manchas de agua'),
    K('floor', 'Flooring', 'Piso'),
    K('windows', 'Windows, screens and locks', 'Ventanas, mosquiteros y seguros'),
    K('doors', 'Doors and locks', 'Puertas y cerraduras'),
    K('heat', 'Heat working', 'Calefacción funcionando'),
    K('hotwater', 'Water heater: hot water, no leaks', 'Calentador de agua: agua caliente, sin fugas'),
    K('lights', 'Lights and switches', 'Luces e interruptores'),
    K('leaks', 'No signs of leaks under sinks or around windows', 'Sin señales de fugas bajo fregaderos o alrededor de ventanas'),
    K('pests', 'No signs of pests', 'Sin señales de plagas'),
  ] },
  { id: 'outside', name: 'Outside', es: 'Exterior', items: [
    K('patio', 'Patio, deck or yard', 'Patio, terraza o jardín'),
    K('exterior', 'Outside doors, lights and steps', 'Puertas, luces y escalones exteriores'),
  ] },
  { id: 'care', name: 'Care of the home', es: 'Cuidado de la vivienda', items: [
    K('clean', 'Clean enough to be safe and healthy', 'Suficientemente limpia para ser segura y saludable'),
    K('paths', 'Walkways and exits not blocked by belongings', 'Pasillos y salidas sin obstrucciones'),
    K('changes', 'No unapproved changes to the home', 'Sin modificaciones no autorizadas a la vivienda'),
  ] },
];

// ── Building a form ──
// The form used for an inspection is saved with it, so a finished report always
// shows exactly what was looked at, even if these lists change later.
const withKeys = (sections, legacy) => sections.map((sec, si) => ({
  name: sec.name, es: sec.es || '',
  items: sec.items.map((item, ii) => ({
    key: legacy ? `${si}-${ii}` : `${sec.id}.${item.id}`,
    text: item.text, es: item.es || '',
    kind: item.kind || item.type,
  })),
}));

export function buildForm(type, unit) {
  if (type === 'move_in') return { id: 'move-in-v1', name: 'Move-in inspection', sections: withKeys(moveInSections(unit)) };
  if (type === 'annual') return { id: 'annual-v1', name: 'Annual inspection', sections: withKeys(ANNUAL_SECTIONS) };
  if (type === 'rv_annual') return { id: RV_PROCEDURE.id, name: RV_PROCEDURE.name, sections: withKeys(RV_PROCEDURE.sections, true) };
  if (type === 'rv_quarterly') return { id: QUARTERLY_PROCEDURE.id, name: QUARTERLY_PROCEDURE.name, sections: withKeys(QUARTERLY_PROCEDURE.sections, true) };
  return null;
}

// The form behind a record: the saved copy if there is one, else rebuilt.
// `legacyChecklist` is an older RV checklist saved in its own table.
export function formFor(row, unit, legacyChecklist) {
  if (row?.responses?.form?.sections?.length) return row.responses.form;
  if (legacyChecklist) {
    const proc = [RV_PROCEDURE, QUARTERLY_PROCEDURE].find(p => p.id === legacyChecklist.procedureId);
    return proc ? { id: proc.id, name: proc.name, sections: withKeys(proc.sections, true) } : null;
  }
  const t = typeOf(row);
  return t === 'other' ? null : buildForm(t, unit);
}

export const answersFor = (row, legacyChecklist) => row?.responses?.answers || legacyChecklist?.responses || {};

// ── Reading the answers ──
export function summarize(form, answers = {}, type) {
  const items = (form?.sections || []).flatMap(sec => sec.items.map(item => ({ ...item, section: sec.name, sectionEs: sec.es })));
  const choice = items.filter(i => isChoice(i.kind));
  const value = (i) => answers[i.key]?.value;
  const flagged = items.filter(i => isFlagged(value(i))).map(i => ({ ...i, value: value(i), notes: answers[i.key]?.notes || '' }));
  const failing = flagged.filter(i => isFailing(i.value));
  return {
    total: choice.length,
    answered: choice.filter(i => value(i)).length,
    unanswered: choice.filter(i => !value(i)),
    missingNotes: flagged.filter(i => needsNote(i.value) && !i.notes.trim()),
    flagged,
    repair: flagged.filter(i => ['Repair', 'Poor', 'No', 'Fail'].includes(i.value)),
    resident: flagged.filter(i => i.value === 'Resident'),
    result: type === 'move_in' ? 'Complete' : failing.length ? 'Fail' : 'Pass',
  };
}

// Best guess at a maintenance category for a finding.
export function maintenanceCategory(text) {
  const s = String(text || '').toLowerCase();
  if (/pest|rodent|roach/.test(s)) return 'Pest';
  if (/sink|faucet|toilet|tub|shower|drain|leak|water|plumb|tank/.test(s)) return 'Plumbing';
  if (/outlet|wiring|light|switch|electric|breaker|fuse|alarm|detector|110v|12v/.test(s)) return 'Electrical';
  if (/heat|thermostat|\bac\b|vent|fan/.test(s)) return 'HVAC';
  if (/stove|oven|refrigerator|fridge|hood|microwave|appliance/.test(s)) return 'Appliance';
  if (/wall|ceiling|floor|door|window|cabinet|counter|roof|deck|step|closet/.test(s)) return 'Structural';
  return 'Other';
}

// ── What is due ──
// units: [{ _uuid, number, propertyId, propertyName, is_rv, unit_type }]
// residents: [{ _uuid, unitId, name, status, moveIn }]   inspections: rows as fetched
// Returns one entry per (unit, kind) that needs scheduling, most overdue first.
const addMonths = (ymd, n) => {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + n, d));
  return dt.toISOString().slice(0, 10);
};
const addDaysYmd = (ymd, n) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

export function dueInspections({ units = [], residents = [], inspections = [], today }) {
  const forUnit = (u) => inspections.filter(i => i.unitId ? i.unitId === u._uuid : (i.unit === u.number && i.propertyId === u.propertyId));
  const out = [];
  for (const u of units) {
    if (u.unit_type === 'commercial') continue;
    const mine = forUnit(u);
    const occupants = residents.filter(r => r.unitId === u._uuid && (r.status || 'active') === 'active');
    const isRv = !!u.is_rv || u.unit_type === 'rv';

    // Recurring kinds: annual for occupied homes, both RV kinds for RVs.
    const kinds = isRv ? ['rv_annual', 'rv_quarterly'] : occupants.length ? ['annual'] : [];
    for (const kind of kinds) {
      const ofKind = mine.filter(i => typeOf(i) === kind);
      if (ofKind.some(isOpen)) continue;
      const last = ofKind.filter(isDone).map(i => i.date).filter(Boolean).sort().pop() || null;
      const dueOn = last ? addMonths(last, inspectionType(kind).everyMonths) : null;
      if (dueOn && dueOn > addDaysYmd(today, 30)) continue; // not due for more than a month
      out.push({ key: `${u._uuid}:${kind}`, unit: u, type: kind, resident: occupants[0] || null, last, dueOn, overdue: !dueOn || dueOn < today });
    }

    // Move-in: someone who moved in recently (or is about to) with no move-in record.
    for (const r of occupants) {
      if (!r.moveIn || r.moveIn < addDaysYmd(today, -60) || r.moveIn > addDaysYmd(today, 30)) continue;
      if (inspections.some(i => typeOf(i) === 'move_in' && i.residentId === r._uuid)) continue;
      // A skipped move-in has no resident on it: match on the unit, around this move-in.
      if (mine.some(i => typeOf(i) === 'move_in' && isSkipped(i) && (i.date || '') >= addDaysYmd(r.moveIn, -60))) continue;
      out.push({ key: `${u._uuid}:move_in:${r._uuid}`, unit: u, type: 'move_in', resident: r, last: null, dueOn: r.moveIn, overdue: r.moveIn < today });
    }
  }
  // Never inspected first, then by how long ago it fell due.
  return out.sort((a, b) => (a.dueOn || '0').localeCompare(b.dueOn || '0'));
}

// ── RV forms (unchanged from the earlier checklists) ──
export const RV_PROCEDURE = {
  id: "PROC-RV-2025",
  name: "Annual RV Inspection Form",
  nameSp: "Inspección de RVS",
  year: 2025,
  sections: [
    { name: "Exterior", items: [
      { text: "Exterior door closes correctly", type: "yesNoNa" },
      { text: "General Appearance - Detail Issues", type: "text" },
      { text: "Images: Front, Sides, Back, Note issues", type: "photo" },
      { text: "Appearance of Logos, Decals & Panels", type: "text" },
      { text: "No structural problems apparent", type: "yesNoNa" },
      { text: "Bumpers Ok", type: "yesNoNa" },
      { text: "Door, screen door and latches work", type: "yesNoNa" },
      { text: "Door Images", type: "photo" },
      { text: "Compartments close and seal", type: "text" },
      { text: "Compartment Images", type: "photo" },
      { text: "Rubber roofing condition", type: "text" },
      { text: "Roof condition Details", type: "text" },
      { text: "Roof + joint sealants ok, skylight cover", type: "yesNoNa" },
      { text: "Antenna and AC cover Ok", type: "yesNoNa" },
      { text: "Stair, bumpers, caps", type: "text" },
      { text: "Status of Stair up and down", type: "photo" },
      { text: "Slide-out leak test", type: "text" },
    ]},
    { name: "Chassis", items: [
      { text: "Lights, blinkers, plate lights", type: "text" },
      { text: "Tire condition & Side Wall", type: "text" },
      { text: "Tire pressure adjusted to (psi)", type: "text" },
      { text: "Visual Inspection Axle", type: "text" },
      { text: "Bolts tightened to spec", type: "yesNoNa" },
      { text: "Spare tire condition", type: "text" },
      { text: "Stabilizer Jack Condition", type: "text" },
      { text: "Underbelly in good shape, no missing parts", type: "yesNoNa" },
      { text: "Tow plug", type: "text" },
    ]},
    { name: "Gas", items: [
      { text: "Complete gas line leak test", type: "text" },
      { text: "Gas Regulator checked & adjusted", type: "yesNoNa" },
      { text: "Purged tanks", type: "yesNoNa" },
      { text: "Pilots work correctly", type: "yesNoNa" },
      { text: "Gas leak detector works correctly", type: "yesNoNa" },
      { text: "Heat, Fan & Thermostat working condition", type: "text" },
      { text: "Water heater, stove, oven, refrigerator working on gas mode", type: "text" },
      { text: "Exterior grill works, hose in place", type: "yesNoNa" },
    ]},
    { name: "12V Systems", items: [
      { text: "Batteries present, clean & tight connections", type: "yesNoNa" },
      { text: "Battery charge test passed", type: "text" },
      { text: "Interior & Exterior Light Condition", type: "text" },
      { text: "Stove overhead fan working properly", type: "yesNoNa" },
      { text: "Interior fan working properly", type: "yesNoNa" },
      { text: "Refrigerator works on 12V", type: "yesNoNa" },
      { text: "Inverter, Fuses, Breakers working properly", type: "text" },
      { text: "Monitor panel working correctly", type: "text" },
    ]},
    { name: "110V Systems", items: [
      { text: "Inverter, Fuses, Breakers in good condition", type: "text" },
      { text: "Powers AC, TV, Fridge, Microwave, Outlets correctly", type: "text" },
      { text: "Interior & Exterior Lights", type: "text" },
      { text: "Connector & Adaptor", type: "yesNoNa" },
      { text: "Power Inverter", type: "yesNoNa" },
    ]},
    { name: "Entertainment", items: [
      { text: "TVs working, remote present & working", type: "text" },
      { text: "DVD/Stereo & Speakers working correctly", type: "text" },
      { text: "Radio/CD player", type: "yesNoNa" },
      { text: "Exterior: stereo, satellite port ok", type: "yesNoNa" },
      { text: "Antenna works correctly", type: "yesNoNa" },
      { text: "Awning in correct working order", type: "yesNoNa" },
    ]},
    { name: "Plumbing", items: [
      { text: "Pressurize fresh water system, check valve", type: "yesNoNa" },
      { text: "Black and Grey Water tanks clean and empty", type: "text" },
      { text: "Freshwater Tank full", type: "yesNoNa" },
      { text: "Black & Greywater tank valves in working order", type: "yesNoNa" },
      { text: "Water pump working correctly", type: "yesNoNa" },
      { text: "Shower, Sink, shower pan - no leaks", type: "yesNoNa" },
      { text: "Faucets, showers, sinks working", type: "text" },
      { text: "Low-point drain works", type: "yesNoNa" },
      { text: "Toilet works properly, no leaks", type: "text" },
      { text: "P-trap and plumbing vent ok", type: "yesNoNa" },
      { text: "Water filter ok", type: "yesNoNa" },
    ]},
    { name: "Interior", items: [
      { text: "Condition in walls, flooring, ceiling", type: "text" },
      { text: "No leaks in slide-out, windows, or bedroom", type: "text" },
      { text: "Key set complete", type: "yesNoNa" },
      { text: "Manual in unit", type: "yesNoNa" },
      { text: "Kitchen counter condition", type: "text" },
      { text: "Curtains work properly", type: "yesNoNa" },
      { text: "Bedroom closet doors, panels work properly", type: "text" },
      { text: "Cabinets and closets close well", type: "text" },
      { text: "Slide-out works and seals room correctly", type: "text" },
      { text: "Windows and screens work correctly", type: "text" },
      { text: "All vents work correctly", type: "yesNoNa" },
      { text: "Emergency Exit works correctly", type: "yesNoNa" },
      { text: "Smoke detector, CO detector, gas leak detector work properly", type: "text" },
      { text: "Extinguisher ok", type: "text" },
      { text: "Bunks, beds and sofas in working order", type: "text" },
      { text: "Beds structurally sound", type: "text" },
      { text: "Drawers (alignment and latches work)", type: "text" },
      { text: "Bed and Table kit works", type: "text" },
      { text: "Bed supports", type: "yesNoNa" },
      { text: "Wall condensation", type: "text" },
      { text: "Under mattress humidity ok", type: "text" },
      { text: "Mold inspection", type: "text" },
      { text: "Screws in windows and outlets", type: "yesNoNa" },
      { text: "Outlets in good condition", type: "yesNoNa" },
    ]},
  ],
};

export const QUARTERLY_PROCEDURE = {
  id: "PROC-QPM-2025",
  name: "Quarterly Preventive Maintenance",
  nameSp: "Mantenimiento Preventivo - Quarterly",
  year: 2025,
  sections: [
    { name: "RV Leveling", items: [
      { text: "Level the RV for proper operation", type: "passFlagFail" },
    ]},
    { name: "Roof & Seals Inspection", items: [
      { text: "Check roof for water leaks", type: "passFlagFail" },
      { text: "Check slide-out for water leaks", type: "passFlagFail" },
      { text: "Check windows for water leaks", type: "passFlagFail" },
      { text: "Inspect seals and gaskets for water leaks", type: "passFlagFail" },
      { text: "Check storage compartment for water leaks", type: "passFlagFail" },
    ]},
    { name: "Lubrication", items: [
      { text: "Door lubrication", type: "passFlagFail" },
      { text: "Lock lubrication", type: "passFlagFail" },
    ]},
    { name: "LP Gas System", items: [
      { text: "Propane tank check and leak inspection", type: "passFlagFail" },
      { text: "Gas regulator checked and adjusted", type: "passFlagFail" },
      { text: "Stove/oven - pilots work correctly", type: "passFlagFail" },
      { text: "Heating works correctly", type: "passFlagFail" },
      { text: "Water heater works correctly", type: "passFlagFail" },
      { text: "Refrigerator works on gas, 110V, 12V", type: "passFlagFail" },
    ]},
    { name: "Water System", items: [
      { text: "Check city water pressure", type: "passFlagFail" },
      { text: "Check cold water lines", type: "passFlagFail" },
      { text: "Check hot water lines", type: "passFlagFail" },
      { text: "Sink works properly", type: "passFlagFail" },
      { text: "Shower works properly", type: "passFlagFail" },
      { text: "Toilet works properly", type: "passFlagFail" },
    ]},
    { name: "Plumbing", items: [
      { text: "Clean black tank", type: "passFlagFail" },
      { text: "Grey and black water outlet valves work properly", type: "passFlagFail" },
      { text: "Sink drain works properly", type: "passFlagFail" },
      { text: "Bathtub drain works properly", type: "passFlagFail" },
      { text: "Kitchen sink drain works properly", type: "passFlagFail" },
    ]},
    { name: "Safety & First Aid", items: [
      { text: "Smoke detector works properly", type: "passFlagFail" },
      { text: "Fire extinguisher is in good condition", type: "passFlagFail" },
      { text: "Carbon monoxide detector works properly", type: "passFlagFail" },
      { text: "Check walls for mold", type: "passFlagFail" },
    ]},
    { name: "Electrical Systems", items: [
      { text: "110V systems work correctly: microwave, TV, AC, outlets", type: "passFlagFail" },
      { text: "Check converter, fuses, breakers", type: "passFlagFail" },
      { text: "110V connector and adapter", type: "passFlagFail" },
    ]},
  ],
};
