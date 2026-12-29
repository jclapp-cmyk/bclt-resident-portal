import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, BorderStyle, ImageRun, SectionType, Header, Footer } from "docx";
import { saveAs } from "file-saver";
import { todayPT } from "./dates";

const LANDLORD_NAME = "Bolinas Community Land Trust";
const TN = "Times New Roman";

const fmtMoney = (n) => Number(n || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
const fmtDate = (d) => {
  if (!d) return "";
  const [y, m, day] = d.split("-");
  return `${["January","February","March","April","May","June","July","August","September","October","November","December"][Number(m) - 1]} ${Number(day)}, ${y}`;
};
const pct = (oldAmt, newAmt) => oldAmt > 0 ? ((newAmt - oldAmt) / oldAmt) * 100 : 0;

function buildLetterParagraphs(resident, property, currentRent, newRent, effectiveDate, noticeDays, narrative, signedBy) {
  const increase = pct(currentRent, newRent);
  const today = fmtDate(todayPT());
  const addr = `${property.street || property.address || ""}, Unit ${resident.unit || ""}`;
  const cityLine = [property.city, [property.state || "CA", property.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");

  const noBorder = { style: BorderStyle.SINGLE, size: 4, color: "999999", space: 4 };
  const cellBorder = { style: BorderStyle.SINGLE, size: 4, color: "999999" };
  const borders = { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder };
  const headerShading = { fill: "f5f5f5" };

  const paragraphs = [];

  // Date (right-aligned, with space after letterhead)
  paragraphs.push(new Paragraph({
    alignment: AlignmentType.RIGHT,
    spacing: { before: 120, after: 200 },
    children: [new TextRun({ text: today, size: 22, font: TN })],
  }));

  // Recipient address
  paragraphs.push(new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: resident.name, size: 22, font: TN })] }));
  paragraphs.push(new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: addr, size: 22, font: TN })] }));
  paragraphs.push(new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: cityLine, size: 22, font: TN })] }));

  // Subject
  paragraphs.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 200 },
    children: [new TextRun({ text: "NOTICE OF RENT INCREASE", bold: true, underline: {}, size: 24, font: TN })],
  }));

  // Dear
  paragraphs.push(new Paragraph({
    spacing: { after: 120 },
    children: [new TextRun({ text: `Dear ${resident.name},`, size: 22, font: TN })],
  }));

  // Body
  paragraphs.push(new Paragraph({
    spacing: { after: 120 },
    children: [
      new TextRun({ text: "This letter serves as formal notice, pursuant to California Civil Code Section 827, that your monthly rent will be adjusted as described below, effective ", size: 22, font: TN }),
      new TextRun({ text: fmtDate(effectiveDate), bold: true, size: 22, font: TN }),
      new TextRun({ text: ".", size: 22, font: TN }),
    ],
  }));

  // Rent table
  paragraphs.push(new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({ children: [
        new TableCell({ borders, shading: headerShading, width: { size: 50, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [new TextRun({ text: "", size: 22, font: TN })] })] }),
        new TableCell({ borders, shading: headerShading, width: { size: 25, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [new TextRun({ text: "Current", bold: true, size: 22, font: TN })] })] }),
        new TableCell({ borders, shading: headerShading, width: { size: 25, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [new TextRun({ text: "New", bold: true, size: 22, font: TN })] })] }),
      ]}),
      new TableRow({ children: [
        new TableCell({ borders, children: [new Paragraph({ children: [new TextRun({ text: "Total Monthly Rent", bold: true, size: 22, font: TN })] })] }),
        new TableCell({ borders, children: [new Paragraph({ children: [new TextRun({ text: fmtMoney(currentRent), size: 22, font: TN })] })] }),
        new TableCell({ borders, children: [new Paragraph({ children: [new TextRun({ text: fmtMoney(newRent), size: 22, font: TN })] })] }),
      ]}),
    ],
  }));

  // Increase description
  paragraphs.push(new Paragraph({
    spacing: { before: 120, after: 120 },
    children: [new TextRun({
      text: `This represents a ${increase.toFixed(1)}% increase (${fmtMoney(newRent - currentRent)} per month). You are receiving at least ${noticeDays} days\u2019 written notice as required by California law${noticeDays === 90 ? " for increases exceeding 10%" : ""}.`,
      size: 22, font: TN,
    })],
  }));

  // Narrative
  if (narrative) {
    paragraphs.push(new Paragraph({
      spacing: { after: 120 },
      children: [new TextRun({ text: narrative, size: 22, font: TN })],
    }));
  }

  // HAP paragraph
  paragraphs.push(new Paragraph({
    spacing: { after: 120 },
    children: [new TextRun({ text: "If your rent is subsidized through a housing assistance program, the new total rent is subject to approval by the administering housing authority. Your tenant portion may be adjusted separately by that agency.", size: 22, font: TN })],
  }));

  // Other terms
  paragraphs.push(new Paragraph({
    spacing: { after: 120 },
    children: [new TextRun({ text: "All other terms of your rental agreement remain unchanged.", size: 22, font: TN })],
  }));

  // Questions
  paragraphs.push(new Paragraph({
    spacing: { after: 160 },
    children: [new TextRun({ text: "If you have questions about this notice, please contact our office.", size: 22, font: TN })],
  }));

  // Statutory notice
  paragraphs.push(new Paragraph({
    spacing: { after: 40 },
    border: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
    children: [new TextRun({ text: "IMPORTANT NOTICE (California Civil Code \u00A7 1947.12)", bold: true, size: 18, font: TN })],
  }));
  paragraphs.push(new Paragraph({
    spacing: { after: 200 },
    border: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
    children: [new TextRun({ text: "California law limits the amount your rent can be increased. If you believe this increase exceeds the amount allowed by law, you should seek legal assistance. You may contact your local tenant rights organization or the California Department of Consumer Affairs for more information.", size: 18, font: TN })],
  }));

  // Signature
  paragraphs.push(new Paragraph({
    spacing: { before: 300, after: 0 },
    children: [new TextRun({ text: "Sincerely,", size: 22, font: TN })],
  }));

  paragraphs.push(new Paragraph({
    spacing: { before: 400, after: 0 },
    indent: { right: 5040 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "000000" } },
    children: [new TextRun({ text: "", size: 22 })],
  }));

  if (signedBy) {
    paragraphs.push(new Paragraph({
      spacing: { before: 40, after: 0 },
      children: [new TextRun({ text: signedBy, size: 22, font: TN })],
    }));
  }
  paragraphs.push(new Paragraph({
    spacing: { before: signedBy ? 0 : 40, after: 0 },
    children: [new TextRun({ text: LANDLORD_NAME, size: 22, font: TN })],
  }));

  return paragraphs;
}

