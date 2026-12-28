import { useState } from "react";
import { readXlsx } from "./lib/xlsxRead";
import { parseWorkbook, buildPlan, planFingerprint, runPlan } from "./lib/importResidents";
import { fetchImportSnapshot, importWrites } from "./lib/data";
import { todayPT, monthPT } from "./lib/dates";

const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const countText = (c) => [
  plural(c.units, "unit"), plural(c.residents, "resident"), plural(c.leases, "lease"), plural(c.household, "household member"),
].join(", ");

// Admin → Residents → Import. The spreadsheet is read in the browser; nothing
// is saved until Import is pressed, and nobody is emailed.
export default function ImportResidents({ mobile, T, s, onDone, onBack, preview }) {
  const [fileName, setFileName] = useState("");
  const [parsed, setParsed] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [plan, setPlan] = useState(null);
  const [trackFrom, setTrackFrom] = useState(monthPT());
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState(null); // { tone, text }

  const makePlan = (p, snap, month) => buildPlan(p, snap, { today: todayPT(), trackFrom: month });
  const validMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(trackFrom);

  const chooseFile = async (file) => {
    if (!file) return;
    setNotice(null); setPlan(null); setParsed(null); setFileName(file.name); setBusy("Checking the spreadsheet...");
    try {
      const p = parseWorkbook(await readXlsx(file));
      if (!p.units.length && !p.household.length) throw new Error("The spreadsheet has no rows filled in.");
      const snap = await fetchImportSnapshot();
      setParsed(p); setSnapshot(snap); setPlan(makePlan(p, snap, trackFrom));
    } catch (err) {
      setNotice({ tone: "danger", text: err.message || "The file could not be checked." });
    } finally { setBusy(""); }
  };

  const changeMonth = (m) => {
    setTrackFrom(m);
    if (parsed && /^\d{4}-(0[1-9]|1[0-2])$/.test(m)) setPlan(makePlan(parsed, snapshot, m));
  };

  const doImport = async () => {
    setNotice(null); setBusy("Checking for changes...");
    let wrote = false;
    try {
      // Someone may have added a resident since the preview: check again first.
      const snap = await fetchImportSnapshot();
      const fresh = makePlan(parsed, snap, trackFrom);
      setSnapshot(snap);
      if (planFingerprint(fresh) !== planFingerprint(plan)) {
        setPlan(fresh);
        setNotice({ tone: "warn", text: "HomeBase changed since this preview was made. The preview is now up to date. Nothing was imported; check it and press Import again." });
        return;
      }
      wrote = true;
      const done = await runPlan(fresh, importWrites, d => setBusy(`Importing... ${countText(d)}`));
      setPlan(null); setParsed(null); setFileName("");
      setNotice({ tone: "success", text: `Imported ${countText(done)}. No one was emailed.` });
    } catch (err) {
      setPlan(null); setParsed(null);
      setNotice({
        tone: "danger",
        text: err.done
          ? `The import stopped at ${err.where}: ${err.message}. Added before it stopped: ${countText(err.done)}. Choose the same file again to see what is left; what was already added will be skipped.`
          : err.message || "The import could not start.",
      });
    } finally {
      setBusy("");
      if (wrote && onDone) await onDone();
    }
  };

  const tones = { danger: [T.dangerDim, T.danger], warn: [T.warnDim, T.warn], success: [T.successDim, T.success] };
  const Notice = ({ tone, children }) => (
    <div role="status" style={{ background: tones[tone][0], color: tones[tone][1], borderRadius: T.radiusSm, padding: "12px 16px", marginBottom: 16, fontSize: 14 }}>{children}</div>
  );

  const result = (r) => {
    if (r.errors.length) return s.badge(T.dangerDim, T.danger);
    return r.adds ? s.badge(T.successDim, T.success) : s.badge(T.dimLight, T.muted);
  };
  const view = plan && [
    ...plan.rows.map(r => {
      const adds = [r.newUnit && "unit", r.resident && "resident", r.lease && "lease"].filter(Boolean).join(", ");
      return { ...r, k: `u${r.line}`, adds, where: `Row ${r.line}` };
    }),
    ...plan.household.map(h => ({ ...h, k: `h${h.line}`, adds: h.already ? "" : "household member", where: `Household row ${h.line}` })),
  ].sort((a, b) => (b.errors.length > 0) - (a.errors.length > 0));
  const sum = plan?.summary;
  const canImport = plan && snapshot?.ready && !sum.errors && sum.total > 0 && !busy && validMonth && !preview;

  return (
    <div>
      <button onClick={onBack} disabled={!!busy} style={{ ...s.btn("ghost"), fontSize: 13, marginBottom: 14 }}>← Residents</button>
      <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>Import units and tenants</h1>
      <p style={s.sectionSub}>Add units, tenants, leases and household members from one spreadsheet. Records already in HomeBase are left as they are, and no one is emailed.</p>

      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}

      <div style={s.card}>
        <div style={{ fontWeight: 600, marginBottom: 6 }}>1. Fill in the spreadsheet</div>
        <p style={{ fontSize: 14, color: T.muted, margin: "0 0 12px" }}>One row per unit. For a vacant unit, leave the tenant columns blank. Property names must match the names in HomeBase.</p>
        <a href="/homebase-import-blank.xlsx" download style={{ ...s.btn("ghost"), display: "inline-block", textDecoration: "none" }}>Download blank spreadsheet</a>
      </div>

      <div style={s.card}>
        <div style={{ fontWeight: 600, marginBottom: 12 }}>2. Check it</div>
        <div style={{ ...s.grid("1fr 1fr", mobile) }}>
          <div>
            <label style={s.label} htmlFor="import-month">Start tracking rent from</label>
            <input id="import-month" type="month" value={trackFrom} disabled={!!busy} onChange={e => changeMonth(e.target.value)} style={s.mInput(mobile)} />
            <p style={{ fontSize: 13, color: T.muted, margin: "6px 0 0" }}>The first month whose payments will be recorded in HomeBase. Earlier months will not show as unpaid. Put anything owed from before then in Starting balance.</p>
          </div>
          <div>
            <label style={s.label} htmlFor="import-file">Completed spreadsheet (.xlsx)</label>
            <input id="import-file" type="file" accept=".xlsx" disabled={!!busy} onChange={e => { const f = e.target.files[0]; e.target.value = ""; chooseFile(f); }} style={{ ...s.mInput(mobile) }} />
            {fileName && <p style={{ fontSize: 13, color: T.muted, margin: "6px 0 0" }}>{fileName}</p>}
          </div>
        </div>
        {busy && <p role="status" style={{ fontSize: 14, color: T.muted, margin: "14px 0 0" }}>{busy}</p>}
      </div>

      {plan && (
        <div style={s.card}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>3. Review and import</div>
          <p style={{ fontSize: 14, margin: "0 0 14px" }}>
            {sum.errors
              ? `${plural(sum.errors, "row has a problem", "rows have problems")}. Fix the spreadsheet and choose it again. Nothing has been imported.`
              : sum.total ? `Will add ${countText(sum)}.` : "Everything in this spreadsheet is already in HomeBase."}
            {sum.unchanged > 0 && sum.total > 0 && ` ${plural(sum.unchanged, "unit")} already in HomeBase will be skipped.`}
          </p>
          {!snapshot.ready && <Notice tone="warn">One setup step is left: run supabase/import-residents.sql in the Supabase SQL editor. You can check spreadsheets until then, but not import.</Notice>}
          {parsed.missing.length > 0 && <Notice tone="warn">Columns not found, so they will be blank: {parsed.missing.join(", ")}.</Notice>}
          <div style={{ overflowX: "auto", marginBottom: 16 }}>
            <table style={s.table}>
              <thead><tr>{["Row", "Property", "Unit", "Name", "Result", "Notes"].map(h => <th key={h} style={{ ...s.th, padding: "8px 12px" }}>{h}</th>)}</tr></thead>
              <tbody>
                {view.map(r => (
                  <tr key={r.k}>
                    {[r.where, r.propertyName, r.unit, r.name || "Vacant"].map((c, i) => <td key={i} style={{ ...s.td, padding: "10px 12px", whiteSpace: i === 0 ? "nowrap" : undefined }}>{c}</td>)}
                    <td style={{ ...s.td, padding: "10px 12px" }}><span style={{ ...result(r), whiteSpace: "normal" }}>{r.errors.length ? "Problem" : r.adds ? `Add ${r.adds}` : "Already there"}</span></td>
                    <td style={{ ...s.td, padding: "10px 12px", fontSize: 13, minWidth: 200 }}>
                      {r.errors.map((e, i) => <div key={"e" + i} style={{ color: T.danger }}>{e}</div>)}
                      {r.warnings.map((w, i) => <div key={"w" + i} style={{ color: T.muted }}>{w}</div>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button onClick={doImport} disabled={!canImport} style={{ ...s.mBtn("primary", mobile), opacity: canImport ? 1 : 0.5, cursor: canImport ? "pointer" : "not-allowed" }}>Import</button>
        </div>
      )}
    </div>
  );
}
