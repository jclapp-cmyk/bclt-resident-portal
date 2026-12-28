// Minimal .xlsx reader for the Import page: returns { sheetName: [[cell, ...], ...] }.
// Runs entirely in the browser, so the file's contents are never sent anywhere.
// Cells come back as strings or numbers; dates are Excel serial numbers, which
// importResidents.js converts because it knows which columns hold dates.

const MAX_FILE = 10 * 1024 * 1024;
const MAX_PART = 50 * 1024 * 1024;

async function inflate(bytes) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_PART) { reader.cancel(); throw new Error('This spreadsheet is too large.'); }
    chunks.push(value);
  }
  return new TextDecoder().decode(await new Blob(chunks).arrayBuffer());
}

function zipEntries(buf) {
  const v = new DataView(buf);
  let end = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('not a zip');
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('bad zip');
    const nameLen = v.getUint16(p + 28, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nameLen));
    entries.set(name, { method: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), offset: v.getUint32(p + 42, true) });
    p += 46 + nameLen + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return async (name) => {
    const e = entries.get(name);
    if (!e) return null;
    const start = e.offset + 30 + v.getUint16(e.offset + 26, true) + v.getUint16(e.offset + 28, true);
    const bytes = new Uint8Array(buf, start, e.size);
    if (e.method === 0) return new TextDecoder().decode(bytes);
    if (e.method === 8) return inflate(bytes);
    throw new Error('bad zip');
  };
}

const parseXml = (text) => {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('bad xml');
  return doc;
};
const all = (node, tag) => Array.from(node.getElementsByTagNameNS('*', tag));
// Text of a shared or inline string, without phonetic guides.
const richText = (node) => all(node, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
const colIndex = (ref) => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

export async function readXlsx(file) {
  if (file.size > MAX_FILE) throw new Error('This file is over 10 MB. Use the blank spreadsheet from this page.');
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to read spreadsheets. Update it, or use Chrome.');
  let read, workbook;
  try {
    read = zipEntries(await file.arrayBuffer());
    workbook = parseXml(await read('xl/workbook.xml'));
  } catch {
    throw new Error('This file could not be read. Save it as an Excel workbook (.xlsx) without a password, and try again.');
  }
  const relsDoc = parseXml(await read('xl/_rels/workbook.xml.rels'));
  const rels = new Map(all(relsDoc, 'Relationship').map(r => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const sharedXml = await read('xl/sharedStrings.xml');
  const shared = sharedXml ? all(parseXml(sharedXml), 'si').map(richText) : [];
  const pr = all(workbook, 'workbookPr')[0];
  const dateOffset = ['1', 'true'].includes(pr?.getAttribute('date1904')) ? 1462 : 0;

  const sheets = {};
  for (const sheet of all(workbook, 'sheet')) {
    const rid = sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || sheet.getAttribute('r:id');
    const target = rels.get(rid) || '';
    const xml = await read(target.startsWith('/') ? target.slice(1) : 'xl/' + target);
    if (!xml) continue;
    const rows = [];
    let nextRow = 0;
    for (const row of all(parseXml(xml), 'row')) {
      const r = row.getAttribute('r') ? Number(row.getAttribute('r')) - 1 : nextRow;
      nextRow = r + 1;
      const cells = [];
      let nextCol = 0;
      for (const c of all(row, 'c')) {
        const col = c.getAttribute('r') ? colIndex(c.getAttribute('r')) : nextCol;
        nextCol = col + 1;
        const type = c.getAttribute('t');
        const raw = all(c, 'v')[0]?.textContent ?? '';
        if (type === 'inlineStr') cells[col] = richText(c);
        else if (type === 's') cells[col] = shared[Number(raw)] ?? '';
        else if (type === 'str' || type === 'b' || type === 'e' || type === 'd') cells[col] = raw;
        else cells[col] = raw === '' ? '' : Number(raw);
      }
      rows[r] = cells;
    }
    sheets[sheet.getAttribute('name')] = { rows, dateOffset };
  }
  return sheets;
}
