import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, BorderStyle, ImageRun, PageBreak, SectionType } from "docx";
import { saveAs } from "file-saver";
import { todayPT } from "./dates";

const LANDLORD_NAME = "Bolinas Community Land Trust";
const NAVY = "1b3a5c";

const fmtMoney = (n) => Number(n || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
const fmtDate = (d) => {
  if (!d) return "";
  const [y, m, day] = d.split("-");
  return `${["January","February","March","April","May","June","July","August","September","October","November","December"][Number(m) - 1]} ${Number(day)}, ${y}`;
};
const pct = (oldAmt, newAmt) => oldAmt > 0 ? ((newAmt - oldAmt) / oldAmt) * 100 : 0;

function dataUriToBuffer(dataUri) {
  const base64 = dataUri.split(",")[1];
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function buildLetterParagraphs(resident, property, currentRent, newRent, effectiveDate, noticeDays, narrative, signedBy, logoBytes, isFirst) {
  const increase = pct(currentRent, newRent);
  const today = fmtDate(todayPT());
  const addr = `${property.street || property.address || ""}, Unit ${resident.unit || ""}`;
  const cityLine = [property.city || "", property.state || "CA", property.zip || ""].filter(Boolean).join(", ");

  const paragraphs = [];

  if (!isFirst) {
    paragraphs.push(new Paragraph({ children: [new PageBreak()] }));
  }

  // Logo + org name on one line
  const headerChildren = [];
  if (logoBytes) {
    headerChildren.push(new ImageRun({ data: logoBytes, transformation: { width: 36, height: 36 }, type: "png" }));
    headerChildren.push(new TextRun({ text: "  ", size: 22, font: "Times New Roman" }));
  }
  headerChildren.push(new TextRun({ text: LANDLORD_NAME, bold: true, size: 26, color: NAVY, font: "Times New Roman" }));
  paragraphs.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 20 },
    children: headerChildren,
  }));

  // Contact + tagline on one line
  paragraphs.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 120 },
    children: [new TextRun({ text: "P.O. Box 97, Bolinas, CA 94924", size: 16, color: "666666", font: "Times New Roman" })],
    border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: NAVY } },
  }));

  // Date
  paragraphs.push(new Paragraph({
    alignment: AlignmentType.RIGHT,
    spacing: { after: 200 },
    children: [new TextRun({ text: today, size: 22, font: "Times New Roman" })],
  }));

  // Recipient address
  paragraphs.push(new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: resident.name, size: 22, font: "Times New Roman" })] }));
  paragraphs.push(new Paragraph({ spacing: { after: 0 }, children: [new TextRun({ text: addr, size: 22, font: "Times New Roman" })] }));
  paragraphs.push(new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: cityLine, size: 22, font: "Times New Roman" })] }));

  // Subject
  paragraphs.push(new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 100, after: 200 },
    children: [new TextRun({ text: "NOTICE OF RENT INCREASE", bold: true, underline: {}, size: 24, font: "Times New Roman" })],
  }));

  // Dear
  paragraphs.push(new Paragraph({
    spacing: { after: 120 },
    children: [new TextRun({ text: `Dear ${resident.name},`, size: 22, font: "Times New Roman" })],
  }));

  // Body para 1
  paragraphs.push(new Paragraph({
    spacing: { after: 120 },
    children: [
      new TextRun({ text: "This letter serves as formal notice, pursuant to California Civil Code Section 827, that your monthly rent will be adjusted as described below, effective ", size: 22, font: "Times New Roman" }),
      new TextRun({ text: `${fmtDate(effectiveDate)}`, bold: true, size: 22, font: "Times New Roman" }),
      new TextRun({ text: ".", size: 22, font: "Times New Roman" }),
    ],
  }));

  // Rent table
  const noBorder = { style: BorderStyle.SINGLE, size: 1, color: "999999" };
  const borders = { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder };
  const headerShading = { fill: "f5f5f5" };

  paragraphs.push(new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          new TableCell({ borders, shading: headerShading, width: { size: 50, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [new TextRun({ text: "", size: 22, font: "Times New Roman" })] })] }),
          new TableCell({ borders, shading: headerShading, width: { size: 25, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [new TextRun({ text: "Current", bold: true, size: 22, font: "Times New Roman" })] })] }),
          new TableCell({ borders, shading: headerShading, width: { size: 25, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [new TextRun({ text: "New", bold: true, size: 22, font: "Times New Roman" })] })] }),
        ],
      }),
      new TableRow({
        children: [
          new TableCell({ borders, children: [new Paragraph({ children: [new TextRun({ text: "Total Monthly Rent", bold: true, size: 22, font: "Times New Roman" })] })] }),
          new TableCell({ borders, children: [new Paragraph({ children: [new TextRun({ text: fmtMoney(currentRent), size: 22, font: "Times New Roman" })] })] }),
          new TableCell({ borders, children: [new Paragraph({ children: [new TextRun({ text: fmtMoney(newRent), size: 22, font: "Times New Roman" })] })] }),
        ],
      }),
    ],
  }));

  // Increase description
  paragraphs.push(new Paragraph({
    spacing: { before: 120, after: 120 },
    children: [new TextRun({
      text: `This represents a ${increase.toFixed(1)}% increase (${fmtMoney(newRent - currentRent)} per month). You are receiving at least ${noticeDays} days' written notice as required by California law${noticeDays === 90 ? " for increases exceeding 10%" : ""}.`,
      size: 22, font: "Times New Roman",
    })],
  }));

  // Narrative
  if (narrative) {
    paragraphs.push(new Paragraph({
      spacing: { after: 120 },
      children: [new TextRun({ text: narrative, size: 22, font: "Times New Roman" })],
    }));
  }

  // HAP paragraph
  paragraphs.push(new Paragraph({
    spacing: { after: 120 },
    children: [new TextRun({ text: "If your rent is subsidized through a housing assistance program, the new total rent is subject to approval by the administering housing authority. Your tenant portion may be adjusted separately by that agency.", size: 22, font: "Times New Roman" })],
  }));

  // Other terms
  paragraphs.push(new Paragraph({
    spacing: { after: 120 },
    children: [new TextRun({ text: "All other terms of your rental agreement remain unchanged.", size: 22, font: "Times New Roman" })],
  }));

  // Questions
  paragraphs.push(new Paragraph({
    spacing: { after: 160 },
    children: [new TextRun({ text: "If you have questions about this notice, please contact our office.", size: 22, font: "Times New Roman" })],
  }));

  // Statutory notice
  paragraphs.push(new Paragraph({
    spacing: { after: 40 },
    border: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
    children: [new TextRun({ text: "IMPORTANT NOTICE (California Civil Code \u00A7 1947.12)", bold: true, size: 18, font: "Times New Roman" })],
  }));
  paragraphs.push(new Paragraph({
    spacing: { after: 200 },
    border: { top: noBorder, bottom: noBorder, left: noBorder, right: noBorder },
    children: [new TextRun({ text: "California law limits the amount your rent can be increased. If you believe this increase exceeds the amount allowed by law, you should seek legal assistance. You may contact your local tenant rights organization or the California Department of Consumer Affairs for more information.", size: 18, font: "Times New Roman" })],
  }));

  // Signature
  paragraphs.push(new Paragraph({
    spacing: { before: 300, after: 0 },
    children: [new TextRun({ text: "Sincerely,", size: 22, font: "Times New Roman" })],
  }));

  paragraphs.push(new Paragraph({ spacing: { before: 400, after: 0 }, border: { bottom: { style: BorderStyle.SINGLE, size: 1, color: "000000" } }, children: [new TextRun({ text: "", size: 22 })] }));

  if (signedBy) {
    paragraphs.push(new Paragraph({
      spacing: { before: 40, after: 0 },
      children: [new TextRun({ text: signedBy, size: 22, font: "Times New Roman" })],
    }));
  }
  paragraphs.push(new Paragraph({
    spacing: { before: signedBy ? 0 : 40, after: 0 },
    children: [new TextRun({ text: LANDLORD_NAME, size: 22, font: "Times New Roman" })],
  }));

  return paragraphs;
}

