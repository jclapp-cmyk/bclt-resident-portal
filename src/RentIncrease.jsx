import { useState, useMemo, useCallback } from "react";
import { todayPT, addDays } from "./lib/dates";
import BCLT_LOGO from "./lib/bcltLogo";
import { generateRentIncreaseDocx } from "./lib/generateDocx";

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


export default function RentIncrease({ mobile, T, s, residents, residentsExtended, properties, onDone, onBack }) {
  const [effectiveDate, setEffectiveDate] = useState("");
  const [edits, setEdits] = useState({});
  const [selectedProp, setSelectedProp] = useState("all");
  const [delivery, setDelivery] = useState("hand");
  const [narrative, setNarrative] = useState("");
  const [signedBy, setSignedBy] = useState("");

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

  const downloadDocx = useCallback(async (residentList) => {
    if (!effectiveDate) { alert("Set an effective date first."); return; }
    const withEdits = residentList.filter(r => {
      const e = edits[r.id];
      return e && parseFloat(e.newRent) > 0;
    });
    if (withEdits.length === 0) { alert("Enter a rent increase percentage for at least one resident."); return; }

    const today = todayPT();
    for (const r of withEdits) {
      const e = edits[r.id] || {};
      const nr = parseFloat(e.newRent);
      const cur = r.rentAmount || 0;
      const inc = pct(cur, nr);
      const nd = requiredNoticeDays(inc);
      const dBy = deliverByDate(effectiveDate, nd, delivery);
      if (dBy < today) {
        const label = delivery === "mail" ? `${nd} days' notice plus ${MAIL_EXTRA_DAYS} mailing days` : `${nd} days' notice`;
        alert(`${r.name}: ${inc.toFixed(1)}% increase requires ${label}. Must be ${delivery === "mail" ? "mailed" : "delivered"} by ${fmtDate(dBy)}, which has passed. Choose a later effective date.`);
        return;
      }
    }

    const count = await generateRentIncreaseDocx(withEdits, edits, effectiveDate, narrative, signedBy, BCLT_LOGO);
    if (count) alert(`Downloaded ${count} rent increase notice${count > 1 ? "s" : ""} as Word document.`);
  }, [edits, effectiveDate, delivery, narrative, signedBy]);

  const applyUniformIncrease = useCallback((pctIncrease) => {
    const newEdits = {};
    activeResidents.forEach(r => {
      const current = r.rentAmount || 0;
      const newRent = Math.round(current * (1 + pctIncrease / 100) * 100) / 100;
      newEdits[r.id] = { pct: String(pctIncrease), newRent: String(newRent) };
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
            <label style={s.label}>Signed by</label>
            <input type="text" style={{ ...s.mInput(mobile), width: 160 }} value={signedBy} onChange={e => setSignedBy(e.target.value)}
              placeholder="Your name" />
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
          <button style={s.btn("primary")} onClick={() => downloadDocx(activeResidents)}>Download All Letters</button>
        </div>

        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr>
                {["Resident", "Unit", "Current Rent", "Increase %", "New Rent", "Notice", ""].map(h =>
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
                              setEdit(r.id, "newRent", String(nr));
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
                    <td style={{ padding: "8px 10px", fontSize: 12 }}>
                      {newRent > 0 ? `${noticeDays} days` : "—"}
                    </td>
                    <td style={{ padding: "8px 10px" }}>
                      {newRent > 0 && effectiveDate && (
                        <button style={{ ...s.btn("ghost"), fontSize: 12 }} onClick={() => downloadDocx([r])}>Letter</button>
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
          <li>Letters download as a Word document (.docx) with one letter per page.</li>
        </ul>
      </div>
    </div>
  );
}
