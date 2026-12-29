import { useState, useMemo, useCallback } from "react";
import { todayPT, addDays } from "./lib/dates";
import BCLT_LOGO from "./lib/bcltLogo";

// California rent increase notice: Civil Code §§ 827, 1947.12, AB 1482.
// 30 days for ≤10%, 90 days for >10%.
// Hand delivery: notice period only. Mail: add 5 calendar days.

const MAIL_EXTRA_DAYS = 5;
const LANDLORD_NAME = "Bolinas Community Land Trust";

const pct = (oldAmt, newAmt) => oldAmt > 0 ? ((newAmt - oldAmt) / oldAmt) * 100 : 0;
const fmtMoney = (n) => Number(n || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
const fmtDate = (d) => {
  if (!d) return "—";
  const [y, m, day] = d.split("-");
  return `${["January","February","March","April","May","June","July","August","September","October","November","December"][Number(m) - 1]} ${Number(day)}, ${y}`;
};

function requiredNoticeDays(increasePct) {
  return increasePct > 10 ? 90 : 30;
}

function deliverByDate(effectiveDate, noticeDays, delivery) {
  const extra = delivery === "mail" ? MAIL_EXTRA_DAYS : 0;
  const d = new Date(effectiveDate + "T12:00:00");
  d.setDate(d.getDate() - noticeDays - extra);
  return d.toISOString().slice(0, 10);
}

function esc(text) {
  return (text || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "<br>");
}

function generateLetterHtml(resident, property, currentRent, newRent, effectiveDate, noticeDays, tenantPortion, newTenantPortion, hapPayment, newHapPayment, delivery, narrative) {
  const increase = pct(currentRent, newRent);
  const today = todayPT();
  const tenantChanged = newTenantPortion !== tenantPortion;
  const hapChanged = newHapPayment !== hapPayment;
  const isHand = delivery === "hand";

  const deliveryLine = isHand
    ? `This notice was personally delivered on ${fmtDate(today)}.`
    : `This notice was mailed on or before ${fmtDate(deliverByDate(effectiveDate, noticeDays, "mail"))} to ensure at least ${noticeDays} days' notice plus ${MAIL_EXTRA_DAYS} days for mailing (Cal. Civ. Code § 827).`;

  const narrativeHtml = narrative ? `<div class="narrative">${esc(narrative)}</div>` : "";

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Rent Increase Notice — ${resident.name}</title>
<style>
  @page { margin: 0.75in 1in; }
  @media print { body { margin: 0; padding: 0; } }
  body { font-family: "Times New Roman", Times, serif; font-size: 12pt; line-height: 1.55; color: #000; max-width: 7in; margin: 0 auto; padding: 40px; }
  .letterhead { text-align: center; margin-bottom: 32px; padding-bottom: 16px; border-bottom: 3px solid #1b3a5c; }
  .letterhead img { width: 80px; height: 80px; margin-bottom: 8px; }
  .letterhead h1 { font-size: 18pt; margin: 0 0 2px; letter-spacing: 0.5px; color: #1b3a5c; }
  .letterhead .tagline { font-size: 10pt; color: #555; margin: 0 0 6px; font-style: italic; }
  .letterhead .contact { font-size: 9pt; color: #666; margin: 0; }
  .date { text-align: right; margin-bottom: 20px; }
  .address { margin-bottom: 20px; line-height: 1.4; }
  .subject { font-weight: bold; margin: 20px 0; text-align: center; text-decoration: underline; font-size: 13pt; }
  .rent-table { width: 100%; border-collapse: collapse; margin: 16px 0; }
  .rent-table td, .rent-table th { padding: 6px 12px; border: 1px solid #999; text-align: left; }
  .rent-table th { background: #f5f5f5; font-weight: 600; }
  .narrative { margin: 20px 0; padding: 0; white-space: pre-wrap; }
  .statutory { margin-top: 24px; padding: 12px 16px; border: 1px solid #999; font-size: 10pt; line-height: 1.5; }
  .statutory strong { display: block; margin-bottom: 4px; }
  .signature { margin-top: 48px; }
  .sig-line { border-top: 1px solid #000; width: 280px; margin-top: 48px; padding-top: 4px; }
  .delivery { margin-top: 24px; font-size: 9.5pt; color: #666; }
  @media print { .no-print { display: none; } }
</style>
</head><body>

<div class="letterhead">
  <img src="${BCLT_LOGO}" alt="BCLT Logo" />
  <h1>${LANDLORD_NAME}</h1>
  <p class="tagline">Preserving community through permanently affordable housing</p>
  <p class="contact">P.O. Box 97 &bull; Bolinas, CA 94924</p>
</div>

<div class="date">${fmtDate(today)}</div>

<div class="address">
${esc(resident.name)}<br>
${esc(property.street || property.address || "")}, Unit ${esc(resident.unit || "")}<br>
${[property.city || "", property.state || "CA", property.zip || ""].filter(Boolean).join(", ")}
</div>

<div class="subject">NOTICE OF RENT INCREASE</div>

<p>Dear ${esc(resident.name)},</p>

<p>This letter serves as formal notice, pursuant to California Civil Code Section 827, that
your monthly rent will be adjusted as described below, effective
<strong>${fmtDate(effectiveDate)}</strong>.</p>

<table class="rent-table">
<tr><th></th><th>Current</th><th>New</th></tr>
<tr><td><strong>Total Monthly Rent</strong></td><td>${fmtMoney(currentRent)}</td><td>${fmtMoney(newRent)}</td></tr>
${tenantChanged || hapChanged ? `<tr><td>Tenant Portion</td><td>${fmtMoney(tenantPortion)}</td><td>${fmtMoney(newTenantPortion)}</td></tr>
<tr><td>Housing Assistance</td><td>${fmtMoney(hapPayment)}</td><td>${fmtMoney(newHapPayment)}</td></tr>` : ""}
</table>

<p>This represents a ${increase.toFixed(1)}% increase (${fmtMoney(newRent - currentRent)} per month).
You are receiving at least ${noticeDays} days' written notice as required by California law${noticeDays === 90 ? " for increases exceeding 10%" : ""}.</p>

${narrativeHtml}

<p>If your rent is subsidized through a housing assistance program, the new total rent
is subject to approval by the administering housing authority. Your tenant portion
may be adjusted separately by that agency.</p>

<p>All other terms of your rental agreement remain unchanged.</p>

<p>If you have questions about this notice, please contact our office.</p>

<div class="statutory">
<strong>IMPORTANT NOTICE (California Civil Code § 1947.12)</strong>
California law limits the amount your rent can be increased. If you believe this
increase exceeds the amount allowed by law, you should seek legal assistance.
You may contact your local tenant rights organization or the California Department
of Consumer Affairs for more information.
</div>

<div class="signature">
<p>Sincerely,</p>
<div class="sig-line">
${LANDLORD_NAME}
</div>
</div>

<p class="delivery">${deliveryLine}</p>

</body></html>`;
}

export default function RentIncrease({ mobile, T, s, residents, residentsExtended, properties, onDone, onBack }) {
  const [effectiveDate, setEffectiveDate] = useState("");
  const [edits, setEdits] = useState({});
  const [selectedProp, setSelectedProp] = useState("all");
  const [delivery, setDelivery] = useState("hand");
  const [narrative, setNarrative] = useState("");

  const activeResidents = useMemo(() => {
    return residents
      .filter(r => (r.status || "active") === "active")
      .map(r => {
        const ext = residentsExtended[r.id] || {};
        const prop = properties.find(p => p.id === r.propertyId) || {};
        return { ...r, ...ext, property: prop };
      })
      .filter(r => r.rentAmount > 0)
      .filter(r => selectedProp === "all" || r.propertyId === selectedProp)
      .sort((a, b) => (a.property.name || "").localeCompare(b.property.name || "") || (a.unit || "").localeCompare(b.unit || ""));
  }, [residents, residentsExtended, properties, selectedProp]);

  const setEdit = useCallback((resId, field, value) => {
    setEdits(prev => ({ ...prev, [resId]: { ...(prev[resId] || {}), [field]: value } }));
  }, []);

  const minDays = delivery === "mail" ? 35 : 30;

  const handleGenerate = useCallback((resident) => {
    const edit = edits[resident.id] || {};
    const newRent = parseFloat(edit.newRent);
    if (!newRent || newRent <= 0) { alert("Enter a rent increase percentage."); return; }
    if (!effectiveDate) { alert("Set an effective date for the increase."); return; }

    const currentRent = resident.rentAmount || 0;
    const increase = pct(currentRent, newRent);
    const noticeDays = requiredNoticeDays(increase);
    const dBy = deliverByDate(effectiveDate, noticeDays, delivery);
    const today = todayPT();

    if (dBy < today) {
      const extra = delivery === "mail" ? MAIL_EXTRA_DAYS : 0;
      const label = delivery === "mail" ? `${noticeDays} days' notice plus ${MAIL_EXTRA_DAYS} mailing days` : `${noticeDays} days' notice`;
      alert(`This ${increase.toFixed(1)}% increase requires ${label}. The notice must be ${delivery === "mail" ? "mailed" : "delivered"} by ${fmtDate(dBy)}, which has already passed. Choose a later effective date.`);
      return;
    }

    const newTenantPortion = parseFloat(edit.newTenantPortion) || (newRent - (resident.hapPayment || 0));
    const newHapPayment = parseFloat(edit.newHapPayment) || (newRent - newTenantPortion);
    const prop = resident.property || {};

    const html = generateLetterHtml(
      resident, prop, currentRent, newRent, effectiveDate, noticeDays,
      resident.tenantPortion || 0, newTenantPortion,
      resident.hapPayment || 0, newHapPayment,
      delivery, narrative
    );

    const w = window.open("", "_blank");
    if (w) {
      w.document.write(html);
      w.document.close();
    }
  }, [edits, effectiveDate, delivery, narrative]);

  const handleGenerateAll = useCallback(() => {
    if (!effectiveDate) { alert("Set an effective date first."); return; }
    const withEdits = activeResidents.filter(r => {
      const e = edits[r.id];
      return e && parseFloat(e.newRent) > 0;
    });
    if (withEdits.length === 0) { alert("Enter a rent increase percentage for at least one resident."); return; }
    withEdits.forEach(r => handleGenerate(r));
  }, [activeResidents, edits, effectiveDate, handleGenerate]);

  const applyUniformIncrease = useCallback((pctIncrease) => {
    const newEdits = {};
    activeResidents.forEach(r => {
      const current = r.rentAmount || 0;
      const newRent = Math.round(current * (1 + pctIncrease / 100) * 100) / 100;
      const hapPortion = r.hapPayment || 0;
      const newTenant = Math.round((newRent - hapPortion) * 100) / 100;
      newEdits[r.id] = { pct: String(pctIncrease), newRent: String(newRent), newTenantPortion: String(newTenant), newHapPayment: String(hapPortion) };
    });
    setEdits(prev => ({ ...prev, ...newEdits }));
  }, [activeResidents]);

  const [uniformPct, setUniformPct] = useState("");

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16 }}>
        <button onClick={onBack} style={{ ...s.btn("ghost"), fontSize: 13 }}>← Back</button>
        <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 20 : 24, margin: 0 }}>Rent Increase Notices</h1>
      </div>

      <div style={s.card}>
        <div style={{ fontWeight: 700, marginBottom: 12, fontSize: 15 }}>Increase Settings</div>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "flex-end" }}>
          <div>
            <label style={s.label}>Effective Date</label>
            <input type="date" style={s.mInput(mobile)} value={effectiveDate} onChange={e => setEffectiveDate(e.target.value)}
              min={addDays(todayPT(), minDays)} />
          </div>
          <div>
            <label style={s.label}>Property</label>
            <select style={s.mSelect(mobile)} value={selectedProp} onChange={e => setSelectedProp(e.target.value)}>
              <option value="all">All Properties</option>
              {properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label style={s.label}>Delivery</label>
            <select style={s.mSelect(mobile)} value={delivery} onChange={e => setDelivery(e.target.value)}>
              <option value="hand">Hand delivery</option>
              <option value="mail">Mail</option>
            </select>
          </div>
          <div>
            <label style={s.label}>Apply % to All</label>
            <div style={{ display: "flex", gap: 6 }}>
              <input type="number" step="0.1" min="0" max="10" style={{ ...s.mInput(mobile), width: 80 }} placeholder="e.g. 5"
                value={uniformPct} onChange={e => setUniformPct(e.target.value)} />
              <button style={s.btn("ghost")} onClick={() => { const p = parseFloat(uniformPct); if (p > 0) applyUniformIncrease(p); }}>Apply</button>
            </div>
          </div>
        </div>
        {effectiveDate && (() => {
          const by30 = deliverByDate(effectiveDate, 30, delivery);
          const by90 = deliverByDate(effectiveDate, 90, delivery);
          const verb = delivery === "mail" ? "mail" : "deliver";
          const extra = delivery === "mail" ? " + 5 mailing" : "";
          return (
            <div style={{ marginTop: 12, fontSize: 13, color: T.muted }}>
              For ≤10% increases: {verb} by <strong style={{ color: T.text }}>{fmtDate(by30)}</strong> (30 days{extra}).
              {" "}For &gt;10%: {verb} by <strong style={{ color: T.text }}>{fmtDate(by90)}</strong> (90 days{extra}).
            </div>
          );
        })()}
      </div>

      <div style={{ ...s.card, marginTop: 16 }}>
        <div style={{ fontWeight: 700, marginBottom: 8, fontSize: 15 }}>Additional Notes</div>
        <p style={{ fontSize: 13, color: T.muted, margin: "0 0 8px" }}>This text will appear in every letter, between the rent table and the standard language.</p>
        <textarea style={{ ...s.mInput(mobile), width: "100%", minHeight: 80, resize: "vertical", fontFamily: "inherit" }}
          value={narrative} onChange={e => setNarrative(e.target.value)}
          placeholder="e.g. This increase reflects the annual adjustment permitted under your lease agreement and California law..." />
      </div>

      <div style={{ ...s.card, marginTop: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Residents ({activeResidents.length})</div>
          <button style={s.btn("primary")} onClick={handleGenerateAll}>Generate All Letters</button>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr>
                {["Resident", "Unit", "Current Rent", "Increase %", "New Rent", "Tenant Portion", "HAP", "Notice", ""].map(h =>
                  <th key={h} style={{ ...s.th, padding: "8px 10px", whiteSpace: "nowrap" }}>{h}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {activeResidents.map(r => {
                const edit = edits[r.id] || {};
                const newRent = parseFloat(edit.newRent) || 0;
                const increase = newRent > 0 ? pct(r.rentAmount, newRent) : 0;
                const noticeDays = newRent > 0 ? requiredNoticeDays(increase) : 30;
                const overCap = increase > 10;
                const pctVal = edit.pct ?? "";
                return (
                  <tr key={r.id} style={{ borderBottom: `1px solid ${T.borderLight}` }}>
                    <td style={{ padding: "8px 10px" }}>
                      <div style={{ fontWeight: 600 }}>{r.name}</div>
                      <div style={{ fontSize: 12, color: T.muted }}>{r.property?.name}</div>
                    </td>
                    <td style={{ padding: "8px 10px" }}>{r.unit}</td>
                    <td style={{ padding: "8px 10px", fontVariantNumeric: "tabular-nums" }}>{fmtMoney(r.rentAmount)}</td>
                    <td style={{ padding: "8px 10px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
                        <input type="number" step="0.1" min="0" style={{ ...s.mInput(mobile), width: 70, textAlign: "right" }}
                          value={pctVal} placeholder="0"
                          onChange={e => {
                            const val = e.target.value;
                            const p = parseFloat(val);
                            const current = r.rentAmount || 0;
                            setEdit(r.id, "pct", val);
                            if (!isNaN(p) && p >= 0 && current > 0) {
                              const nr = Math.round(current * (1 + p / 100) * 100) / 100;
                              const hap = r.hapPayment || 0;
                              setEdit(r.id, "newRent", String(nr));
                              setEdit(r.id, "newTenantPortion", String(Math.round((nr - hap) * 100) / 100));
                              setEdit(r.id, "newHapPayment", String(hap));
                            } else {
                              setEdit(r.id, "newRent", "");
                            }
                          }} />
                        <span style={{ fontSize: 13, color: T.muted }}>%</span>
                      </div>
                    </td>
                    <td style={{ padding: "8px 10px", fontVariantNumeric: "tabular-nums", fontWeight: newRent > 0 ? 600 : 400, color: overCap ? T.danger : T.text }}>
                      {newRent > 0 ? fmtMoney(newRent) : "—"}
                    </td>
                    <td style={{ padding: "8px 10px", fontSize: 12, color: T.muted }}>
                      {newRent > 0 ? fmtMoney(parseFloat(edit.newTenantPortion) || (newRent - (r.hapPayment || 0))) : fmtMoney(r.tenantPortion)}
                    </td>
                    <td style={{ padding: "8px 10px", fontSize: 12, color: T.muted }}>
                      {fmtMoney(r.hapPayment)}
                    </td>
                    <td style={{ padding: "8px 10px", fontSize: 12 }}>
                      {newRent > 0 ? `${noticeDays} days` : "—"}
                    </td>
                    <td style={{ padding: "8px 10px" }}>
                      {newRent > 0 && effectiveDate && (
                        <button style={{ ...s.btn("ghost"), fontSize: 12 }} onClick={() => handleGenerate(r)}>Letter</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div style={{ ...s.card, marginTop: 16, fontSize: 13, color: T.muted, lineHeight: 1.6 }}>
        <div style={{ fontWeight: 700, color: T.text, marginBottom: 8 }}>California Rent Increase Requirements</div>
        <ul style={{ margin: 0, paddingLeft: 20 }}>
          <li><strong>AB 1482 Cap:</strong> Maximum increase is 5% + local CPI, or 10%, whichever is lower.</li>
          <li><strong>30-day notice</strong> required for increases of 10% or less.</li>
          <li><strong>90-day notice</strong> required for increases over 10% (applies to AB 1482-exempt properties only).</li>
          <li><strong>Hand delivery:</strong> Notice period starts the day the notice is delivered.</li>
          <li><strong>Mailing:</strong> Add 5 calendar days when serving by mail within California (Civ. Code § 827).</li>
          <li><strong>Section 8 / HAP:</strong> Total rent changes are subject to housing authority approval. The tenant portion may be adjusted separately by the agency.</li>
          <li>Letters open in a new window for printing. Use File → Print or Ctrl/Cmd+P.</li>
        </ul>
      </div>
    </div>
  );
}