const MARGIN = 1440;

function letterheadImage(bytes, width, height) {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 0, after: 0, line: 240 },
    children: [new ImageRun({ data: bytes, transformation: { width, height }, type: "png" })],
  });
}

export function buildRentIncreaseDoc(residents, edits, effectiveDate, narrative, signedBy, headerBytes, footerBytes) {
  const header = new Header({ children: [letterheadImage(headerBytes, 624, 87)] });
  const footer = new Footer({ children: [letterheadImage(footerBytes, 574, 41)] });

  const sections = [];

  for (const r of residents) {
    const edit = edits[r.id] || {};
    const newRent = parseFloat(edit.newRent);
    if (!newRent || newRent <= 0) continue;
    const currentRent = r.rentAmount || 0;
    const noticeDays = requiredNoticeDays(pct(currentRent, newRent));

    sections.push({
      properties: {
        ...(sections.length > 0 ? { type: SectionType.NEXT_PAGE } : {}),
        page: { margin: { top: 2520, bottom: 1300, left: MARGIN, right: MARGIN, header: 860, footer: 340 } },
      },
      headers: { default: header },
      footers: { default: footer },
      children: buildLetterParagraphs(r, r.property || {}, currentRent, newRent, effectiveDate, noticeDays, narrative, signedBy),
    });
  }

  if (sections.length === 0) return null;

  const doc = new Document({
    sections,
    styles: { default: { document: { run: { font: TN, size: 22 }, paragraph: { spacing: { line: 276 } } } } },
  });
  return { doc, count: sections.length };
}

async function fetchBytes(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

export async function generateRentIncreaseDocx(residents, edits, effectiveDate, narrative, signedBy) {
  const [headerBytes, footerBytes] = await Promise.all([
    fetchBytes("/bclt-letterhead.png"),
    fetchBytes("/bclt-letterhead-footer.png"),
  ]);
  const built = buildRentIncreaseDoc(residents, edits, effectiveDate, narrative, signedBy, headerBytes, footerBytes);
  if (!built) return;
  saveAs(await Packer.toBlob(built.doc), "Rent-Increase-Notices.docx");
  return built.count;
}

function requiredNoticeDays(increasePct) {
  return increasePct > 10 ? 90 : 30;
}