export async function generateRentIncreaseDocx(residents, edits, effectiveDate, narrative, signedBy, logoDataUri) {
  const logoBytes = logoDataUri ? dataUriToBuffer(logoDataUri) : null;

  const sections = [];
  let isFirst = true;

  for (const r of residents) {
    const edit = edits[r.id] || {};
    const newRent = parseFloat(edit.newRent);
    if (!newRent || newRent <= 0) continue;
    const currentRent = r.rentAmount || 0;
    const noticeDays = requiredNoticeDays(pct(currentRent, newRent));
    const prop = r.property || {};

    const children = buildLetterParagraphs(r, prop, currentRent, newRent, effectiveDate, noticeDays, narrative, signedBy, logoBytes, isFirst);

    sections.push({
      properties: isFirst ? {} : { type: SectionType.NEXT_PAGE },
      children,
    });
    isFirst = false;
  }

  if (sections.length === 0) return;

  const doc = new Document({
    sections,
    styles: {
      default: {
        document: {
          run: { font: "Times New Roman", size: 22 },
          paragraph: { spacing: { line: 276 } },
        },
      },
    },
  });

  const blob = await Packer.toBlob(doc);
  saveAs(blob, "Rent-Increase-Notices.docx");

  return sections.length;
}

function requiredNoticeDays(increasePct) {
  return increasePct > 10 ? 90 : 30;
}
