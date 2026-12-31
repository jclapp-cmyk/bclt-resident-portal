import { useState, useCallback, useEffect, useRef, useMemo } from "react";
import { QRCodeCanvas } from "qrcode.react";
import { fetchProperties, fetchResidents, fetchResidentsExtended, fetchLeaseDocsByResident, fetchRentLedger, fetchRentPayments, recordPayment, recordDeposit, fetchMaintenanceRequests, insertMaintenanceRequest, updateMaintenanceRequest, fetchVendors, insertVendor, updateVendor, fetchUnitInspections, insertUnitInspection, updateUnitInspection, deleteUnitInspection, fetchRegInspections, insertRegInspection, updateRegInspection, deleteRegInspection, fetchThreads, fetchMessages, insertThread, insertMessage, updateThread as updateThreadDb, setThreadsArchived, fetchComplianceDocs, fetchOnboardingWorkflows, insertOnboardingWorkflow, updateOnboardingWorkflow, insertResident, insertLease, uploadLeaseFile, getLeaseFileUrl, deleteLeaseFile, uploadInspectionAttachment, getInspectionAttachmentUrl, deleteInspectionAttachment, insertLeaseDocument, deleteLeaseDocument, fetchAuditLog, insertProperty, insertUnit, fetchUnits, updateProperty, updateUnit, deleteUnit, updateResident, updateResidentContact, fetchEmergencyContacts, saveEmergencyContact, deleteEmergencyContact, deleteResident, updateLease, fetchResidentLease, fetchHouseholdMembers, fetchHouseholdCounts, insertHouseholdMember, updateHouseholdMember, deleteHouseholdMember, fetchStaffMembers, insertStaffMember, updateStaffMember, deleteStaffMember, deleteProperty, deleteThread as deleteThreadFromDb, fetchAllUnits, fetchInspectionChecklists, fetchIncomeCertifications, insertIncomeCertification, updateIncomeCertification, fetchTICMembers, insertTICMember, updateTICMember, deleteTICMember, fetchTICIncome, insertTICIncome, updateTICIncome, deleteTICIncome, fetchTICAssets, insertTICAsset, updateTICAsset, deleteTICAsset, fetchAMIReference, fetchRentLimits, uploadTICDocument, getTICDocumentUrl, fetchEmailTemplates, updateEmailTemplate, insertEmailTemplate, deleteEmailTemplate, fetchAllDeposits, fetchTenantDeposits, insertTenantDeposit, updateTenantDeposit, deleteTenantDeposit, fetchAdminNotes, insertAdminNote, deleteAdminNote, uploadMessageAttachment, uploadMaintenancePhoto, fetchPropertyDocuments, uploadPropertyDocument, getPropertyDocumentUrl, deletePropertyDocument } from "./lib/data";
import { signInWithMagicLink, signInWithEmailCode, signOut, onAuthStateChange, getCurrentSession, fetchProfile, fetchUserProfiles, inviteUser, updateUserProfile, deleteUserProfile } from "./lib/auth";
import { sendNotification, sendSMS, sendBoth, getAuthHeaders } from "./lib/notify";
import { supabase } from "./lib/supabase";
import { I18nProvider, useI18n, TRANSLATIONS } from "./lib/i18n";
import { todayPT, monthPT, ymd, addDays, asDate } from "./lib/dates";
import ImportResidents from "./ImportResidents";
import RentIncrease from "./RentIncrease";
import { INSPECTION_TYPES, inspectionType, typeOf, typeLabel, isOpen, isDone, isSkipped, resultLabel, resultTone, OPTIONS, optionLabel, isChoice, answerTone, isFlagged, needsNote, buildForm, formFor, answersFor, summarize, maintenanceCategory, dueInspections } from "./lib/inspectionForms";

// HEIC files (default iPhone photo format) don't render in <img> on
// Chrome/Firefox/Edge — only Safari. Convert client-side to JPEG so
// uploaded photos display reliably anywhere admins might view them.
// Lazy-loaded so the ~700KB library only ships when needed.
async function convertHeicIfNeeded(file) {
  if (!file) return file;
  const name = (file.name || "").toLowerCase();
  const type = (file.type || "").toLowerCase();
  const isHeic = type.includes("heic") || type.includes("heif") || name.endsWith(".heic") || name.endsWith(".heif");
  if (!isHeic) return file;
  try {
    const { default: heic2any } = await import("heic2any");
    const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.85 });
    const blob = Array.isArray(out) ? out[0] : out;
    const newName = name.replace(/\.heic$|\.heif$/i, ".jpg");
    return new File([blob], newName, { type: "image/jpeg", lastModified: Date.now() });
  } catch (err) {
    console.warn("HEIC conversion failed, uploading original:", err);
    return file;
  }
}

/* ═══════════════════════════════════════════════════════════
   BCLT RESIDENT PORTAL — Affordable Housing / Section 8
   Full interactive portal with Supabase backend
   Roles: Resident, Admin/Management, Maintenance Staff
   ═══════════════════════════════════════════════════════════ */

// ── DATA DEFAULTS ──

const getProperty = (id) => LIVE_PROPERTIES.find(p => p.id === id || p._uuid === id) || LIVE_PROPERTIES[0] || {};
const DEFAULT_COMM_PREFS = { preferredChannel: 'email', phone: '', email: '', quietHoursStart: '21:00', quietHoursEnd: '08:00', language: 'en' };
const DEFAULT_LEASE_DOCS = {};
const DEFAULT_ONBOARDING = [];
const LEASE_DOC_TYPES = { lease: "Lease Agreement", addendum: "Addendum", notice: "Notice", income: "Income Verification", id: "ID/SSN", other: "Other" };

const DEFAULT_SETTINGS = {
  property: { manager: "Sarah Chen", managerPhone: "(415) 555-0100", managerEmail: "sarah@bclt.org", officeHours: "Mon-Fri 9am-5pm" },
  notifications: {
    maintenanceAlerts: true, inspectionReminders: true, vendorComplianceAlerts: true,
    rentPaymentUpdates: true, communityAnnouncements: false,
    quietHoursStart: "21:00", quietHoursEnd: "08:00",
  },
  rent: { dueDay: "1", gracePeriodDays: "5", lateFeeAmount: "50", leaseTermDefault: "12", autoRenewal: true },
  maint: { categories: ["Plumbing", "Electrical", "HVAC", "Appliance", "Structural", "Pest", "Other"], defaultPriority: "routine", autoAssign: false, emergencyPhone: "(415) 555-0199", notifyPhones: [] },
  rvFields: [
    { key: "rvMake", label: "RV Make", type: "text", placeholder: "e.g. Winnebago" },
    { key: "rvModel", label: "RV Model", type: "text", placeholder: "e.g. Vista 31BE" },
    { key: "rvYear", label: "RV Year", type: "text", placeholder: "e.g. 2020" },
    { key: "rvLength", label: "RV Length (ft)", type: "text", placeholder: "e.g. 32" },
    { key: "rvLicensePlate", label: "License Plate", type: "text", placeholder: "e.g. 8ABC123" },
    { key: "rvSlideOuts", label: "Slide-Outs", type: "text", placeholder: "e.g. 2" },
    { key: "rvHookups", label: "Hookup Type", type: "select", options: ["Full (Water/Electric/Sewer)", "Partial (Water/Electric)", "Electric Only", "None"] },
    { key: "rvCondition", label: "Condition", type: "select", options: ["Excellent", "Good", "Fair", "Needs Repair"] },
  ],
};

// Live data bindings — start as mock, updated by Supabase fetch in App
let LIVE_PROPERTIES = [];
let LIVE_RESIDENTS = [];
let LIVE_RESIDENTS_EXTENDED = {};
let LIVE_RENT_LEDGER = [];
// The ledger spans every month back to each lease's start, but payments were
// only ever recorded from the month the portal went live. Summing balance over
// all of it reports years of "outstanding" rent that is really absent history.
// Anything aggregating arrears across months must scope to this cutoff.
// Rent is due on the 1st with a grace period; a month is not in arrears until
// that window closes. On the 1st of September, unpaid September rent is simply
// due, not late, so the current month is excluded from arrears until day 8.
const RENT_GRACE_DAYS = 7;
const ymOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const lastDueMonth = () => {
  const now = new Date();
  if (now.getDate() > RENT_GRACE_DAYS) return ymOf(now);
  return ymOf(new Date(now.getFullYear(), now.getMonth() - 1, 1));
};
const inGracePeriod = (month) => month === ymOf(new Date()) && new Date().getDate() <= RENT_GRACE_DAYS;

// The ledger reaches back to each lease's start, which for the trend chart means
// 100+ points, almost all zero, and an unreadable axis. Show a rolling year, and
// never earlier than the first recorded payment.
const TREND_MONTHS = 12;
const trendStart = () => {
  const now = new Date();
  const floor = ymOf(new Date(now.getFullYear(), now.getMonth() - (TREND_MONTHS - 1), 1));
  const start = getArrearsStart();
  return floor > start ? floor : start;
};

const getArrearsStart = () => LIVE_RENT_PAYMENTS.reduce(
  (min, p) => (p.month && p.month < min ? p.month : min),
  monthPT()
);
const scopeToArrears = (ledger) => {
  const start = getArrearsStart();
  const end = lastDueMonth();
  return ledger.filter(l => (l.month || "") >= start && (l.month || "") <= end);
};

// Arrears are totalled per resident across the window, then floored once.
// The view floors each month individually, which throws away the credit from a
// resident paying extra to catch up — their balance would never fall. Totals
// here use the raw due/paid fields because getAdjustedLedger folds
// startingBalance into every month's balance; it is added once instead.
// One month's outcome for a resident. Months before payments were ever
// recorded are "No records" rather than "Missed" — the absence is bookkeeping,
// not non-payment.
const rentMonthState = (r, trackedFrom) => {
  if (r.month < trackedFrom) return "No records";
  const d = (r.rentDue || 0) - (r.tenantPaid || 0) - (r.hapReceived || 0);
  if (d < 0) return "Paid +extra";
  if (d === 0) return "Paid";
  if (inGracePeriod(r.month)) return "Due";
  return d < (r.rentDue || 0) ? "Partial" : "Missed";
};

const arrearsByResident = (ledger, residents) => {
  const acc = {};
  scopeToArrears(ledger).forEach(l => {
    // Deliberately not spreading the ledger row: a per-month status, month and
    // amounts have no meaning on a cumulative total and were being rendered.
    if (!acc[l.residentId]) acc[l.residentId] = { residentId: l.residentId, name: l.name, unit: l.unit, propertyId: l.propertyId, due: 0, paid: 0, balance: 0, monthsBehind: 0 };
    const due = l.rentDue || 0;
    const paid = (l.tenantPaid || 0) + (l.hapReceived || 0);
    acc[l.residentId].due += due;
    acc[l.residentId].paid += paid;
    if (due - paid > 0) acc[l.residentId].monthsBehind++;
  });
  (residents || []).forEach(r => {
    const sb = r.startingBalance || 0;
    if (!sb) return;
    if (!acc[r.id]) acc[r.id] = { residentId: r.id, name: r.name, unit: r.unit, propertyId: r.propertyId, due: 0, paid: 0, balance: 0, monthsBehind: 0 };
    acc[r.id].due += sb;
  });
  return Object.values(acc).map(a => ({ ...a, balance: Math.max(0, a.due - a.paid) }));
};
const totalArrears = (ledger, residents) => arrearsByResident(ledger, residents).reduce((s, a) => s + a.balance, 0);

const getAdjustedLedger = () => LIVE_RENT_LEDGER.map(entry => {
  const res = LIVE_RESIDENTS.find(r => r.id === entry.residentId);
  const sb = res?.startingBalance || 0;
  if (!sb) return entry;
  const bal = Math.max(0, sb + entry.rentDue - entry.tenantPaid - entry.hapReceived);
  const status = bal === 0 ? "paid" : (entry.tenantPaid + entry.hapReceived > 0) ? "partial" : "outstanding";
  return { ...entry, balance: bal, startingBalance: sb, status };
});
let LIVE_REG_INSPECTIONS = [];
let LIVE_DEPOSITS = [];
let LIVE_RENT_PAYMENTS = [];
let LIVE_USER_PROFILES = [];
let LIVE_COMPLIANCE_DOCS = [];

// ── DESIGN TOKENS (Light Theme) ──────────────────────────────

const THEMES = {
  // Neutral and flat: white content, a quiet grey sidebar, hairline borders,
  // and one green accent for actions and the current page.
  light: {
    bg: "#F7F7F6", surface: "#FFFFFF", surfaceHover: "#F2F2F0", card: "#FFFFFF",
    border: "#E6E6E3", borderLight: "#EFEFEC", accent: "#1E6B56", accentDim: "rgba(30,107,86,0.08)",
    accentLight: "#E8F2EE",
    success: "#1A7F4B", successDim: "rgba(26,127,75,0.09)", successLight: "#E7F4EC",
    warn: "#B25E09", warnDim: "rgba(178,94,9,0.09)", warnLight: "#FBF1E4",
    danger: "#C2362B", dangerDim: "rgba(194,54,43,0.08)", dangerLight: "#FBEAE8",
    info: "#2563A8", infoDim: "rgba(37,99,168,0.08)", infoLight: "#E9F0F8",
    text: "#18181B", muted: "#6B6B70", dim: "#9E9EA4", dimLight: "rgba(120,120,128,0.10)",
    white: "#FFFFFF", successBorder: "rgba(26,127,75,0.22)",
    shadow: "none",
  },
  dark: {
    bg: "#111113", surface: "#18181B", surfaceHover: "#222226", card: "#18181B",
    border: "#2A2A2F", borderLight: "#232327", accent: "#5FBF9F", accentDim: "rgba(95,191,159,0.12)",
    accentLight: "#1A2C26",
    success: "#4ADE80", successDim: "rgba(74,222,128,0.12)", successLight: "#16291D",
    warn: "#F5A524", warnDim: "rgba(245,165,36,0.12)", warnLight: "#2E2414",
    danger: "#F87171", dangerDim: "rgba(248,113,113,0.12)", dangerLight: "#311A1A",
    info: "#60A5FA", infoDim: "rgba(96,165,250,0.12)", infoLight: "#172434",
    text: "#EDEDEF", muted: "#A1A1AA", dim: "#71717A", dimLight: "rgba(113,113,122,0.20)",
    white: "#FFFFFF", successBorder: "rgba(74,222,128,0.22)",
    shadow: "none",
  },
};

const T = Object.fromEntries(Object.keys(THEMES.light).map(k => [k, `var(--t-${k})`]));
T.radius = 12;
T.radiusSm = 8;

const FONT_BODY = "'Inter', -apple-system, BlinkMacSystemFont, system-ui, sans-serif";
// Headings and figures use the body face; kept separate so they can diverge.
const FONT_DISPLAY = FONT_BODY;

// Maintenance status helpers — recognise both legacy ("submitted"/"completed")
// and new pipeline ("new"/"needs-info"/"todo"/"in-progress"/"done"/"rejected").
const MAINT_OPEN = (m) => m && m.status !== "done" && m.status !== "completed" && m.status !== "rejected";
const MAINT_DONE = (m) => m && (m.status === "done" || m.status === "completed");
const MAINT_AWAITING = (m) => m && (m.status === "new" || m.status === "needs-info" || m.status === "submitted");
const MAINT_ACTIVE_WO = (m) => m && (m.status === "todo" || m.status === "in-progress");
const MAINT_INPROGRESS = (m) => m && m.status === "in-progress";

const STATUS_COLORS = {
  // legacy values (back-compat)
  submitted: { bg: T.infoDim, text: T.info, label: "Submitted" },
  completed: { bg: T.successDim, text: T.success, label: "Completed" },
  // new pipeline
  new: { bg: T.infoDim, text: T.info, label: "New" },
  "needs-info": { bg: T.warnDim, text: T.warn, label: "Needs Info" },
  rejected: { bg: T.dangerDim, text: T.danger, label: "Rejected" },
  todo: { bg: T.dimLight, text: T.muted, label: "To Do" },
  "in-progress": { bg: T.warnDim, text: T.warn, label: "In Progress" },
  done: { bg: T.successDim, text: T.success, label: "Done" },
};

const PRIORITY_COLORS = {
  critical: { bg: T.dangerDim, text: T.danger }, urgent: { bg: T.warnDim, text: T.warn },
  routine: { bg: T.infoDim, text: T.info }, low: { bg: T.dimLight, text: T.muted },
};

// ── RESPONSIVE HOOK ──────────────────────────────────────

const useIsMobile = (breakpoint = 768) => {
  const [mobile, setMobile] = useState(() => window.innerWidth < breakpoint);
  useEffect(() => {
    const handler = () => setMobile(window.innerWidth < breakpoint);
    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  }, [breakpoint]);
  return mobile;
};

// ── ICONS ─────────────────────────────────────────────────
// Line icons drawn in the current text color, replacing emoji in navigation.
const ICON_PATHS = {
  home: <><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9v11a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9" /></>,
  building: <><rect x="4" y="3" width="16" height="18" rx="1.5" /><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21v-3h4v3" /></>,
  wrench: <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3.6 17.4a1.4 1.4 0 0 0 0 2l1 1a1.4 1.4 0 0 0 2 0l5.7-5.7a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.3-.4-.4-2.3z" />,
  message: <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l.9-4.4A8 8 0 1 1 20 12z" />,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20v-.5A4.5 4.5 0 0 1 7 15h4a4.5 4.5 0 0 1 4.5 4.5v.5" /><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 15.2a4.5 4.5 0 0 1 3 4.3v.5" /></>,
  finance: <><path d="M12 3v18" /><path d="M16.5 7.5c-.7-1.2-2.3-2-4.5-2-2.5 0-4 1.2-4 3s1.5 2.6 4 3.2 4 1.4 4 3.3-1.6 3-4 3c-2.3 0-3.9-.9-4.6-2.2" /></>,
  card: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18M7 15h3" /></>,
  clipboard: <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  chart: <path d="M4 20V11M10 20V5M16 20v-6M3 20h18" />,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  briefcase: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18" /></>,
  settings: <><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="18" r="2" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  door: <><path d="M6 21V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17M3 21h18" /><path d="M14 12h.01" strokeWidth="2.5" /></>,
  bell: <><path d="M6 9a6 6 0 1 1 12 0c0 6 2.5 8 2.5 8h-17S6 15 6 9z" /><path d="M10.3 20a1.9 1.9 0 0 0 3.4 0" /></>,
  moon: <path d="M20 13.5A8 8 0 1 1 10.5 4a6.5 6.5 0 0 0 9.5 9.5z" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  more: <><circle cx="5" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="19" cy="12" r="1" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  archive: <><rect x="3" y="4" width="18" height="5" rx="1" /><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" /></>,
  restore: <><path d="M4 12a8 8 0 1 0 2.6-5.9" /><path d="M4 4v4.5h4.5" /></>,
  trash: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />,
};

const Icon = ({ name, size = 20, strokeWidth = 1.75, style }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0, display: "block", ...style }}>
    {ICON_PATHS[name] || ICON_PATHS.more}
  </svg>
);

// Nav ids → icon names, shared by the sidebar and the mobile tab bar.
const NAV_ICONS = {
  dashboard: "home", property: "building", maintenance: "wrench", "work-orders": "wrench",
  communications: "message", messages: "message", residents: "users", financial: "finance",
  rent: "card", recert: "clipboard", inspections: "search", reports: "chart", calendar: "calendar",
  schedule: "calendar", vendors: "briefcase", onboarding: "door", settings: "settings", profile: "user", unit: "door",
};

// Data still tags tiles, empty states and notifications with emoji; draw the
// matching line icon instead. Unmapped emoji render nothing.
const EMOJI_ICONS = {
  "🔧": "wrench", "🛠": "wrench", "💳": "card", "💰": "finance", "💵": "finance", "💬": "message", "📧": "message",
  "🔍": "search", "🔎": "search", "📋": "clipboard", "📄": "clipboard", "📝": "clipboard", "🏠": "door", "🏢": "building",
  "👥": "users", "👤": "user", "📅": "calendar", "📆": "calendar", "📇": "briefcase", "📊": "chart", "⚙️": "settings",
  "🔔": "bell", "🔑": "door", "✅": "clipboard",
};
const EmojiIcon = ({ emoji, size = 20 }) => {
  const name = EMOJI_ICONS[emoji] || EMOJI_ICONS[(emoji || "").replace(/\uFE0F/g, "")];
  return name ? <Icon name={name} size={size} /> : null;
};

// True when a date string is set and falls before today. Used for license and
// insurance expiry warnings.
const isPastDate = (d) => !!d && String(d).slice(0, 10) < todayPT();

// ── REUSABLE COMPONENTS ────────────────────────────────────

const s = {
  page: { minHeight: "100vh", background: T.surface, color: T.text, fontFamily: FONT_BODY, fontSize: 15, lineHeight: 1.5, WebkitFontSmoothing: "antialiased", fontFeatureSettings: "'cv11', 'ss01'" },
  sidebar: { width: 256, background: T.bg, borderRight: `1px solid ${T.border}`, display: "flex", flexDirection: "column", flexShrink: 0, height: "100vh", position: "sticky", top: 0 },
  main: { flex: 1, padding: 40, overflowY: "auto", maxHeight: "100vh" },
  card: { background: T.card, border: `1px solid ${T.border}`, borderRadius: T.radius, padding: 24, marginBottom: 20, boxShadow: T.shadow },
  badge: (bg, color) => ({ display: "inline-block", padding: "2px 8px", borderRadius: 6, fontSize: 13, fontWeight: 500, background: bg, color, whiteSpace: "nowrap" }),
  btn: (variant = "primary") => ({
    padding: "9px 18px", borderRadius: T.radiusSm, border: "none", cursor: "pointer", fontWeight: 600, fontSize: 14, fontFamily: "inherit", transition: "all 0.15s",
    ...(variant === "primary" ? { background: T.accent, color: T.white } :
      variant === "danger" ? { background: T.danger, color: T.white } :
      { background: T.surface, color: T.text, border: `1px solid ${T.border}` }),
  }),
  input: { width: "100%", padding: "10px 13px", borderRadius: T.radiusSm, border: `1px solid ${T.border}`, background: T.surface, color: T.text, fontSize: 15, fontFamily: "inherit", outline: "none", boxSizing: "border-box" },
  select: { padding: "10px 13px", borderRadius: T.radiusSm, border: `1px solid ${T.border}`, background: T.surface, color: T.text, fontSize: 15, fontFamily: "inherit", outline: "none" },
  th: { padding: "10px 16px", textAlign: "left", fontSize: 13, fontWeight: 500, color: T.muted, borderBottom: `1px solid ${T.border}`, background: "transparent", whiteSpace: "nowrap" },
  td: { padding: "14px 16px", borderBottom: `1px solid ${T.borderLight}`, fontSize: 14 },
  table: { width: "100%", borderCollapse: "collapse" },
  sectionTitle: { fontFamily: FONT_DISPLAY, fontSize: 26, fontWeight: 600, letterSpacing: "-0.025em", lineHeight: 1.2, marginBottom: 4, color: T.text },
  sectionSub: { fontSize: 15, color: T.muted, marginBottom: 28 },
  label: { display: "block", fontSize: 14, fontWeight: 500, color: T.text, marginBottom: 6 },
  statCard: (accent, mobile) => ({ background: T.card, border: `1px solid ${T.border}`, borderRadius: T.radius, padding: mobile ? 16 : 22, flex: mobile ? "1 1 100%" : 1, minWidth: mobile ? undefined : 150, boxShadow: T.shadow }),
  grid: (cols, mobile) => ({ display: "grid", gridTemplateColumns: mobile ? "1fr" : cols, gap: mobile ? 12 : 18 }),
  mBtn: (variant, mobile) => {
    const base = s.btn(variant);
    return mobile ? { ...base, minHeight: 44, padding: "12px 20px", fontSize: 15 } : base;
  },
  mInput: (mobile) => mobile ? { ...s.input, minHeight: 44, padding: "12px", fontSize: 16 } : s.input,
  mSelect: (mobile) => mobile ? { ...s.select, minHeight: 44, padding: "12px", fontSize: 16 } : s.select,
};

const Badge = ({ status, type = "status" }) => {
  const { t } = useI18n();
  const map = type === "status" ? STATUS_COLORS : PRIORITY_COLORS;
  const c = map[status] || { bg: T.dimLight, text: T.muted, label: status };
  // Try i18n key first; fall back to whatever the color map provided.
  const key = type === "status" ? `status_${status}` : `priority_${status}`;
  const translated = t(key);
  const display = translated && translated !== key ? translated : (c.label || status);
  return <span style={s.badge(c.bg, c.text)}>{display}</span>;
};

const StatCard = ({ label, value, accent = T.accent, mobile, onClick }) => (
  <div
    onClick={onClick}
    style={{ ...s.statCard(accent, mobile), cursor: onClick ? "pointer" : "default", transition: "transform 0.1s, box-shadow 0.1s" }}
    onMouseEnter={onClick ? (e) => { e.currentTarget.style.transform = "translateY(-1px)"; e.currentTarget.style.boxShadow = "0 4px 12px rgba(0,0,0,0.08)"; } : undefined}
    onMouseLeave={onClick ? (e) => { e.currentTarget.style.transform = ""; e.currentTarget.style.boxShadow = ""; } : undefined}
  >
    <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 13, color: T.muted, marginBottom: 8 }}><span style={{ width: 7, height: 7, borderRadius: 4, background: accent, flexShrink: 0 }} />{label}</div>
    <div style={{ fontSize: mobile ? 24 : 28, fontWeight: 600, letterSpacing: "-0.02em", fontVariantNumeric: "tabular-nums", lineHeight: 1.15 }}>{value}</div>
  </div>
);

const TabBar = ({ tabs, active, onChange, mobile }) => (
  <div style={{ display: "flex", gap: mobile ? 0 : 6, marginBottom: 28, borderBottom: `1px solid ${T.border}`, paddingBottom: 0, overflowX: "auto", overflowY: "hidden", WebkitOverflowScrolling: "touch" }}>
    {tabs.map(tab => {
      // Tab item can be a string (used as both id and label) or { id, label }
      const tid = typeof tab === "string" ? tab : tab.id;
      const tlabel = typeof tab === "string" ? tab : tab.label;
      return (
      <button key={tid} onClick={() => onChange(tid)} style={{
        padding: mobile ? "12px 14px" : "12px 18px", background: "none", border: "none", fontFamily: "inherit", color: active === tid ? T.accent : T.muted,
        fontWeight: active === tid ? 700 : 500, fontSize: mobile ? 14 : 15, cursor: "pointer", whiteSpace: "nowrap",
        borderBottom: active === tid ? `2px solid ${T.accent}` : "2px solid transparent", marginBottom: -1,
        minHeight: mobile ? 44 : undefined, flexShrink: 0,
      }}>{tlabel}</button>);
    })}
  </div>
);

const DetailRow = ({ label, value, accent }) => (
  <div style={{ display: "flex", justifyContent: "space-between", gap: 16, padding: "11px 0", borderBottom: `1px solid ${T.borderLight}` }}>
    <span style={{ color: T.muted, fontSize: 14 }}>{label}</span>
    <span style={{ fontWeight: 500, color: accent || T.text, fontSize: 14, textAlign: "right" }}>{value}</span>
  </div>
);

const EmptyState = ({ icon, text }) => (
  <div style={{ textAlign: "center", padding: "48px 24px", color: T.muted }}>
    {EMOJI_ICONS[icon] && (
      <div style={{ width: 52, height: 52, borderRadius: "50%", background: T.accentDim, color: T.accent, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 14px" }}>
        <EmojiIcon emoji={icon} size={24} />
      </div>
    )}
    <div style={{ maxWidth: 420, margin: "0 auto", fontSize: 15 }}>{text}</div>
  </div>
);

const Toggle = ({ label, checked, onChange, description }) => (
  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 0", borderBottom: `1px solid ${T.borderLight}` }}>
    <div>
      <div style={{ fontSize: 14, fontWeight: 500 }}>{label}</div>
      {description && <div style={{ fontSize: 13, color: T.muted, marginTop: 2 }}>{description}</div>}
    </div>
    <div onClick={onChange} style={{ width: 44, height: 24, borderRadius: 12, background: checked ? T.accent : T.border, cursor: "pointer", position: "relative", transition: "background 0.2s" }}>
      <div style={{ width: 18, height: 18, borderRadius: "50%", background: T.white, position: "absolute", top: 3, left: checked ? 23 : 3, transition: "left 0.2s", boxShadow: "0 1px 3px rgba(0,0,0,0.2)" }} />
    </div>
  </div>
);

const SuccessMessage = ({ message }) => {
  if (!message) return null;
  const isError = typeof message === "string" && message.startsWith("Error");
  return (
    <div style={{ padding: "10px 16px", background: isError ? T.dangerDim : T.successDim, color: isError ? T.danger : T.success, borderRadius: T.radiusSm, marginBottom: 14, fontWeight: 600, fontSize: 13 }}>
      {isError ? "✗" : "✓"} {message}
    </div>
  );
};

const useSuccess = () => {
  const [msg, setMsg] = useState(null);
  const show = (text) => { setMsg(text); setTimeout(() => setMsg(null), 3000); };
  return [msg, show];
};

// ── NOTIFICATION HELPERS ──────────────────────────────────

const timeAgo = (ts) => {
  // A bare YYYY-MM-DD has no time of day: say the day, not hours.
  if (typeof ts === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ts)) {
    const days = Math.round((asDate(todayPT()) - asDate(ts)) / 86400000);
    if (days <= 0) return "Today";
    if (days === 1) return "Yesterday";
    if (days < 7) return `${days}d ago`;
    return asDate(ts).toLocaleDateString();
  }
  const diff = Date.now() - new Date(ts).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
};

const NotificationBell = ({ count, onClick, mobile }) => (
  <button onClick={onClick} title="Notifications" style={{ position: "relative", background: "none", border: "none", cursor: "pointer", padding: 6, color: T.muted, lineHeight: 1, minHeight: mobile ? 44 : undefined, minWidth: mobile ? 44 : undefined, display: "flex", alignItems: "center", justifyContent: "center" }}>
    <Icon name="bell" size={mobile ? 22 : 20} />
    {count > 0 && (
      <span style={{ position: "absolute", top: mobile ? 4 : -2, right: mobile ? 4 : -6, minWidth: 18, height: 18, borderRadius: 9, background: T.danger, color: T.white, fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 4px" }}>
        {count > 9 ? "9+" : count}
      </span>
    )}
  </button>
);

const ActivityFeed = ({ items, mobile }) => (
  <div style={s.card}>
    <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Recent Activity</div>
    {items.length === 0 ? (
      <div style={{ textAlign: "center", padding: 20, color: T.dim, fontSize: 13 }}>No recent activity</div>
    ) : items.slice(0, 5).map(n => (
      <div key={n.id} style={{ display: "flex", gap: 10, padding: "8px 0", borderBottom: `1px solid ${T.borderLight}` }}>
        <span style={{ width: 24, color: T.muted, flexShrink: 0, marginTop: 1 }}><EmojiIcon emoji={n.icon} size={18} /></span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13 }}>{n.message}</div>
          <div style={{ fontSize: 13, color: T.dim, marginTop: 2 }}>{timeAgo(n.timestamp)}</div>
        </div>
      </div>
    ))}
  </div>
);

// ── CHART COMPONENTS ─────────────────────────────────────

const DonutChart = ({ segments, size = 120, thickness = 20, centerValue, centerLabel, mobile }) => {
  const total = segments.reduce((sum, seg) => sum + seg.value, 0);
  if (total === 0) return null;
  let cum = 0;
  const stops = segments.flatMap(seg => {
    const start = cum;
    cum += (seg.value / total) * 100;
    return [`${seg.color} ${start}%`, `${seg.color} ${cum}%`];
  });
  const sz = mobile ? Math.min(size, 100) : size;
  const inner = sz - thickness * 2;
  return (
    <div style={{ display: "flex", alignItems: mobile ? "center" : "flex-start", gap: mobile ? 14 : 20, flexDirection: mobile ? "column" : "row" }}>
      <div style={{ width: sz, height: sz, borderRadius: "50%", background: `conic-gradient(${stops.join(", ")})`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
        <div style={{ width: inner, height: inner, borderRadius: "50%", background: T.card, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
          {centerValue && <div style={{ fontSize: mobile ? 18 : 22, fontWeight: 700 }}>{centerValue}</div>}
          {centerLabel && <div style={{ fontSize: 13, color: T.muted }}>{centerLabel}</div>}
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {segments.map((seg, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div style={{ width: 10, height: 10, borderRadius: 3, background: seg.color, flexShrink: 0 }} />
            <span style={{ fontSize: 13, color: T.muted }}>{seg.label}</span>
            <span style={{ fontSize: 13, fontWeight: 600, marginLeft: "auto" }}>{seg.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

const MiniBarChart = ({ bars, mobile }) => {
  const max = Math.max(...bars.map(b => b.value), 1);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {bars.map((bar, i) => (
        <div key={i} style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: mobile ? 70 : 90, fontSize: 13, color: T.muted, textAlign: "right", flexShrink: 0 }}>{bar.label}</div>
          <div style={{ flex: 1, maxWidth: mobile ? 140 : 200, height: 18, background: T.borderLight, borderRadius: 4, overflow: "hidden" }}>
            <div style={{ width: `${(bar.value / max) * 100}%`, height: "100%", background: bar.color, borderRadius: 4, minWidth: bar.value > 0 ? 4 : 0 }} />
          </div>
          <div style={{ fontSize: 13, fontWeight: 600, width: 24, flexShrink: 0 }}>{bar.value}</div>
        </div>
      ))}
    </div>
  );
};

const SparkLine = ({ points, color = T.accent, width = 200, height = 48, mobile }) => {
  if (!points || points.length < 2) return null;
  const w = mobile ? Math.min(width, 160) : width;
  const h = height;
  const pad = 2;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const coords = points.map((p, i) => [
    pad + (i / (points.length - 1)) * (w - pad * 2),
    pad + (1 - (p - min) / range) * (h - pad * 2),
  ]);
  const polyline = coords.map(c => c.join(",")).join(" ");
  const area = `M${coords.map(c => c.join(",")).join(" L")} L${w - pad},${h - pad} L${pad},${h - pad} Z`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: "block" }}>
      <path d={area} style={{ fill: color, opacity: 0.08 }} />
      <polyline points={polyline} style={{ fill: "none", stroke: color, strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }} />
    </svg>
  );
};

const ProgressRing = ({ value, max = 100, color = T.accent, size = 90, strokeWidth = 8, label, mobile }) => {
  const sz = mobile ? Math.min(size, 70) : size;
  const r = (sz - strokeWidth) / 2;
  const circ = 2 * Math.PI * r;
  const pct = Math.min(value / max, 1);
  const offset = circ * (1 - pct);
  return (
    <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "center" }}>
      <div style={{ position: "relative", width: sz, height: sz }}>
        <svg width={sz} height={sz} style={{ transform: "rotate(-90deg)" }}>
          <circle cx={sz / 2} cy={sz / 2} r={r} style={{ fill: "none", stroke: T.borderLight, strokeWidth }} />
          <circle cx={sz / 2} cy={sz / 2} r={r} style={{ fill: "none", stroke: color, strokeWidth, strokeDasharray: circ, strokeDashoffset: offset, strokeLinecap: "round" }} />
        </svg>
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: mobile ? 14 : 16, fontWeight: 700 }}>
          {Math.round(pct * 100)}%
        </div>
      </div>
      {label && <div style={{ fontSize: 13, color: T.muted, marginTop: 4 }}>{label}</div>}
    </div>
  );
};

// ── SORTABLE TABLE ────────────────────────────────────────

const SortableTable = ({ columns, data, keyField = "id", rowStyle, mobile, onRowClick }) => {
  const { t } = useI18n();
  const [sortKey, setSortKey] = useState(null);
  const [sortAsc, setSortAsc] = useState(true);
  const [filters, setFilters] = useState({});

  const toggleSort = (key) => {
    if (sortKey === key) setSortAsc(prev => !prev);
    else { setSortKey(key); setSortAsc(true); }
  };
  const updateFilter = (key, val) => setFilters(prev => ({ ...prev, [key]: val }));

  let rows = data.filter(row =>
    columns.every(col => {
      const f = filters[col.key];
      if (!f) return true;
      const val = col.filterValue ? col.filterValue(row) : String(row[col.key] ?? "");
      return val.toLowerCase().includes(f.toLowerCase());
    })
  );

  if (sortKey) {
    const col = columns.find(c => c.key === sortKey);
    rows = [...rows].sort((a, b) => {
      const av = col && col.sortValue ? col.sortValue(a) : (a[sortKey] ?? "");
      const bv = col && col.sortValue ? col.sortValue(b) : (b[sortKey] ?? "");
      const cmp = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
      return sortAsc ? cmp : -cmp;
    });
  }

  const hasAnyFilter = columns.some(c => c.filterable !== false);
  const thStyle = mobile ? { ...s.th, padding: "8px 10px", fontSize: 13 } : s.th;
  const tdStyle = mobile ? { ...s.td, padding: "10px" } : s.td;

  return (
    <div style={{ overflowX: mobile ? "auto" : "visible", WebkitOverflowScrolling: "touch" }}>
    <table style={{ ...s.table, minWidth: mobile ? 600 : undefined }}>
      <thead>
        <tr>
          {columns.map(col => (
            <th key={col.key} onClick={() => col.sortable !== false && toggleSort(col.key)} style={{ ...thStyle, cursor: col.sortable !== false ? "pointer" : "default", userSelect: "none", whiteSpace: "nowrap" }}>
              {col.label}{sortKey === col.key ? <span style={{ marginLeft: 4, fontSize: 13 }}>{sortAsc ? "▲" : "▼"}</span> : ""}
            </th>
          ))}
        </tr>
        {hasAnyFilter && (
          <tr>
            {columns.map(col => (
              <td key={col.key} style={{ padding: "4px 6px", background: T.surface, borderBottom: `1px solid ${T.border}` }}>
                {col.filterable !== false ? (
                  col.filterOptions ? (
                    <select style={{ ...s.select, padding: "3px 4px", fontSize: 13, width: "100%" }} value={filters[col.key] || ""} onChange={e => updateFilter(col.key, e.target.value)}>
                      <option value="">{t("filter_all")}</option>
                      {col.filterOptions.map(o => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : (
                    <input style={{ ...s.input, padding: "3px 6px", fontSize: 13 }} placeholder={t("filter_placeholder")} value={filters[col.key] || ""} onChange={e => updateFilter(col.key, e.target.value)} />
                  )
                ) : null}
              </td>
            ))}
          </tr>
        )}
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr><td colSpan={columns.length} style={{ ...tdStyle, textAlign: "center", color: T.dim, padding: 24 }}>No matching records</td></tr>
        ) : rows.map((row, idx) => (
          <tr key={row[keyField] ?? idx} style={{ ...(rowStyle ? rowStyle(row) : {}), ...(onRowClick ? { cursor: "pointer" } : {}) }} onClick={() => onRowClick && onRowClick(row)}>
            {columns.map(col => (
              <td key={col.key} style={{ ...tdStyle, ...(col.tdStyle ? col.tdStyle(row) : {}) }}>
                {col.render ? col.render(row[col.key], row) : (row[col.key] ?? "—")}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
};

// ── NAV CONFIG ─────────────────────────────────────────────

// ── GLOBAL SEARCH ─────────────────────────────────────────

const buildSearchResults = (query, role, maintenance, threads, vendors, unitInspections) => {
  if (!query || query.trim().length < 2) return [];
  const q = query.toLowerCase();
  const groups = [];

  // Maintenance / Work Orders
  const maint = maintenance.filter(m =>
    m.description.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.unit.toLowerCase().includes(q) || m.category.toLowerCase().includes(q)
  ).slice(0, 5);
  if (maint.length) groups.push({ cat: "Maintenance", icon: "🔧", items: maint.map(m => ({ id: m.id, label: `${m.id} — ${m.description}`, sub: `${m.unit} · ${m.status}`, page: role === "maintenance" ? "work-orders" : "maintenance" })) });

  // Messages / Threads
  const msgs = threads.filter(t => t.subject.toLowerCase().includes(q)).slice(0, 5);
  if (msgs.length) groups.push({ cat: "Messages", icon: "💬", items: msgs.map(t => ({ id: t.id, label: t.subject, sub: `${t.lastDate.slice(0, 10)} · ${t.channel}`, page: role === "admin" ? "communications" : "messages" })) });

  // Residents (admin only)
  if (role === "admin") {
    const res = LIVE_RESIDENTS.filter(r => r.name.toLowerCase().includes(q) || r.unit.toLowerCase().includes(q) || r.email.toLowerCase().includes(q)).slice(0, 5);
    if (res.length) groups.push({ cat: "Residents", icon: "👥", items: res.map(r => ({ id: r.id, label: r.name, sub: `${r.unit} · ${r.email}`, page: "residents" })) });
  }

  // Vendors (admin + maintenance)
  if (role !== "resident") {
    const vend = vendors.filter(v => v.company.toLowerCase().includes(q) || v.trade.toLowerCase().includes(q) || v.contact.toLowerCase().includes(q)).slice(0, 5);
    if (vend.length) groups.push({ cat: "Vendors", icon: "📇", items: vend.map(v => ({ id: v.id, label: v.company, sub: `${v.trade} · ${v.contact}`, page: "vendors" })) });
  }

  // Inspections
  const insp = unitInspections.filter(i => i.unit.toLowerCase().includes(q) || i.category.toLowerCase().includes(q) || i.result.toLowerCase().includes(q)).slice(0, 5);
  if (insp.length) groups.push({ cat: "Inspections", icon: "🔍", items: insp.map(i => ({ id: i.id, label: `${i.category} — ${i.unit}`, sub: `${i.date} · ${i.result}`, page: "inspections" })) });

  return groups;
};

const SearchResults = ({ groups, onSelect, mobile }) => {
  if (!groups.length) return (
    <div style={{ padding: 20, textAlign: "center", color: T.dim, fontSize: 13 }}>No results found</div>
  );
  return (
    <div style={{ maxHeight: mobile ? "60vh" : 400, overflowY: "auto" }}>
      {groups.map(g => (
        <div key={g.cat}>
          <div style={{ padding: "8px 14px", fontSize: 13, fontWeight: 700, color: T.dim, background: T.bg }}>
            {g.cat}
          </div>
          {g.items.map(item => (
            <div key={item.id} onClick={() => onSelect(item.page)} style={{ padding: "10px 14px", cursor: "pointer", borderBottom: `1px solid ${T.borderLight}`, transition: "background 0.1s" }}
              onMouseEnter={e => e.currentTarget.style.background = T.surfaceHover}
              onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
              <div style={{ fontSize: 13, fontWeight: 500, color: T.text, lineHeight: 1.3 }}>{item.label}</div>
              <div style={{ fontSize: 13, color: T.muted, marginTop: 2 }}>{item.sub}</div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
};

// ── DATA EXPORT ───────────────────────────────────────────

const generateCSV = (columns, data, filename = "export") => {
  const header = columns.map(c => `"${c.label}"`).join(",");
  const rows = data.map(row =>
    columns.map(c => {
      const val = c.exportValue ? c.exportValue(row) : (row[c.key] ?? "");
      return `"${String(val).replace(/"/g, '""')}"`;
    }).join(",")
  );
  const csv = [header, ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${filename}_${todayPT()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

const ExportButton = ({ onClick, label = "Export CSV", mobile }) => (
  <button onClick={onClick} style={{
    ...s.btn("ghost"), fontSize: 13, padding: mobile ? "10px 14px" : "6px 12px",
    display: "inline-flex", alignItems: "center", gap: 6, minHeight: mobile ? 44 : undefined,
  }}>{label}</button>
);

const NAV = {
  resident: [
    { id: "dashboard", label: "Dashboard", icon: "◉" },
    { id: "maintenance", label: "Maintenance", icon: "🔧" },
    { id: "rent", label: "Rent & Payments", icon: "💳" },
    { id: "messages", label: "Messages", icon: "💬" },
    { id: "recert", label: "Recertification", icon: "📋" },
    { id: "unit", label: "My Unit", icon: "🏠" },
    { id: "inspections", label: "Inspections", icon: "🔍" },
    { id: "profile", label: "My Profile", icon: "👤" },
  ],
  admin: [
    { id: "dashboard", label: "Dashboard", icon: "◉" },
    { id: "property", label: "Properties", icon: "🏢" },
    { id: "maintenance", label: "Maintenance Requests", icon: "🔧" },
    { id: "communications", label: "Communications", icon: "💬" },
    { id: "residents", label: "Residents", icon: "👥" },
    { id: "onboarding", label: "Move-ins & Move-outs", icon: "🔑" },
    { id: "financial", label: "Finance", icon: "💰" },
    { id: "recert", label: "Income Certification", icon: "📋" },
    { id: "inspections", label: "Inspections", icon: "🔍" },
    { id: "reports", label: "Reports", icon: "📊" },
    { id: "calendar", label: "Calendar", icon: "📅" },
    { id: "vendors", label: "Vendors", icon: "📇" },
    { id: "settings", label: "Settings", icon: "⚙️" },
  ],
  maintenance: [
    { id: "dashboard", label: "Dashboard", icon: "◉" },
    { id: "work-orders", label: "Work Orders", icon: "🔧" },
    { id: "inspections", label: "Inspections", icon: "🔍" },
    { id: "messages", label: "Communications", icon: "💬" },
    { id: "vendors", label: "Vendors", icon: "📇" },
    { id: "schedule", label: "Schedule", icon: "📅" },
    { id: "profile", label: "My Profile", icon: "👤" },
  ],
};

const BOTTOM_TABS = {
  resident: [
    { id: "dashboard", label: "Home", icon: "◉" },
    { id: "rent", label: "Rent", icon: "💳" },
    { id: "maintenance", label: "Repairs", icon: "🔧" },
    { id: "messages", label: "Messages", icon: "💬" },
  ],
  // On a phone, admins mostly triage requests and answer messages; finance,
  // reports and the rest stay one tap away under More.
  admin: [
    { id: "dashboard", label: "Home", icon: "◉" },
    { id: "maintenance", label: "Requests", icon: "🔧" },
    { id: "communications", label: "Messages", icon: "💬" },
    { id: "residents", label: "Residents", icon: "👥" },
  ],
  maintenance: [
    { id: "dashboard", label: "Home", icon: "◉" },
    { id: "work-orders", label: "Orders", icon: "🔧" },
    { id: "inspections", label: "Inspect", icon: "🔍" },
    { id: "messages", label: "Messages", icon: "💬" },
  ],
};

// Whether a resident should see a thread. A thread belongs to the residents it
// lists; "all" (or a broadcast with no list) is the only thing everyone sees.
// Sending to several residents does NOT make a thread visible to the rest.
const threadVisibleToResident = (t, slug) => {
  const p = Array.isArray(t?.participants) ? t.participants : [];
  return (!!slug && p.includes(slug)) || p.includes("all") || (t?.type === "broadcast" && p.length === 0);
};

// Link encoded in a unit's maintenance QR code. Unit numbers repeat across
// buildings ("Unit 1" exists at several), so the link names the building too.
const maintenanceQrUrl = (unitNumber, propertySlug) =>
  window.location.origin + window.location.pathname + "?maintenance=" + encodeURIComponent(unitNumber) + (propertySlug ? "&p=" + encodeURIComponent(propertySlug) : "");

// How a resident wants to be reached, resolved for "Auto" sends.
// Texts need a phone number and recorded consent; otherwise fall back to email
// so the message still arrives. "phone" means they prefer a call — email keeps
// a written copy.
const resolveAutoChannels = (r) => {
  const pref = r?.preferredChannel || "email";
  const canText = !!r?.phone && !!r?.smsConsent;
  const wantsText = pref === "sms" || pref === "both";
  const sms = wantsText && canText;
  const email = pref === "email" || pref === "both" || pref === "phone" || (wantsText && !canText);
  return { email, sms, textSkipped: wantsText && !canText ? (r?.phone ? "no text consent on file" : "no phone on file") : null };
};

// Save a resident's preferred contact method to their record (it used to live
// only in the browser, so staff and "Auto" sends never saw it).
const savePreferredChannel = async (myRes, ch, setCommPrefs, showSuccess) => {
  const prev = myRes?.preferredChannel;
  setCommPrefs(p => ({ ...p, preferredChannel: ch }));
  if (!myRes?._uuid) return false;
  try {
    await updateResidentContact(myRes._uuid, { preferredChannel: ch });
    myRes.preferredChannel = ch;
    return true;
  } catch (err) {
    setCommPrefs(p => ({ ...p, preferredChannel: prev || "email" }));
    showSuccess("Error: " + (err.message || "Could not save your preference"));
    return false;
  }
};

// The four ways a resident can ask to be contacted, as a radio list. Each
// choice saves as soon as it is picked, so the list says so: the chosen row is
// marked, and a line underneath states the current preference and that it is
// saved. `onPick(ch)` resolves true when the choice reached the record.
const CONTACT_METHODS = ["email", "sms", "both", "phone"];
const ContactMethodPicker = ({ value, onPick, disabled, hasConsent, hasPhone, mobile }) => {
  const { t } = useI18n();
  const current = CONTACT_METHODS.includes(value) ? value : "email";
  const [status, setStatus] = useState("idle"); // idle | saving | saved | failed
  const pick = async (ch) => {
    if (disabled || status === "saving" || ch === current) return;
    setStatus("saving");
    const ok = await onPick(ch);
    setStatus(ok ? "saved" : "failed");
  };
  const wantsText = current === "sms" || current === "both";
  return (
    <div>
      <div role="radiogroup" aria-label={t("prefs_preferred_channel")} style={{ display: "grid", gap: 8 }}>
        {CONTACT_METHODS.map(ch => {
          const selected = ch === current;
          return (
            <button key={ch} type="button" role="radio" aria-checked={selected} disabled={disabled} onClick={() => pick(ch)}
              style={{
                display: "flex", alignItems: "center", gap: 12, width: "100%", textAlign: "left",
                padding: mobile ? "14px 14px" : "12px 14px", borderRadius: T.radiusSm, fontFamily: "inherit",
                border: `${selected ? 2 : 1}px solid ${selected ? T.accent : T.border}`,
                margin: selected ? 0 : 1,
                background: selected ? T.accentDim : T.surface, color: T.text,
                cursor: disabled ? "not-allowed" : selected ? "default" : "pointer", opacity: disabled ? 0.55 : 1,
              }}>
              <span aria-hidden="true" style={{
                width: 20, height: 20, borderRadius: "50%", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center",
                border: `2px solid ${selected ? T.accent : T.dim}`, background: selected ? T.accent : "transparent", color: "#fff",
              }}>{selected && <Icon name="check" size={13} strokeWidth={3} />}</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontWeight: 600, fontSize: 14 }}>{t(`prefs_method_${ch}`)}</span>
                <span style={{ display: "block", fontSize: 13, color: T.muted, marginTop: 2, lineHeight: 1.4 }}>{t(`prefs_ch_hint_${ch}`)}</span>
              </span>
              {selected && <span style={{ ...s.badge(T.accent, "#fff"), flexShrink: 0 }}>{t("prefs_method_selected")}</span>}
            </button>
          );
        })}
      </div>
      <div aria-live="polite" style={{ marginTop: 10, fontSize: 13, lineHeight: 1.5, color: status === "failed" ? T.danger : status === "saved" ? T.success : T.muted }}>
        {status === "saving" ? t("prefs_method_saving")
          : status === "failed" ? t("prefs_method_failed")
          : <>
              {status === "saved" && <strong>{t("prefs_method_saved")} </strong>}
              {t("prefs_method_current", { method: t(`prefs_method_${current}`) })}
              {status !== "saved" && <> {t("prefs_method_autosave")}</>}
            </>}
      </div>
      {wantsText && !disabled && (!hasPhone || !hasConsent) && (
        <div style={{ marginTop: 8, padding: "10px 12px", borderRadius: T.radiusSm, background: T.warnDim, color: T.warn, fontSize: 13, lineHeight: 1.5 }}>
          {!hasPhone ? t("prefs_method_need_phone") : t("prefs_method_need_consent")}
        </div>
      )}
    </div>
  );
};

// Page id from the URL hash. Stripe returns to "#/rent?payment=success" and
// "#/settings?stripe_return=…", so drop a leading slash and any query.
const pageFromHash = () => {
  if (typeof window === "undefined") return "dashboard";
  return window.location.hash.replace(/^#\/?/, "").split("?")[0].trim() || "dashboard";
};

// ── PAGE COMPONENTS ────────────────────────────────────────

// --- RESIDENT DASHBOARD ---
const ResidentDashboard = ({ mobile, maintenance, threads, messages = [], unitInspections = [], notifications, rc, onNavigate }) => {
  const { t, lang } = useI18n();
  const ext = LIVE_RESIDENTS_EXTENDED[rc?.id] || {};
  // Find this resident's most recent approved income certification
  const [myCerts, setMyCerts] = useState([]);
  useEffect(() => {
    if (!rc?.id) return;
    fetchIncomeCertifications()
      .then(all => setMyCerts((all || []).filter(c => c.residentSlug === rc.id || c.residentId === rc._uuid)))
      .catch(err => console.warn("fetchIncomeCertifications (resident dash) failed:", err));
  }, [rc?.id, rc?._uuid]);
  const approvedCerts = myCerts.filter(c => c.status === "approved");
  const lastCert = approvedCerts.sort((a, b) => new Date(b.adminSignedAt || b.updatedAt || b.createdAt) - new Date(a.adminSignedAt || a.updatedAt || a.createdAt))[0];
  const lastCertDate = lastCert?.adminSignedAt || lastCert?.updatedAt || lastCert?.createdAt || null;
  const certStatus = getCertStatus(ext.moveIn || ext.leaseStart, lastCertDate);
  const openRequests = maintenance.filter(m => m.unit === rc?.unit && MAINT_OPEN(m));
  const openCount = openRequests.length;
  const propName = LIVE_PROPERTIES.find(p => p.id === rc?.propertyId)?.name || "BCLT";
  const curMonth = monthPT();
  const resLedger = getAdjustedLedger().filter(l => l.residentId === rc?.id);
  const ledgerEntry = resLedger.find(l => l.month === curMonth) || resLedger[resLedger.length - 1] || {};
  const bal = Math.max(0, (rc?.startingBalance || 0) + resLedger.reduce((s, l) => s + l.rentDue - l.tenantPaid - l.hapReceived, 0));
  const leaseExpired = ext.leaseEnd && new Date(ext.leaseEnd) < new Date();
  const leaseLabel = ext.leaseEnd ? (leaseExpired ? "Expired" : "Active") : (ext.leaseType === "month-to-month" ? "Month-to-Month" : "Active");

  // Shared tile container (2x2 grid sizing + hover behavior)
  const tileWrapStyle = (accent, onClick) => ({
    flex: `1 1 ${mobile ? "100%" : "calc(50% - 8px)"}`,
    minWidth: mobile ? "100%" : 240,
    padding: mobile ? 20 : 24,
    borderRadius: T.radius,
    background: T.surface,
    border: `1px solid ${T.border}`,
    boxShadow: T.shadow,
    cursor: onClick ? "pointer" : "default",
    transition: "transform 0.12s, box-shadow 0.12s",
    display: "flex",
    flexDirection: "column",
  });
  const tileHover = (onClick) => onClick ? {
    onMouseEnter: (e) => { e.currentTarget.style.transform = "translateY(-2px)"; e.currentTarget.style.boxShadow = "0 8px 24px rgba(40,35,25,0.08)"; },
    onMouseLeave: (e) => { e.currentTarget.style.transform = ""; e.currentTarget.style.boxShadow = T.shadow; },
  } : {};

  // Standard status tile
  const Tile = ({ icon, label, value, sub, accent, onClick }) => (
    <div onClick={onClick} style={tileWrapStyle(accent, onClick)} {...tileHover(onClick)}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ width: 40, height: 40, borderRadius: 10, background: T.bg, border: `1px solid ${T.borderLight}`, color: T.text, display: "flex", alignItems: "center", justifyContent: "center" }}><EmojiIcon emoji={icon} size={22} /></div>
        {onClick && <div style={{ fontSize: 18, color: T.dim, fontWeight: 600 }}>→</div>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 14, color: T.muted, fontWeight: 500, marginTop: 14 }}><span style={{ width: 7, height: 7, borderRadius: 4, background: accent, flexShrink: 0 }} />{label}</div>
      <div style={{ fontSize: mobile ? 22 : 24, fontWeight: 600, letterSpacing: "-0.02em", color: T.text, marginTop: 2, lineHeight: 1.1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value}</div>
      {sub && <div style={{ fontSize: 13, color: T.muted, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{sub}</div>}
    </div>
  );

  // Pre-compute for the Messages card (3 most recent threads with sender/subject)
  const myThreads = threads.filter(t => threadVisibleToResident(t, rc?.id));
  const recentThreads = [...myThreads].sort((a, b) => new Date(b.lastDate) - new Date(a.lastDate)).slice(0, 3);
  const unreadCount = myThreads.reduce((sum, t) => sum + (t.unread || 0), 0);
  const formatMsgTime = (d) => {
    const days = Math.floor((Date.now() - new Date(d)) / 86400000);
    if (days === 0) return new Date(d).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (days === 1) return "Yesterday";
    if (days < 7) return `${days}d ago`;
    return new Date(d).toLocaleDateString([], { month: "short", day: "numeric" });
  };
  const senderForThread = (t) => {
    if (t.type === "broadcast") return "Broadcast from BCLT Team";
    const tmsgs = messages.filter(m => m.threadId === t.id);
    if (tmsgs.length === 0) return "BCLT Team";
    const lastMsg = tmsgs.slice().sort((a, b) => new Date(b.date) - new Date(a.date))[0];
    if (lastMsg?.from === "admin") return "BCLT Team";
    return rc?.name || "You";
  };

  return (
    <div>
      <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>{t("dash_welcome", { name: rc?.firstName || "Resident" })}</h1>
      <p style={s.sectionSub}>{t("dash_unit_at", { unit: rc?.unit || "—", property: propName })}</p>
      {/* 6 uniform tiles, 2 columns × 3 rows on desktop, stacked on mobile */}
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap", marginBottom: 16 }}>
        <Tile
          icon="🔧"
          label={t("tile_maint_label")}
          value={openCount === 0 ? t("tile_maint_all_clear") : t("tile_maint_open", { count: openCount })}
          sub={openCount > 0 ? openRequests[0]?.description?.slice(0, 50) || t("tile_maint_tap_view") : t("tile_maint_default_sub")}
          accent={openCount > 0 ? T.warn : T.success}
          onClick={() => onNavigate && onNavigate("maintenance")}
        />
        <Tile
          icon="💳"
          label={t("tile_rent_label")}
          value={`$${Math.abs(bal).toFixed(2)}`}
          sub={bal > 0 ? t("tile_rent_outstanding") : t("tile_rent_paid")}
          accent={bal > 0 ? T.danger : T.success}
          onClick={() => onNavigate && onNavigate("rent")}
        />
        <Tile
          icon="💬"
          label={t("tile_msg_label")}
          value={unreadCount > 0 ? t("tile_msg_new", { count: unreadCount }) : (recentThreads[0] ? recentThreads[0].subject?.slice(0, 30) : t("tile_msg_none"))}
          sub={recentThreads[0] ? t("tile_msg_latest_from", { sender: senderForThread(recentThreads[0]) }) : t("tile_msg_reach_out")}
          accent={unreadCount > 0 ? T.accent : T.success}
          onClick={() => onNavigate && onNavigate("messages")}
        />
        {(() => {
          const myUuid = LIVE_RESIDENTS.find(r => r.id === rc?.id)?._uuid;
          const scheduled = unitInspections.filter(i => i.result === "Scheduled" && (i.residentId ? i.residentId === myUuid : (i.unit === (rc?.unit || "") && (!rc?.propertyId || i.propertyId === rc.propertyId))))
            .sort((a, b) => new Date(a.date) - new Date(b.date));
          const next = scheduled[0];
          return (
            <Tile
              icon="🔍"
              label={t("tile_insp_label")}
              value={next ? next.date : t("tile_insp_none")}
              sub={next ? `${typeLabel(next, lang)}${next.timeWindow ? ` · ${next.timeWindow}` : ""}` : t("tile_insp_check_history")}
              accent={next ? T.warn : T.success}
              onClick={() => onNavigate && onNavigate("inspections")}
            />
          );
        })()}
        {(() => {
          const fmt = (d) => d ? asDate(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : null;
          let value, sub, accent;
          if (lastCert && lastCertDate) {
            // Anniversary-based "next due": one year after the last verification
            const nextDue = new Date(lastCertDate);
            nextDue.setFullYear(nextDue.getFullYear() + 1);
            const daysUntilNext = Math.ceil((nextDue - new Date()) / 86400000);
            value = t("tile_cert_verified", { date: fmt(lastCertDate) });
            if (daysUntilNext < 0) {
              sub = t("tile_cert_overdue", { days: Math.abs(daysUntilNext) });
              accent = T.danger;
            } else if (daysUntilNext <= 30) {
              sub = daysUntilNext === 1 ? t("tile_cert_due_in", { days: daysUntilNext }) : t("tile_cert_due_in_plural", { days: daysUntilNext });
              accent = T.danger;
            } else if (daysUntilNext <= 60) {
              sub = t("tile_cert_due_in_plural", { days: daysUntilNext });
              accent = T.warn;
            } else {
              sub = t("tile_cert_next_due_in", { days: daysUntilNext });
              accent = T.success;
            }
          } else {
            value = t("tile_cert_required");
            sub = t("tile_cert_required_sub");
            accent = T.danger;
          }
          return (
            <Tile
              icon="📋"
              label={t("tile_cert_label")}
              value={value}
              sub={sub}
              accent={accent}
              onClick={() => onNavigate && onNavigate("recert")}
            />
          );
        })()}
        <Tile
          icon="🏠"
          label={t("tile_unit_label")}
          value={leaseLabel === "Active" ? t("tile_unit_active") : leaseLabel === "Expired" ? t("tile_unit_expired") : leaseLabel === "Month-to-Month" ? t("tile_unit_mtm") : leaseLabel}
          sub={ext.leaseEnd ? t("tile_unit_lease_ends", { date: ext.leaseEnd }) : t("tile_unit_at", { unit: rc?.unit || "—", property: propName })}
          accent={leaseExpired ? T.danger : T.success}
          onClick={() => onNavigate && onNavigate("unit")}
        />
      </div>

      {(() => {
        const myRes = LIVE_RESIDENTS.find(r => r.id === rc?.id) || {};
        return (
        <div style={s.card}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{t("contact_info")}</div>
            <button onClick={() => onNavigate && onNavigate("profile")} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 13, color: T.accent, fontWeight: 600, padding: 0 }}>{t("contact_edit_in_profile")}</button>
          </div>
          <div style={{ display: "flex", gap: mobile ? 12 : 20, flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 150 }}>
              <div style={{ fontSize: 13, color: T.dim, marginBottom: 4 }}>{t("contact_phone")}</div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{myRes.phone || t("contact_not_set")}</div>
            </div>
            <div style={{ flex: 1, minWidth: 150 }}>
              <div style={{ fontSize: 13, color: T.dim, marginBottom: 4 }}>{t("contact_email")}</div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{myRes.email || t("contact_not_set")}</div>
            </div>
            <div style={{ flex: 1, minWidth: 150 }}>
              <div style={{ fontSize: 13, color: T.dim, marginBottom: 4 }}>{t("contact_preferred")}</div>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{(myRes.preferredChannel || "email").toUpperCase()}</div>
            </div>
            <div style={{ flex: 1, minWidth: 150 }}>
              <div style={{ fontSize: 13, color: T.dim, marginBottom: 4 }}>{t("contact_sms_consent")}</div>
              <div style={{ fontWeight: 600, fontSize: 14, color: myRes.smsConsent ? T.success : T.warn }}>{myRes.smsConsent ? t("contact_opted_in") : t("contact_not_opted_in")}</div>
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
};

// --- ADMIN DASHBOARD ---
// One maintenance request as a tappable card — the phone replacement for a
// table row. The left edge carries the priority.
const MaintRequestCard = ({ m, onClick }) => (
  <button type="button" onClick={onClick} style={{ display: "block", width: "100%", textAlign: "left", fontFamily: "inherit", cursor: "pointer", padding: 14, marginBottom: 8, borderRadius: T.radius, border: `1px solid ${T.border}`, borderLeft: `4px solid ${m.priority === "critical" ? T.danger : m.priority === "urgent" ? T.warn : T.border}`, background: T.surface, color: T.text }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10 }}>
      <div style={{ fontWeight: 600, fontSize: 15, lineHeight: 1.35, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{m.description || m.category}</div>
      <span style={{ flexShrink: 0 }}><Badge status={m.priority} type="priority" /></span>
    </div>
    <div style={{ fontSize: 13, color: T.muted, marginTop: 6 }}>
      {[m.unit && `Unit ${m.unit}`, m.residentName || m.requesterName, m.category].filter(Boolean).join(" · ")}
    </div>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, fontSize: 13, color: T.dim }}>
      <span>{m.submitted ? timeAgo(m.submitted) : ""}</span>
      <span>{MAINT_AWAITING(m) ? <Badge status={m.status} /> : (m.assignedTo || "Unassigned")}</span>
    </div>
  </button>
);

// Phone home screen for admins: what needs an answer right now — maintenance
// requests and messages. The full dashboard (financials, performance, charts)
// is the desktop view; on a phone those pages are under More.
const AdminMobileHome = ({ maintenance, threads = [], selectedProperty, onOpenMaintenance, onOpenThread, onNavigateTo }) => {
  const propLabel = selectedProperty === "all" ? "All properties" : getProperty(selectedProperty).name;
  const rank = { critical: 0, urgent: 1, routine: 2 };
  const byUrgency = (a, b) => (rank[a.priority] ?? 3) - (rank[b.priority] ?? 3) || new Date(b.submitted || 0) - new Date(a.submitted || 0);
  const open = maintenance.filter(m => MAINT_OPEN(m));
  const toReview = open.filter(m => MAINT_AWAITING(m)).sort(byUrgency);
  const inProgress = open.filter(m => MAINT_ACTIVE_WO(m)).sort(byUrgency);
  const critical = open.filter(m => m.priority === "critical").length;
  const unread = threads.filter(t => t.unread > 0);
  const recentThreads = [...threads].sort((a, b) => (b.unread > 0) - (a.unread > 0) || new Date(b.lastDate) - new Date(a.lastDate)).slice(0, 5);
  const threadName = (t) => {
    if (t.type === "broadcast") return "All Residents";
    const names = LIVE_RESIDENTS.filter(r => (t.participants || []).includes(r.id)).map(r => r.name);
    return names.length ? (names.length > 2 ? `${names[0]} + ${names.length - 1} more` : names.join(", ")) : "Unknown";
  };
  const tile = (label, value, color, onClick) => (
    <button type="button" onClick={onClick} style={{ flex: 1, minWidth: 0, textAlign: "left", fontFamily: "inherit", cursor: "pointer", padding: "14px 14px", borderRadius: T.radius, border: `1px solid ${T.border}`, background: T.surface, color: T.text }}>
      <div style={{ fontSize: 30, fontWeight: 600, letterSpacing: "-0.02em", lineHeight: 1, fontVariantNumeric: "tabular-nums", color: value > 0 ? color : T.dim }}>{value}</div>
      <div style={{ fontSize: 13, color: T.muted, marginTop: 6, lineHeight: 1.3 }}>{label}</div>
    </button>
  );
  const sectionHead = (title, action, onClick) => (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "22px 0 10px" }}>
      <div style={{ fontWeight: 700, fontSize: 16 }}>{title}</div>
      {action && <button type="button" onClick={onClick} style={{ ...s.btn("ghost"), fontSize: 13, padding: "6px 10px" }}>{action}</button>}
    </div>
  );
  const requestCard = (m) => <MaintRequestCard key={m.id} m={m} onClick={() => onOpenMaintenance && onOpenMaintenance(m.id)} />;
  return (
    <div>
      <h1 style={{ ...s.sectionTitle, fontSize: 22 }}>Today</h1>
      <p style={s.sectionSub}>{propLabel}</p>

      <div style={{ display: "flex", gap: 10 }}>
        {tile(toReview.length === 1 ? "Request to review" : "Requests to review", toReview.length, T.danger, () => onNavigateTo("maintenance"))}
        {tile(unread.length === 1 ? "Unread conversation" : "Unread conversations", unread.length, T.danger, () => onNavigateTo("communications"))}
      </div>
      <div style={{ fontSize: 13, color: T.muted, marginTop: 10 }}>
        {inProgress.length} in progress{critical > 0 && <> · <strong style={{ color: T.danger }}>{critical} critical open</strong></>}
      </div>

      {sectionHead("Requests to review", "All requests", () => onNavigateTo("maintenance"))}
      {toReview.length === 0
        ? <div style={{ ...s.card, color: T.muted, fontSize: 14 }}>Nothing is waiting for review.</div>
        : toReview.slice(0, 6).map(requestCard)}
      {toReview.length > 6 && <button type="button" onClick={() => onNavigateTo("maintenance")} style={{ ...s.btn("ghost"), width: "100%" }}>See all {toReview.length}</button>}

      {inProgress.length > 0 && <>
        {sectionHead("In progress")}
        {inProgress.slice(0, 4).map(requestCard)}
        {inProgress.length > 4 && <button type="button" onClick={() => onNavigateTo("maintenance")} style={{ ...s.btn("ghost"), width: "100%" }}>See all {inProgress.length}</button>}
      </>}

      {sectionHead("Messages", "New message", () => onOpenThread && onOpenThread("compose"))}
      {recentThreads.length === 0
        ? <div style={{ ...s.card, color: T.muted, fontSize: 14 }}>No messages yet.</div>
        : <div style={{ border: `1px solid ${T.border}`, borderRadius: T.radius, background: T.surface, overflow: "hidden" }}>
            {recentThreads.map((t, i) => (
              <button type="button" key={t.id} onClick={() => onOpenThread && onOpenThread(t.id)} style={{ display: "flex", gap: 10, alignItems: "flex-start", width: "100%", textAlign: "left", fontFamily: "inherit", cursor: "pointer", padding: "12px 14px", border: "none", borderTop: i ? `1px solid ${T.borderLight}` : "none", background: t.unread > 0 ? T.accentDim : "transparent", color: T.text }}>
                <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 4, marginTop: 7, flexShrink: 0, background: t.unread > 0 ? T.accent : "transparent" }} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontWeight: t.unread > 0 ? 700 : 600, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{threadName(t)}</span>
                    <span style={{ fontSize: 13, color: T.dim, flexShrink: 0 }}>{t.lastDate ? timeAgo(t.lastDate) : ""}</span>
                  </span>
                  <span style={{ display: "block", fontSize: 13, color: T.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.subject}</span>
                  <span style={{ display: "block", fontSize: 13, color: T.dim, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.lastMessage}</span>
                </span>
              </button>
            ))}
          </div>}
      <button type="button" onClick={() => onNavigateTo("communications")} style={{ ...s.btn("ghost"), width: "100%", marginTop: 8 }}>All messages</button>

      <div style={{ fontSize: 13, color: T.dim, textAlign: "center", margin: "22px 0 4px" }}>Finance, reports and everything else are under More.</div>
    </div>
  );
};

const AdminDashboard = ({ mobile, maintenance, vendors: vendorData, notifications, selectedProperty, onSelectProperty, onOpenMaintenance, onNavigateTo }) => {
  const [dashCerts, setDashCerts] = useState([]);
  const [showCerts, setShowCerts] = useState(false);
  useEffect(() => { fetchIncomeCertifications().then(c => setDashCerts(c || [])).catch((err) => { console.error('Failed to fetch certifications:', err); }); }, []);
  const regInsp = filterByProperty(LIVE_REG_INSPECTIONS, selectedProperty);
  const propLabel = selectedProperty === "all" ? "All Properties" : getProperty(selectedProperty).name;
  const totalUnits = selectedProperty === "all" ? LIVE_PROPERTIES.reduce((s, p) => s + p.totalUnits, 0) : getProperty(selectedProperty).totalUnits;
  // Head count: lease holders plus everyone listed in their households.
  const [household, setHousehold] = useState(null); // null = not available
  useEffect(() => {
    if (DESIGN_PREVIEW_ROLE) { setHousehold([["r0", true], ["r0", false], ["r0", false], ["r2", false], ["r4", true], ["r5", true], ["r5", false]].map(([resident_id, is_adult]) => ({ resident_id, is_adult }))); return; }
    fetchHouseholdCounts().then(setHousehold).catch((err) => { console.warn('Household counts unavailable:', err.message); });
  }, []);
  const dashResidents = filterByProperty(LIVE_RESIDENTS, selectedProperty).filter(r => !r.status || r.status === "active");
  const dashResidentIds = new Set(dashResidents.map(r => r._uuid));
  const dashHousehold = (household || []).filter(h => dashResidentIds.has(h.resident_id));
  const occupiedUnits = new Set(dashResidents.map(r => `${r.propertyId}|${r.unit}`)).size;
  const childCount = dashHousehold.filter(h => h.is_adult === false).length;
  const peopleCount = dashResidents.length + dashHousehold.length;
  // Financials roll-up scoped to selectedProperty (or all)
  const adjLedger = getAdjustedLedger();
  const finLedger = selectedProperty === "all" ? adjLedger : adjLedger.filter(l => l.propertyId === selectedProperty);
  const finCurrentMonth = monthPT();
  const finCurrent = finLedger.filter(l => l.month === finCurrentMonth);
  const finRollupLedger = finCurrent.length > 0
    ? finCurrent
    : Object.values(finLedger.reduce((acc, l) => {
        if (!acc[l.residentId] || acc[l.residentId].month < l.month) acc[l.residentId] = l;
        return acc;
      }, {}));
  // Rent roll comes from the active lease per resident (same source as the
  // Financial Overview page). The rent_ledger view can return zero rows when a
  // lease is not marked active, which used to blank this card out entirely.
  const finResidents = filterByProperty(LIVE_RESIDENTS, selectedProperty)
    .map(r => ({ ...r, ...(LIVE_RESIDENTS_EXTENDED[r.id] || {}) }));
  const finRent = finResidents.reduce((s, r) => s + (r.rentAmount || 0), 0);
  const finCollected = finRollupLedger.reduce((s, l) => s + (l.tenantPaid || 0) + (l.hapReceived || 0), 0);
  const finTenantPaid = finRollupLedger.reduce((s, l) => s + (l.tenantPaid || 0), 0);
  const finHap = finRollupLedger.reduce((s, l) => s + (l.hapReceived || 0), 0);
  const finArrearsList = arrearsByResident(finLedger, filterByProperty(LIVE_RESIDENTS, selectedProperty));
  const finOutstanding = finArrearsList.reduce((s, a) => s + a.balance, 0);
  const finRate = finRent > 0 ? Math.round((finCollected / finRent) * 100) : 0;
  const finTopDelinquent = finArrearsList
    .filter(l => l.balance > 0)
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 5)
    .map(l => ({ ...l, resident: LIVE_RESIDENTS.find(r => r.id === l.residentId) }));

  return (
    <div>
      <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>Admin Dashboard</h1>
      <p style={s.sectionSub}>{propLabel}</p>

      <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: 8 }}>
        <StatCard label="Units" value={totalUnits} mobile={mobile} />
        <StatCard label="Occupied" value={occupiedUnits} accent={T.success} mobile={mobile} />
        <StatCard label="Vacant" value={Math.max(0, totalUnits - occupiedUnits)} accent={T.warn} mobile={mobile} />
        <StatCard label="People living here" value={peopleCount} accent={T.info} mobile={mobile} />
      </div>
      <p style={{ fontSize: 13, color: T.muted, margin: "0 0 20px" }}>
        {household
          ? `${peopleCount} people: ${dashResidents.length} lease holder${dashResidents.length === 1 ? "" : "s"} plus ${dashHousehold.length} household member${dashHousehold.length === 1 ? "" : "s"} (spouses, children and others), ${childCount} of them children.`
          : `${dashResidents.length} lease holders. Household members could not be loaded, so they are not counted here.`}
      </p>

      <div style={s.card}>
        <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Recent Work Orders</div>
        <table style={s.table}>
          <thead><tr>{["Issue", "Requester", "Unit", "Category", "Priority", "Status", "Assigned"].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
          <tbody>
            {maintenance.filter(m => MAINT_OPEN(m)).map(m => (
              <tr key={m.id} onClick={() => onOpenMaintenance && onOpenMaintenance(m.id)} style={{ cursor: onOpenMaintenance ? "pointer" : "default" }}
                onMouseEnter={e => { e.currentTarget.style.background = T.surfaceHover; }}
                onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}>
                <td style={s.td}>
                  <div style={{ fontWeight: 600, color: T.accent }}>{m.description}</div>
                  <div style={{ fontSize: 13, color: T.dim, marginTop: 2 }}>{m.id}</div>
                </td>
                <td style={s.td}>{m.residentName || m.requesterName || "—"}</td>
                <td style={s.td}>{m.unit || "—"}</td>
                <td style={s.td}>{m.category}</td>
                <td style={s.td}><Badge status={m.priority} type="priority" /></td>
                <td style={s.td}><Badge status={m.status} /></td>
                <td style={s.td}>{m.assignedTo || <span style={{ color: T.dim }}>Unassigned</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 24 }}>
        {(() => {
          const active = maintenance.filter(m => m.status !== "rejected");
          const openCount = active.filter(m => MAINT_OPEN(m)).length;
          return (<>
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Work Order Status</div>
              <DonutChart segments={[
                { value: active.filter(m => MAINT_AWAITING(m)).length, color: T.info, label: "New / Submitted" },
                { value: active.filter(m => MAINT_ACTIVE_WO(m)).length, color: T.warn, label: "To Do / In Progress" },
                { value: active.filter(m => MAINT_DONE(m)).length, color: T.success, label: "Completed" },
              ]} size={120} centerValue={String(openCount)} centerLabel="Open" mobile={mobile} />
            </div>
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Orders by Category</div>
              <MiniBarChart bars={Object.entries(active.filter(m => MAINT_OPEN(m)).reduce((acc, m) => ({ ...acc, [m.category]: (acc[m.category] || 0) + 1 }), {})).map(([label, value]) => ({ label, value, color: T.accent }))} mobile={mobile} />
            </div>
          </>);
        })()}
      </div>
      <div style={s.card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Upcoming Inspections</div>
          {onNavigateTo && <button onClick={() => onNavigateTo("inspections")} style={{ ...s.btn("ghost"), fontSize: 13, padding: "2px 8px" }}>View all →</button>}
        </div>
        {/* Due within the next 12 months (overdue ones included), soonest first. */}
        {regInsp.filter(i => i.nextDue && i.nextDue < addDays(todayPT(), 365)).sort((a, b) => a.nextDue.localeCompare(b.nextDue)).slice(0, 3).map(i => (
          <div key={i.id} onClick={() => onNavigateTo && onNavigateTo("inspections")} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: `1px solid ${T.borderLight}`, cursor: onNavigateTo ? "pointer" : "default" }}>
            <div>
              <span style={{ fontWeight: 600 }}>{i.type}</span>
              <span style={{ color: T.muted, fontSize: 13, marginLeft: 10 }}>{i.authority}</span>
            </div>
            <span style={{ color: T.muted, fontSize: 13 }}>Due: {i.nextDue}</span>
          </div>
        ))}
      </div>
      <div style={s.card}>
        {(() => {
          const residents = filterByProperty(LIVE_RESIDENTS, selectedProperty);
          const certRows = residents.map(r => {
            const ext = LIVE_RESIDENTS_EXTENDED[r.id] || {};
            const approved = dashCerts.find(c => (c.residentId === r._uuid || c.residentName === r.name) && c.status === "approved");
            const pending = dashCerts.find(c => (c.residentId === r._uuid || c.residentName === r.name) && c.status === "pending_review");
            const cs = getCertStatus(ext.moveIn || ext.leaseStart, approved ? (approved.updatedAt || approved.createdAt) : null);
            return { ...r, ext, cs, approved, pending };
          }).sort((a, b) => (a.cs.daysUntil || 999) - (b.cs.daysUntil || 999));
          const needsAction = certRows.filter(r => !r.approved && ["overdue", "urgent", "due-soon", "upcoming"].includes(r.cs.status));
          const current = certRows.filter(r => r.approved || r.cs.status === "ok" || r.cs.status === "current");
          return (
            <>
              <button onClick={() => setShowCerts(v => !v)} aria-expanded={showCerts} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, width: "100%", background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit", color: "inherit", textAlign: "left" }}>
                <span style={{ fontWeight: 700, fontSize: 15 }}>Recertifications <span style={{ fontWeight: 400, fontSize: 13, color: needsAction.length ? T.warn : T.muted, marginLeft: 8 }}>{needsAction.length ? `${needsAction.length} need action` : "all current"} · {certRows.length} residents</span></span>
                <span style={{ fontSize: 13, color: T.accent, fontWeight: 600, whiteSpace: "nowrap" }}>{showCerts ? "Hide ▴" : "Show ▾"}</span>
              </button>
              {showCerts && <div style={{ marginTop: 14 }}>
              {needsAction.length === 0 && current.length === certRows.length && (
                <div style={{ padding: "12px 0", color: T.success, fontSize: 13, fontWeight: 600 }}>✓ All certifications are current</div>
              )}
              {needsAction.length > 0 && (
                <table style={s.table}>
                  <thead><tr>{["Resident", "Unit", "Status", "Due", ""].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
                  <tbody>
                    {needsAction.map(r => (
                      <tr key={r.id} onClick={() => onNavigateTo && onNavigateTo("recert")} style={{ cursor: onNavigateTo ? "pointer" : "default" }}
                        onMouseEnter={e => { if (onNavigateTo) e.currentTarget.style.background = T.surfaceHover; }}
                        onMouseLeave={e => { if (onNavigateTo) e.currentTarget.style.background = "transparent"; }}>
                        <td style={s.td}><span style={{ fontWeight: 600 }}>{r.name}</span></td>
                        <td style={s.td}>{r.unit}</td>
                        <td style={s.td}>
                          {r.pending ? <span style={{ ...s.badge(T.warnDim || "#fff3cd", T.warn), fontSize: 13 }}>Pending Review</span>
                            : <span style={{ ...s.badge(r.cs.color === "danger" ? (T.dangerDim || "#fde8e8") : r.cs.color === "warn" ? (T.warnDim || "#fff3cd") : (T.infoDim || "#e8f0fe"), r.cs.color === "danger" ? T.danger : r.cs.color === "warn" ? T.warn : T.info), fontSize: 13 }}>{r.cs.label}</span>}
                        </td>
                        <td style={s.td}><span style={{ fontSize: 13, color: r.cs.color === "danger" ? T.danger : T.muted }}>{r.cs.daysUntil != null ? (r.cs.daysUntil < 0 ? `${Math.abs(r.cs.daysUntil)}d overdue` : `${r.cs.daysUntil}d`) : "—"}</span></td>
                        <td style={s.td}>{r.pending && <span style={{ fontSize: 13, color: T.accent, fontWeight: 600 }}>Review →</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {needsAction.length === 0 && current.length < certRows.length && (
                <div style={{ padding: "12px 0", color: T.muted, fontSize: 13 }}>No certifications currently need attention</div>
              )}
              <div style={{ marginTop: 8, fontSize: 13, color: T.dim }}>{current.length} of {certRows.length} residents current</div>
              </div>}
            </>
          );
        })()}
      </div>
      {/* Per-property performance cards — portfolio view */}
      {selectedProperty === "all" && (
        <div style={{ marginBottom: 24 }}>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12 }}>Property Performance</div>
          <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap" }}>
            {LIVE_PROPERTIES.map(p => {
              const pMaint = maintenance.filter(m => m.propertyId === p.id);
              const pOpen = pMaint.filter(m => MAINT_OPEN(m)).length;
              const pCrit = pMaint.filter(m => m.priority === "critical" && MAINT_OPEN(m)).length;
              const pRes = LIVE_RESIDENTS.filter(r => r.propertyId === p.id);
              const pLedger = getAdjustedLedger().filter(r => r.propertyId === p.id);
              const pRent = pLedger.reduce((s, r) => s + r.rentDue, 0);
              const pColl = pLedger.reduce((s, r) => s + r.tenantPaid + r.hapReceived, 0);
              const pRate = pRent ? Math.round((pColl / pRent) * 100) : 0;
              return (
                <div key={p.id} onClick={() => onSelectProperty?.(p.id, "property")} style={{ ...s.card, flex: 1, minWidth: mobile ? "100%" : 280, cursor: "pointer" }}>
                  <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 2 }}>{p.name} <span style={{ fontSize: 14, color: T.accent }}>→</span></div>
                  <div style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>{p.totalUnits} units · {pRes.length} residents</div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                    {[
                      { label: "Open W/O", value: pOpen, color: pOpen > 0 ? T.warn : T.success },
                      { label: "Critical", value: pCrit, color: pCrit > 0 ? T.danger : T.success },
                      { label: "Collection", value: `${pRate}%`, color: pRate >= 95 ? T.success : pRate >= 80 ? T.warn : T.danger },
                    ].map(st => (
                      <div key={st.label} style={{ flex: 1, minWidth: 70, padding: "12px 10px", background: T.bg, borderRadius: T.radiusSm, textAlign: "center" }}>
                        <div style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-0.01em", fontVariantNumeric: "tabular-nums", color: st.color, lineHeight: 1.1 }}>{st.value}</div>
                        <div style={{ fontSize: 13, color: T.muted, marginTop: 3 }}>{st.label}</div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Financials roll-up */}
      <div style={{ ...s.card, marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Financials <span style={{ fontSize: 13, color: T.muted, fontWeight: 400 }}>· {selectedProperty === "all" ? "all properties" : propLabel} · current month</span></div>
          {onSelectProperty && <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => onSelectProperty(selectedProperty, "financial")}>Full report →</button>}
        </div>
        <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: finTopDelinquent.length > 0 ? 16 : 0 }}>
          {(() => {
            const goFinance = onNavigateTo ? () => onNavigateTo("financial") : undefined;
            return <>
              <StatCard label="Monthly Rent" value={`$${finRent.toLocaleString()}`} accent={T.accent} mobile={mobile} onClick={goFinance} />
              <StatCard label="Collected" value={`$${finCollected.toLocaleString()}`} accent={T.success} mobile={mobile} onClick={goFinance} />
              <StatCard label="Tenant Paid" value={`$${finTenantPaid.toLocaleString()}`} accent={T.info} mobile={mobile} onClick={goFinance} />
              <StatCard label="HAP / Subsidy" value={`$${finHap.toLocaleString()}`} accent={T.info} mobile={mobile} onClick={goFinance} />
              <StatCard label="Collection Rate" value={`${finRate}%`} accent={finRate >= 95 ? T.success : finRate >= 80 ? T.warn : T.danger} mobile={mobile} onClick={goFinance} />
              <StatCard label="Outstanding" value={`$${finOutstanding.toLocaleString()}`} accent={finOutstanding > 0 ? T.danger : T.success} mobile={mobile} onClick={goFinance} />
            </>;
          })()}
        </div>
        {finTopDelinquent.length > 0 && (
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: T.muted, marginBottom: 8 }}>Top delinquencies</div>
            <table style={s.table}>
              <thead><tr>{["Resident", "Unit", "Months Behind", "Balance"].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
              <tbody>
                {finTopDelinquent.map((l, i) => (
                  <tr key={i} onClick={() => onNavigateTo && onNavigateTo("financial")} style={{ cursor: onNavigateTo ? "pointer" : "default" }}
                    onMouseEnter={e => { if (onNavigateTo) e.currentTarget.style.background = T.surfaceHover; }}
                    onMouseLeave={e => { if (onNavigateTo) e.currentTarget.style.background = "transparent"; }}>
                    <td style={s.td}>{l.resident?.name || "—"}</td>
                    <td style={s.td}>{l.resident?.unit || "—"}</td>
                    <td style={s.td}>{l.monthsBehind || 0}</td>
                    <td style={{ ...s.td, fontWeight: 600, color: T.danger }}>${(l.balance || 0).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ActivityFeed items={notifications} mobile={mobile} />
    </div>
  );
};

// --- MAINTENANCE DASHBOARD (Staff) ---
const MaintenanceDashboard = ({ mobile, maintenance, notifications, profile, staffMembers = [], threads = [], onOpenWorkOrder, onOpenMessages, onNavigateTo }) => {
  const staffName = profile?.displayName || profile?.email?.split("@")[0] || "Staff";
  // Permissive match that avoids short-name false positives:
  //  - case-insensitive equality on full display name
  //  - whole-word display-name containment (only if display name is >= 4 chars)
  //  - first-name match only if first name is >= 4 chars
  //  - staff_members linked by email
  const userEmail = (profile?.email || "").toLowerCase();
  const myDisplayLc = staffName.toLowerCase().trim();
  const myFirstName = myDisplayLc.split(/\s+/)[0] || "";
  const wholeWord = (haystack, needle) => {
    if (!needle || needle.length < 4) return false;
    return new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(haystack);
  };
  const matchesMe = (assignee) => {
    if (!assignee) return false;
    const a = assignee.toLowerCase().trim();
    if (a === myDisplayLc) return true;
    if (wholeWord(a, myDisplayLc)) return true;
    if (myFirstName.length >= 4 && (a === myFirstName || wholeWord(a, myFirstName))) return true;
    return staffMembers.some(s => s.name && s.name.toLowerCase() === a && (s.email || "").toLowerCase() === userEmail);
  };
  const myOrders = maintenance.filter(m => matchesMe(m.assignedTo) && MAINT_OPEN(m));
  return (
    <div>
      <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>My Dashboard</h1>
      <p style={s.sectionSub}>{staffName} — Maintenance Staff</p>
      <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: 24 }}>
        <StatCard label="My Open Orders" value={myOrders.length} accent={T.warn} mobile={mobile} onClick={onNavigateTo ? () => onNavigateTo("work-orders") : undefined} />
        <StatCard label="Unassigned" value={maintenance.filter(m => !m.assignedTo).length} accent={T.danger} mobile={mobile} onClick={onNavigateTo ? () => onNavigateTo("work-orders") : undefined} />
        <StatCard label="Completed (Month)" value={maintenance.filter(m => MAINT_DONE(m)).length} accent={T.success} mobile={mobile} onClick={onNavigateTo ? () => onNavigateTo("work-orders") : undefined} />
      </div>
      <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 24 }}>
        <div style={s.card}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Completion Rate</div>
          <div style={{ display: "flex", alignItems: "center", gap: mobile ? 16 : 24 }}>
            <ProgressRing value={maintenance.filter(m => MAINT_DONE(m)).length} max={maintenance.length} color={T.success} size={90} label="Complete" mobile={mobile} />
            <div>
              <div style={{ fontSize: 13, color: T.muted, marginBottom: 4 }}>{maintenance.filter(m => MAINT_DONE(m)).length} of {maintenance.length} completed</div>
              <div style={{ fontSize: 13, color: T.muted }}>{maintenance.filter(m => m.status === "in-progress").length} in progress</div>
              <div style={{ fontSize: 13, color: T.muted }}>{maintenance.filter(m => MAINT_AWAITING(m)).length} awaiting action</div>
            </div>
          </div>
        </div>
        <div style={s.card}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Open by Priority</div>
          <MiniBarChart bars={[
            { label: "Critical", value: maintenance.filter(m => m.priority === "critical" && MAINT_OPEN(m)).length, color: T.danger },
            { label: "Urgent", value: maintenance.filter(m => m.priority === "urgent" && MAINT_OPEN(m)).length, color: T.warn },
            { label: "Routine", value: maintenance.filter(m => m.priority === "routine" && MAINT_OPEN(m)).length, color: T.info },
          ]} mobile={mobile} />
        </div>
      </div>
      <div style={s.card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>My Work Orders</div>
          <span style={{ fontSize: 13, color: T.muted }}>Matching: <strong>{staffName}</strong></span>
        </div>
        {myOrders.length === 0 ? (
          <EmptyState icon="🔧" text={`No open work orders assigned to ${staffName}. Open work orders assigned to other names won't show here — check the Work Orders page (All filter).`} />
        ) : myOrders.map(m => (
          <div key={m.id} onClick={() => onOpenWorkOrder && onOpenWorkOrder(m.id)} style={{ ...s.card, marginBottom: 10, padding: 14, cursor: onOpenWorkOrder ? "pointer" : "default", transition: "background 0.15s" }}
            onMouseEnter={e => { if (onOpenWorkOrder) e.currentTarget.style.background = T.surfaceHover; }}
            onMouseLeave={e => { if (onOpenWorkOrder) e.currentTarget.style.background = T.surface; }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
              <span style={{ fontWeight: 700 }}>{m.id} — {m.category}</span>
              <Badge status={m.priority} type="priority" />
            </div>
            <div style={{ color: T.muted, fontSize: 13 }}>Unit {m.unit} · {m.description}</div>
            {m.assignedTo && <div style={{ color: T.dim, fontSize: 13, marginTop: 4 }}>Assigned to: {m.assignedTo}</div>}
            {m.projectedComplete && <div style={{ color: T.dim, fontSize: 13, marginTop: 6 }}>Est. complete: {m.projectedComplete}</div>}
          </div>
        ))}
      </div>

      {/* Recent Messages — click to jump to Communications */}
      <div style={{ ...s.card, marginTop: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Recent Messages</div>
          {onOpenMessages && <button onClick={() => onOpenMessages()} style={{ ...s.btn("ghost"), fontSize: 13, padding: "2px 8px" }}>View all →</button>}
        </div>
        {threads.length === 0 ? (
          <EmptyState icon="💬" text="No messages yet." />
        ) : (
          <div>
            {[...threads].sort((a, b) => new Date(b.lastDate) - new Date(a.lastDate)).slice(0, 5).map(t => {
              const resident = LIVE_RESIDENTS.find(r => t.participants.includes(r.id));
              const name = t.type === "broadcast" ? "Broadcast" : (resident?.name || "Unknown");
              return (
                <div key={t.id} onClick={() => onOpenMessages && onOpenMessages(t.id)} style={{
                  padding: "10px 12px", borderRadius: T.radiusSm, marginBottom: 6, cursor: onOpenMessages ? "pointer" : "default",
                  background: t.unread > 0 ? T.accentDim : "transparent", borderBottom: `1px solid ${T.borderLight}`,
                }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 2 }}>
                    <span style={{ fontWeight: t.unread > 0 ? 700 : 600, fontSize: 13 }}>{name}</span>
                    <span style={{ fontSize: 13, color: T.dim }}>{new Date(t.lastDate).toLocaleDateString()}</span>
                  </div>
                  <div style={{ fontSize: 13, color: T.muted, marginBottom: 2 }}>{t.subject}</div>
                  <div style={{ fontSize: 13, color: T.dim, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.lastMessage}</div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <ActivityFeed items={notifications} mobile={mobile} />
    </div>
  );
};

// --- MAINTENANCE PAGE (Resident) ---
const ResidentMaintenance = ({ mobile, maintenance, onSubmit, onUpdate, rc }) => {
  const { t } = useI18n();
  const [replyDrafts, setReplyDrafts] = useState({}); // { [requestId]: text }
  const [replyFiles, setReplyFiles] = useState({}); // { [requestId]: File[] }
  const [replySubmitting, setReplySubmitting] = useState({});
  const [showForm, setShowForm] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [success, showSuccess] = useSuccess();
  const [formData, setFormData] = useState({ category: "Plumbing", urgency: "routine", description: "", permission: "Yes, enter anytime" });
  const [photoFiles, setPhotoFiles] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [statusFilter, setStatusFilter] = useState("active");
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({ category: "", priority: "", description: "" });
  const [editExistingPhotos, setEditExistingPhotos] = useState([]); // photos that came in on the request
  const [editNewPhotoFiles, setEditNewPhotoFiles] = useState([]); // newly-picked File objects to upload on save
  const [editSaving, setEditSaving] = useState(false);
  const RESIDENT_EDITABLE_STATUSES = ["new", "submitted", "needs-info"];
  const photoInputRef = useRef(null);
  const allMyRequests = maintenance.filter(m => m.unit === (rc?.unit || ""));
  const myRequests = (() => {
    if (statusFilter === "all") return allMyRequests;
    if (statusFilter === "done") return allMyRequests.filter(m => MAINT_DONE(m) || m.status === "rejected");
    // "active" — everything that's still open (new, needs-info, todo, in-progress, legacy submitted)
    return allMyRequests.filter(m => MAINT_OPEN(m));
  })();
  const counts = {
    active: allMyRequests.filter(m => MAINT_OPEN(m)).length,
    done: allMyRequests.filter(m => MAINT_DONE(m) || m.status === "rejected").length,
    all: allMyRequests.length,
  };

  const handlePhotoSelect = (e) => {
    const files = Array.from(e.target.files || []);
    // Accept anything tagged as an image OR an iPhone HEIC/HEIF (some
    // browsers don't tag those with image/*)
    const imageFiles = files.filter(f => {
      const t = (f.type || "").toLowerCase();
      const n = (f.name || "").toLowerCase();
      return t.startsWith("image/") || t.includes("heic") || t.includes("heif") || n.endsWith(".heic") || n.endsWith(".heif");
    });
    setPhotoFiles(prev => [...prev, ...imageFiles].slice(0, 5));
  };

  const removePhoto = (idx) => {
    setPhotoFiles(prev => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async () => {
    if (!formData.description.trim()) return;
    setUploading(true);
    const uploadedPhotos = [];
    for (const original of photoFiles) {
      try {
        // Convert iPhone HEIC photos to JPEG so admin browsers can render them
        const file = await convertHeicIfNeeded(original);
        const photo = await uploadMaintenancePhoto(file, rc?.unit || 'unknown');
        if (photo?.url) uploadedPhotos.push({ url: photo.url, name: photo.name, path: photo.path });
      } catch (err) {
        console.warn(`Photo ${original.name} upload failed:`, err);
      }
    }
    const newReq = {
      id: `MR-${2406 + maintenance.length}`,
      unit: rc?.unit || "",
      propertyId: rc?.propertyId || "",
      category: formData.category,
      priority: formData.urgency,
      status: "new",
      source: "resident",
      description: formData.description.trim(),
      submitted: todayPT(),
      assignedTo: null,
      queuePos: maintenance.filter(m => MAINT_OPEN(m)).length + 1,
      projectedComplete: null,
      notes: [],
      photos: uploadedPhotos,
    };
    onSubmit(newReq);
    setFormData({ category: "Plumbing", urgency: "routine", description: "", permission: "Yes, enter anytime" });
    setPhotoFiles([]);
    setShowForm(false);
    setUploading(false);
    showSuccess("Request submitted! You'll receive updates as it progresses.");
  };

  return (
    <div>
      <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26, marginBottom: 4 }}>{t("maint_title")}</h1>
      <p style={s.sectionSub}>{t("maint_subtitle")}</p>

      {/* Emergency call-out — always visible at the top */}
      <div style={{
        background: T.dangerDim,
        border: `1px solid ${T.danger}`,
        borderLeft: `4px solid ${T.danger}`,
        borderRadius: T.radiusSm,
        padding: mobile ? "12px 14px" : "14px 18px",
        marginBottom: 16,
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
      }}>
        <div style={{ fontSize: 22, lineHeight: 1, flexShrink: 0 }}></div>
        <div style={{ flex: 1 }}>
          <div style={{ fontWeight: 700, fontSize: 14, color: T.danger, marginBottom: 2 }}>{t("maint_emergency_title")}</div>
          <div style={{ fontSize: 13, color: T.text }}>
            {t("maint_emergency_body")} <strong><a href="tel:911" style={{ color: T.danger, textDecoration: "none" }}>911</a></strong> {t("maint_emergency_body2")}
          </div>
        </div>
      </div>

      {!showForm && (
        <button onClick={() => setShowForm(true)} style={{
          width: "100%", padding: mobile ? "16px" : "18px 22px", marginBottom: 16,
          background: T.accent, color: "#fff", border: "none", borderRadius: T.radius,
          fontSize: mobile ? 15 : 16, fontWeight: 700, cursor: "pointer",
          display: "flex", alignItems: "center", justifyContent: "center", gap: 10,
          boxShadow: "0 2px 8px rgba(0,0,0,0.08)",
        }}>
          <span style={{ fontSize: 22, lineHeight: 1 }}>＋</span>
          <span>{t("maint_new_btn")}</span>
        </button>
      )}
      {showForm && (
        <button onClick={() => setShowForm(false)} style={{ ...s.btn("ghost"), marginBottom: 12 }}>Cancel</button>
      )}
      <div style={{ marginBottom: 12 }}>
        <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px", display: "inline-flex", alignItems: "center", gap: 6 }} onClick={() => setShowQr(!showQr)}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="3" height="3"/><rect x="19" y="14" width="2" height="2"/><rect x="14" y="19" width="2" height="2"/><rect x="19" y="19" width="2" height="2"/></svg>
          {showQr ? t("maint_hide_qr") : t("maint_share_qr")}
        </button>
      </div>
      {showQr && rc?.unit && (
        <div style={{ ...s.card, textAlign: "center", marginBottom: 16 }}>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>{rc.property || ""} — Unit {rc.unit}</div>
          <div style={{ fontSize: 13, color: T.muted, marginBottom: 12 }}>{t("maint_qr_anyone")}</div>
          <QRCodeCanvas
            id="resident-qr"
            value={maintenanceQrUrl(rc.unit, rc.propertyId)}
            size={180}
            level="M"
            includeMargin
          />
          <div style={{ marginTop: 10 }}>
            <button style={{ ...s.btn("ghost"), fontSize: 13 }} onClick={() => {
              const canvas = document.getElementById("resident-qr");
              if (canvas) { const a = document.createElement("a"); a.download = `QR-Unit-${rc.unit}.png`; a.href = canvas.toDataURL(); a.click(); }
            }}>{t("maint_qr_download")}</button>
          </div>
        </div>
      )}
      <SuccessMessage message={success} />
      {showForm && (
        <div style={{ ...s.card, borderColor: T.accent, borderWidth: 1 }}>
          <div style={{ fontWeight: 700, marginBottom: 16, fontSize: 15 }}>{t("maint_form_title")}</div>
          <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 14 }}>
            <div><label style={s.label}>{t("maint_form_category")}</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={formData.category} onChange={e => setFormData(p => ({ ...p, category: e.target.value }))}><option>Plumbing</option><option>Electrical</option><option>HVAC</option><option>Appliance</option><option>Structural</option><option>Pest</option><option>Other</option></select></div>
            <div><label style={s.label}>{t("maint_form_urgency")}</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={formData.urgency} onChange={e => setFormData(p => ({ ...p, urgency: e.target.value }))}><option value="routine">{t("maint_form_u_routine")}</option><option value="urgent">{t("maint_form_u_urgent")}</option><option value="critical">{t("maint_form_u_critical")}</option></select></div>
          </div>
          <div style={{ marginBottom: 14 }}><label style={s.label}>{t("maint_form_description")}</label><textarea style={{ ...s.input, minHeight: 80, resize: "vertical" }} placeholder={t("maint_form_desc_placeholder")} value={formData.description} onChange={e => setFormData(p => ({ ...p, description: e.target.value }))} /></div>
          <div style={{ marginBottom: 14 }}><label style={s.label}>{t("maint_form_perm_label")}</label><select style={{ ...s.select, width: "100%" }} value={formData.permission} onChange={e => setFormData(p => ({ ...p, permission: e.target.value }))}><option>{t("maint_form_perm_anytime")}</option><option>{t("maint_form_perm_contact")}</option><option>{t("maint_form_perm_home")}</option></select></div>
          <div style={{ marginBottom: 14 }}>
            <label style={s.label}>{t("maint_form_photos_label")}</label>
            <input ref={photoInputRef} type="file" accept="image/*,.heic,.heif" multiple style={{ display: "none" }} onChange={handlePhotoSelect} />
            <div onClick={() => photoInputRef.current?.click()} onDragOver={e => { e.preventDefault(); e.stopPropagation(); }} onDrop={e => { e.preventDefault(); e.stopPropagation(); handlePhotoSelect({ target: { files: e.dataTransfer.files } }); }} style={{ border: `2px dashed ${T.border}`, borderRadius: T.radiusSm, padding: 24, textAlign: "center", color: T.dim, cursor: "pointer" }}>
              {photoFiles.length === 0 ? t("maint_form_photo_empty") : (photoFiles.length === 1 ? t("maint_form_photo_count", { n: 1 }) : t("maint_form_photo_count_plural", { n: photoFiles.length }))}
            </div>
            {photoFiles.length > 0 && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                {photoFiles.map((f, i) => (
                  <div key={i} style={{ position: "relative", width: 64, height: 64, borderRadius: 6, overflow: "hidden", border: `1px solid ${T.border}` }}>
                    <img src={URL.createObjectURL(f)} alt={f.name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                    <button onClick={() => removePhoto(i)} style={{ position: "absolute", top: 2, right: 2, background: "rgba(0,0,0,0.6)", color: "#fff", border: "none", borderRadius: "50%", width: 18, height: 18, fontSize: 13, cursor: "pointer", lineHeight: "16px", textAlign: "center", padding: 0 }}>x</button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <button style={s.btn()} onClick={handleSubmit} disabled={uploading}>{uploading ? t("maint_form_uploading") : t("maint_form_submit")}</button>
        </div>
      )}
      {allMyRequests.length > 0 && (
        <div style={{ display: "flex", gap: 6, marginBottom: 12, flexWrap: "wrap" }}>
          {[["active", `${t("maint_filter_active")} (${counts.active})`], ["done", `${t("maint_filter_done")} (${counts.done})`], ["all", `${t("maint_filter_all")} (${counts.all})`]].map(([k, label]) => {
            const active = statusFilter === k;
            return (
              <button key={k} onClick={() => setStatusFilter(k)} style={{
                padding: "6px 14px", fontSize: 13, fontWeight: 600, borderRadius: T.radiusSm, cursor: "pointer",
                background: active ? T.accent : T.bg, color: active ? "#fff" : T.text, border: `1px solid ${active ? T.accent : T.border}`,
              }}>{label}</button>
            );
          })}
        </div>
      )}
      {allMyRequests.length > 0 && myRequests.length === 0 && (
        <EmptyState icon="✅" text={statusFilter === "done" ? t("maint_empty_done") : t("maint_empty_active")} />
      )}
      {myRequests.map(m => {
        const isEditing = editingId === m.id;
        const isEditable = RESIDENT_EDITABLE_STATUSES.includes(m.status) && onUpdate;
        if (isEditing) {
          const totalPhotos = editExistingPhotos.length + editNewPhotoFiles.length;
          return (
            <div key={m.id} style={{ ...s.card }}>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12 }}>Edit Request #{m.id}</div>
              <div style={{ ...s.grid("1fr 1fr", mobile), gap: 12, marginBottom: 12 }}>
                <div>
                  <label style={s.label}>Category</label>
                  <select style={{ ...s.mSelect(mobile), width: "100%" }} value={editForm.category} onChange={e => setEditForm(f => ({ ...f, category: e.target.value }))}>
                    {["Plumbing", "Electrical", "HVAC", "Appliance", "Structural", "Pest", "Other"].map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                </div>
                <div>
                  <label style={s.label}>Urgency</label>
                  <select style={{ ...s.mSelect(mobile), width: "100%" }} value={editForm.priority} onChange={e => setEditForm(f => ({ ...f, priority: e.target.value }))}>
                    {["routine", "urgent", "critical"].map(p => <option key={p} value={p}>{p}</option>)}
                  </select>
                </div>
              </div>
              <div style={{ marginBottom: 12 }}>
                <label style={s.label}>Description</label>
                <textarea style={{ ...s.input, width: "100%", minHeight: 80, resize: "vertical" }} value={editForm.description} onChange={e => setEditForm(f => ({ ...f, description: e.target.value }))} />
              </div>
              {/* Photos: existing + new */}
              <div style={{ marginBottom: 14 }}>
                <label style={s.label}>Photos ({totalPhotos}/5)</label>
                {editExistingPhotos.length > 0 && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
                    {editExistingPhotos.map((p, i) => {
                      const url = typeof p === "string" ? p : p.url;
                      const name = typeof p === "string" ? `photo-${i + 1}` : (p.name || `photo-${i + 1}`);
                      return (
                        <div key={i} style={{ position: "relative", width: 80, height: 80 }}>
                          <a href={url} target="_blank" rel="noreferrer" title={name}>
                            <img src={url} alt={name} style={{ width: "100%", height: "100%", objectFit: "cover", borderRadius: T.radiusSm, border: `1px solid ${T.border}` }} />
                          </a>
                          <button type="button" onClick={() => setEditExistingPhotos(prev => prev.filter((_, j) => j !== i))} style={{ position: "absolute", top: -6, right: -6, width: 22, height: 22, borderRadius: "50%", border: "none", background: T.danger, color: "#fff", cursor: "pointer", fontSize: 13, lineHeight: 1, padding: 0 }} aria-label="Remove">✕</button>
                        </div>
                      );
                    })}
                  </div>
                )}
                {editNewPhotoFiles.length > 0 && (
                  <div style={{ fontSize: 13, color: T.muted, marginBottom: 8 }}>
                    {editNewPhotoFiles.map((f, i) => (
                      <div key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span>{f.name} ({(f.size / 1024).toFixed(1)} KB)</span>
                        <button type="button" onClick={() => setEditNewPhotoFiles(prev => prev.filter((_, j) => j !== i))} style={{ background: "none", border: "none", color: T.danger, cursor: "pointer", fontSize: 13 }}>Remove</button>
                      </div>
                    ))}
                  </div>
                )}
                <label style={{ ...s.btn("ghost"), display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, cursor: totalPhotos >= 5 ? "not-allowed" : "pointer", opacity: totalPhotos >= 5 ? 0.5 : 1 }}>
                  Add Photo
                  <input type="file" multiple accept="image/*,.heic,.heif" disabled={totalPhotos >= 5} style={{ display: "none" }} onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    const imageFiles = files.filter(f => {
                      const t = (f.type || "").toLowerCase();
                      const n = (f.name || "").toLowerCase();
                      return t.startsWith("image/") || t.includes("heic") || t.includes("heif") || n.endsWith(".heic") || n.endsWith(".heif");
                    });
                    setEditNewPhotoFiles(prev => [...prev, ...imageFiles].slice(0, 5 - editExistingPhotos.length));
                    e.target.value = ""; // allow re-picking the same file
                  }} />
                </label>
                <div style={{ fontSize: 13, color: T.muted, marginTop: 6 }}>Up to 5 photos total. iPhone HEIC photos convert automatically.</div>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button disabled={!editForm.description.trim() || editSaving} style={s.btn("primary")} onClick={async () => {
                  setEditSaving(true);
                  try {
                    // Upload any newly-picked photos
                    const uploadedPhotos = [];
                    for (const original of editNewPhotoFiles) {
                      try {
                        const file = await convertHeicIfNeeded(original);
                        const photo = await uploadMaintenancePhoto(file, m.unit || rc?.unit || "unknown");
                        if (photo?.url) uploadedPhotos.push({ url: photo.url, name: photo.name, path: photo.path });
                      } catch (err) {
                        console.warn(`Photo ${original.name} upload failed during edit:`, err);
                      }
                    }
                    const photos = [...editExistingPhotos, ...uploadedPhotos];
                    await onUpdate(m.id, {
                      category: editForm.category,
                      priority: editForm.priority,
                      description: editForm.description.trim(),
                      photos,
                    });
                    setEditingId(null);
                    setEditNewPhotoFiles([]);
                    showSuccess(`Request updated${uploadedPhotos.length > 0 ? ` (${uploadedPhotos.length} photo${uploadedPhotos.length > 1 ? "s" : ""} added)` : ""}`);
                  } catch (err) {
                    showSuccess("Error: " + err.message);
                  } finally { setEditSaving(false); }
                }}>{editSaving ? "Saving..." : "Save Changes"}</button>
                <button style={s.btn("ghost")} disabled={editSaving} onClick={() => { setEditingId(null); setEditNewPhotoFiles([]); }}>Cancel</button>
              </div>
            </div>
          );
        }
        return (
        <div key={m.id} style={s.card}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 10, gap: 10 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 15, color: T.text, marginBottom: 4 }}>{m.description}</div>
              <div style={{ fontSize: 13, color: T.muted }}>{m.category}</div>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <Badge status={m.priority} type="priority" />
              <Badge status={m.status} />
              {isEditable && (
                <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => {
                  setEditingId(m.id);
                  setEditForm({ category: m.category, priority: m.priority, description: m.description });
                  setEditExistingPhotos(Array.isArray(m.photos) ? m.photos : []);
                  setEditNewPhotoFiles([]);
                }}>Edit</button>
              )}
            </div>
          </div>
          <div style={{ display: "flex", gap: 20, fontSize: 13, color: T.muted, flexWrap: "wrap" }}>
            <span>{t("maint_status_submitted", { date: m.submitted })}</span>
            {m.assignedTo && <span>{t("maint_status_assigned", { name: m.assignedTo })}</span>}
            {m.queuePos && MAINT_OPEN(m) && <span style={{ color: T.accent }}>{t("maint_status_queue", { n: m.queuePos })}</span>}
            {m.projectedComplete && <span>{t("maint_status_est", { date: m.projectedComplete })}</span>}
            <span style={{ color: T.dim, fontSize: 13, marginLeft: "auto" }}>#{m.id}</span>
          </div>
          {(Array.isArray(m.notes) ? m.notes : []).length > 0 && (
            <div style={{ marginTop: 12, padding: 12, background: T.bg, borderRadius: T.radiusSm }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: T.muted, marginBottom: 6 }}>Updates</div>
              {(Array.isArray(m.notes) ? m.notes : []).map((n, i) => <div key={i} style={{ fontSize: 13, color: T.text, marginBottom: 4 }}><span style={{ fontWeight: 600 }}>{n.by}</span> <span style={{ color: T.dim }}>({n.date})</span>: {n.text}</div>)}
            </div>
          )}
          {m.status === "needs-info" && onUpdate && (() => {
            const notes = Array.isArray(m.notes) ? m.notes : [];
            const lastInfoReq = [...notes].reverse().find(n => /^Needs info:/i.test(n.text || ""));
            const submitting = !!replySubmitting[m.id];
            const draft = replyDrafts[m.id] || "";
            const files = replyFiles[m.id] || [];
            return (
              <div style={{ marginTop: 12, padding: 14, background: T.warnDim, borderLeft: `3px solid ${T.warn}`, borderRadius: T.radiusSm }}>
                <div style={{ fontWeight: 700, fontSize: 14, color: T.warn, marginBottom: 6 }}>Management is asking for more info</div>
                {lastInfoReq && (
                  <div style={{ fontSize: 13, color: T.text, marginBottom: 10, fontStyle: "italic" }}>
                    "{lastInfoReq.text.replace(/^Needs info:\s*/i, "")}"
                  </div>
                )}
                <textarea
                  style={{ ...s.input, width: "100%", minHeight: 80, resize: "vertical", marginBottom: 10 }}
                  placeholder="Type your response…"
                  value={draft}
                  onChange={e => setReplyDrafts(prev => ({ ...prev, [m.id]: e.target.value }))}
                />
                <div style={{ marginBottom: 10 }}>
                  <label style={{ fontSize: 13, fontWeight: 600, color: T.muted, display: "block", marginBottom: 4 }}>Add photos or files (optional)</label>
                  <input
                    type="file"
                    multiple
                    accept="image/*,.heic,.heif,.pdf"
                    style={{ fontSize: 13 }}
                    onChange={e => setReplyFiles(prev => ({ ...prev, [m.id]: Array.from(e.target.files || []) }))}
                  />
                  {files.length > 0 && (
                    <div style={{ marginTop: 6, fontSize: 13, color: T.muted }}>
                      {files.map((f, i) => <div key={i}>{f.name} ({(f.size / 1024).toFixed(1)} KB)</div>)}
                    </div>
                  )}
                </div>
                <button
                  disabled={submitting || (!draft.trim() && files.length === 0)}
                  style={s.btn("primary")}
                  onClick={async () => {
                    const text = (draft || "").trim();
                    if (!text && files.length === 0) return;
                    setReplySubmitting(prev => ({ ...prev, [m.id]: true }));
                    try {
                      // Upload any attached files (HEIC → JPEG client-side, then to maintenance-photos bucket)
                      const newPhotos = [];
                      for (const original of files) {
                        try {
                          const file = await convertHeicIfNeeded(original);
                          const photo = await uploadMaintenancePhoto(file, m.unit || "unknown");
                          if (photo?.url) newPhotos.push({ url: photo.url, name: photo.name, path: photo.path });
                        } catch (err) { console.warn(`Reply attachment ${original.name} failed:`, err); }
                      }
                      const existingPhotos = Array.isArray(m.photos) ? m.photos : [];
                      const noteText = text || (newPhotos.length === 1 ? "Attached a photo." : `Attached ${newPhotos.length} files.`);
                      const newNotes = [...notes, { by: rc?.name || "Resident", date: todayPT(), text: noteText }];
                      const changes = { status: "new", notes: newNotes };
                      if (newPhotos.length > 0) changes.photos = [...existingPhotos, ...newPhotos];
                      await onUpdate(m.id, changes);
                      showSuccess(`Response sent${newPhotos.length > 0 ? ` with ${newPhotos.length} attachment${newPhotos.length > 1 ? "s" : ""}` : ""}.`);
                      setReplyDrafts(prev => { const next = { ...prev }; delete next[m.id]; return next; });
                      setReplyFiles(prev => { const next = { ...prev }; delete next[m.id]; return next; });
                    } catch (err) { showSuccess("Error: " + err.message); }
                    setReplySubmitting(prev => { const next = { ...prev }; delete next[m.id]; return next; });
                  }}
                >{submitting ? "Sending…" : "Send Response"}</button>
              </div>
            );
          })()}
        </div>
        );
      })}
    </div>
  );
};

// --- WORK ORDERS (Maintenance Staff) ---
const WorkOrders = ({ mobile, maintenance, onUpdate, onAdd, profile, vendors = [], staffMembers = [], pendingOpenId, onClearPendingOpen }) => {
  const staffName = profile?.displayName || profile?.email?.split("@")[0] || "Staff";
  const maintStaff = staffMembers.filter(s => s.active && (s.role === "maintenance" || s.role === "admin" || s.role === "property_manager")).filter((s, i, arr) => arr.findIndex(x => x.name === s.name) === i);
  // The signed-in user might appear in the assignee field under multiple names:
  // their profile displayName, or any staff_members rows that share their email
  // (e.g., "Jeff Clapp" the user vs. "jeff clapp maint" the staff record).
  // Match case-insensitively, and also accept staff names that contain the
  // user's display name (so "jeff clapp maint" matches "Jeff Clapp").
  const userEmail = (profile?.email || "").toLowerCase();
  const myDisplayLc = staffName.toLowerCase().trim();
  const myFirstName = myDisplayLc.split(/\s+/)[0] || "";
  // Substring/word matches require >= 4 chars so short names like "Al"
  // don't catch every assignee whose name contains those letters.
  const wholeWord = (haystack, needle) => {
    if (!needle || needle.length < 4) return false;
    return new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(haystack);
  };
  const matchesMe = (assignee) => {
    if (!assignee) return false;
    const a = assignee.toLowerCase().trim();
    if (a === myDisplayLc) return true;
    if (wholeWord(a, myDisplayLc)) return true;
    if (myFirstName.length >= 4 && (a === myFirstName || wholeWord(a, myFirstName))) return true;
    return staffMembers.some(s => s.name && s.name.toLowerCase() === a && (s.email || "").toLowerCase() === userEmail);
  };
  const [topTab, setTopTab] = useState("workorders");
  const [assigneeFilter, setAssigneeFilter] = useState("all");
  const [selected, setSelected] = useState(null);
  const [success, showSuccess] = useSuccess();
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState({ unit: "", category: "Plumbing", priority: "routine", description: "", requesterName: "", assignedTo: staffName, vendorId: "" });

  useEffect(() => {
    if (!selected) return;
    const updated = maintenance.find(m => m.id === selected.id);
    if (updated && updated !== selected) setSelected(updated);
  }, [maintenance, selected]);

  // Auto-open a work order when navigated here from the dashboard
  useEffect(() => {
    if (!pendingOpenId) return;
    const row = maintenance.find(m => m.id === pendingOpenId);
    if (row) {
      setSelected(row);
      if (row.status === "done" || row.status === "rejected" || row.status === "completed") setTopTab("archive");
      else setTopTab("workorders");
    }
    if (onClearPendingOpen) onClearPendingOpen();
  }, [pendingOpenId, maintenance]);

  const todoRows = maintenance.filter(m => m.status === "todo" || m.status === "in-progress");
  const archiveRows = maintenance.filter(m => m.status === "done" || m.status === "rejected" || m.status === "completed");
  const applyAssignee = (rows) => assigneeFilter === "mine" ? rows.filter(r => matchesMe(r.assignedTo)) : rows;

  const issueCol = {
    key: "description", label: "Issue",
    render: (v, row) => (
      <div>
        <div style={{ fontWeight: 600, color: T.accent }}>{v}</div>
        <div style={{ fontSize: 13, color: T.dim, marginTop: 2 }}>{row.id}</div>
      </div>
    ),
    sortValue: row => (row.description || "").toLowerCase(),
  };

  const propertyOptions = [...new Set(maintenance.map(m => propertyDisplayName(m.propertyId)))];
  const workOrderCols = [
    issueCol,
    { key: "residentName", label: "Requester", render: (v, row) => v || row.requesterName || "—" },
    { key: "propertyId", label: "Property", render: v => propertyDisplayName(v), filterOptions: propertyOptions, filterValue: row => propertyDisplayName(row.propertyId) },
    { key: "unit", label: "Unit" },
    { key: "category", label: "Category", filterOptions: [...new Set(maintenance.map(m => m.category))] },
    { key: "priority", label: "Priority", render: v => <Badge status={v} type="priority" />, filterOptions: ["critical", "urgent", "routine"], filterValue: row => row.priority },
    { key: "status", label: "Status", render: v => <Badge status={v} />, filterOptions: ["todo", "in-progress"], filterValue: row => row.status },
    { key: "assignedTo", label: "Assigned To", render: v => v || <span style={{ color: T.dim }}>Unassigned</span> },
    { key: "vendorId", label: "Vendor", render: v => vendors.find(x => x.id === v)?.company || "—", filterOptions: [...new Set(vendors.map(v => v.company))], filterValue: row => vendors.find(x => x.id === row.vendorId)?.company || "" },
    { key: "projectedComplete", label: "Projected", render: v => v || "—" },
  ];
  const archiveCols = [
    issueCol,
    { key: "residentName", label: "Requester", render: (v, row) => v || row.requesterName || "—" },
    { key: "propertyId", label: "Property", render: v => propertyDisplayName(v), filterOptions: propertyOptions, filterValue: row => propertyDisplayName(row.propertyId) },
    { key: "unit", label: "Unit" },
    { key: "category", label: "Category", filterOptions: [...new Set(archiveRows.map(m => m.category))] },
    { key: "status", label: "Status", render: v => <Badge status={v} />, filterOptions: ["done", "rejected", "completed"], filterValue: row => row.status },
    { key: "assignedTo", label: "Worked By", render: v => v || <span style={{ color: T.dim }}>—</span> },
    { key: "completedDate", label: "Closed", render: (v, row) => v || row.convertedAt?.slice(0, 10) || "—" },
  ];

  const currentRows = topTab === "archive" ? applyAssignee(archiveRows) : applyAssignee(todoRows);
  const currentCols = topTab === "archive" ? archiveCols : workOrderCols;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10 }}>
        <div><h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>Work Orders</h1><p style={s.sectionSub}>Manage and update assigned maintenance requests</p></div>
        <div style={{ display: "flex", gap: 8 }}>
          {onAdd && <button onClick={() => setShowCreate(v => !v)} style={{ ...s.btn(showCreate ? "ghost" : "primary"), fontSize: 15, padding: "10px 18px", fontWeight: 600 }}>{showCreate ? "Cancel" : "New Request"}</button>}
          <ExportButton mobile={mobile} onClick={() => generateCSV([
            { label: "Issue", key: "description" }, { label: "Requester", key: "residentName", exportValue: r => r.residentName || r.requesterName || "" },
            { label: "Property", key: "propertyId", exportValue: r => propertyDisplayName(r.propertyId) }, { label: "Unit", key: "unit" },
            { label: "Category", key: "category" }, { label: "Status", key: "status" },
            { label: "Vendor", key: "vendorId", exportValue: r => vendors.find(v => v.id === r.vendorId)?.company || "" },
            { label: "Projected", key: "projectedComplete" }, { label: "Closed", key: "completedDate" }, { label: "ID", key: "id" },
          ], currentRows, topTab === "archive" ? "work_orders_archive" : "work_orders")} />
        </div>
      </div>
      <SuccessMessage message={success} />

      {showCreate && onAdd && (
        <div style={{ ...s.card, borderLeft: `3px solid ${T.warn}`, marginBottom: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Create Maintenance Request</div>
          <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
            <div><label style={s.label}>Unit *</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={createForm.unit} onChange={e => setCreateForm(f => ({ ...f, unit: e.target.value }))}>
                <option value="">Select unit...</option>
                {LIVE_RESIDENTS.map(r => <option key={r.id} value={r.unit}>{r.unit} — {r.name}</option>)}
              </select>
            </div>
            <div><label style={s.label}>Requester (optional)</label>
              <input style={{ ...s.mInput(mobile), width: "100%" }} value={createForm.requesterName} onChange={e => setCreateForm(f => ({ ...f, requesterName: e.target.value }))} placeholder="Who reported this?" />
            </div>
            <div><label style={s.label}>Category</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={createForm.category} onChange={e => setCreateForm(f => ({ ...f, category: e.target.value }))}>
                {["Plumbing", "Electrical", "HVAC", "Appliance", "Structural", "Pest", "Other"].map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div><label style={s.label}>Priority</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={createForm.priority} onChange={e => setCreateForm(f => ({ ...f, priority: e.target.value }))}>
                {["routine", "urgent", "critical"].map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div><label style={s.label}>Assign To</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={createForm.assignedTo} onChange={e => setCreateForm(f => ({ ...f, assignedTo: e.target.value }))}>
                <option value="">Unassigned</option>
                {maintStaff.map(m => <option key={m.id} value={m.name}>{m.name}{m.role === "property_manager" ? " (PM)" : m.role === "admin" ? " (Admin)" : ""}</option>)}
              </select>
            </div>
            <div><label style={s.label}>Vendor</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={createForm.vendorId} onChange={e => setCreateForm(f => ({ ...f, vendorId: e.target.value }))}>
                <option value="">—</option>
                {vendors.filter(v => v.active).map(v => <option key={v.id} value={v.id}>{v.company} ({v.trade})</option>)}
              </select>
            </div>
          </div>
          <div style={{ marginBottom: 14 }}><label style={s.label}>Description *</label><textarea style={{ ...s.mInput(mobile), width: "100%", minHeight: 60, resize: "vertical" }} value={createForm.description} onChange={e => setCreateForm(f => ({ ...f, description: e.target.value }))} placeholder="Describe the issue..." /></div>
          <button disabled={!createForm.unit || !createForm.description.trim()} onClick={() => {
            const res = LIVE_RESIDENTS.find(r => r.unit === createForm.unit);
            const req = {
              propertyId: res?.propertyId || "",
              unit: createForm.unit,
              category: createForm.category,
              priority: createForm.priority,
              description: createForm.description.trim(),
              source: "staff",
              status: "todo",
              requesterName: createForm.requesterName.trim() || null,
              assignedTo: createForm.assignedTo || null,
              vendorId: createForm.vendorId || null,
              notes: [],
            };
            onAdd(req);
            showSuccess(`Work order created for unit ${createForm.unit}`);
            setCreateForm({ unit: "", category: "Plumbing", priority: "routine", description: "", requesterName: "", assignedTo: staffName, vendorId: "" });
            setShowCreate(false);
          }} style={{ ...s.mBtn("primary", mobile) }}>Create Work Order</button>
        </div>
      )}

      <div style={{ display: "flex", gap: 8, marginBottom: 14, borderBottom: `1px solid ${T.border}` }}>
        {[
          ["workorders", `Work Orders (${applyAssignee(todoRows).length})`],
          ["archive", `Archive (${applyAssignee(archiveRows).length})`],
        ].map(([k, label]) => (
          <button key={k} onClick={() => setTopTab(k)} style={{ background: "transparent", border: "none", padding: "10px 14px", fontWeight: 600, cursor: "pointer", fontSize: 14, borderBottom: topTab === k ? `2px solid ${T.accent}` : "2px solid transparent", color: topTab === k ? T.accent : T.text }}>{label}</button>
        ))}
      </div>

      <div style={{ display: "flex", gap: 6, marginBottom: 14, justifyContent: "flex-end", alignItems: "center" }}>
        {assigneeFilter === "mine" && (
          <span style={{ fontSize: 13, color: T.muted, marginRight: 8 }}>
            Matching: <strong>{staffName}</strong>
          </span>
        )}
        <button style={s.btn(assigneeFilter === "mine" ? "primary" : "ghost")} onClick={() => setAssigneeFilter("mine")}>My Orders</button>
        <button style={s.btn(assigneeFilter === "all" ? "primary" : "ghost")} onClick={() => setAssigneeFilter("all")}>All</button>
      </div>

      <div style={s.card}>
        <SortableTable mobile={mobile} columns={currentCols} data={currentRows} onRowClick={setSelected} />
      </div>

      {selected && (
        <MaintenanceDetailModal
          row={selected}
          onClose={() => setSelected(null)}
          onUpdate={(id, changes) => { onUpdate(id, changes); showSuccess("Updated"); }}
          staffMembers={maintStaff}
          vendors={vendors}
          isStaff={true}
          currentUserName={staffName}
          mobile={mobile}
        />
      )}
    </div>
  );
};

// --- RENT & PAYMENTS ---
const RentPayments = ({ mobile, rc }) => {
  const { t } = useI18n();
  const _ext = LIVE_RESIDENTS_EXTENDED[rc?.id] || {};
  const resLedgerAll = getAdjustedLedger().filter(l => l.residentId === rc?.id);
  const ledgerEntry = resLedgerAll.find(l => l.month === monthPT()) || resLedgerAll[resLedgerAll.length - 1] || {};
  const balance = Math.max(0, (rc?.startingBalance || 0) + resLedgerAll.reduce((s, l) => s + l.rentDue - l.tenantPaid - l.hapReceived, 0));
  const [showPay, setShowPay] = useState(false);
  const [payForm, setPayForm] = useState({ amount: "", method: "ach", payType: "rent" });
  const [payHistory, setPayHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [success, showSuccess] = useSuccess();
  useEffect(() => {
    setLoadingHistory(true);
    fetchRentPayments().then(all => {
      const mine = all.filter(p => p.residentId === rc?.id).sort((a, b) => (b.paymentDate || "").localeCompare(a.paymentDate || ""));
      setPayHistory(mine);
      setLoadingHistory(false);
    }).catch(() => setLoadingHistory(false));
  }, [rc?.id]);

  const FEE_INFO = {
    ach: { labelKey: "rent_method_ach", fee: 0, feeLabelKey: "rent_method_free" },
    debit: { labelKey: "rent_method_debit", fee: 0.029, feeLabelKey: "rent_method_fee_pct", feeLabelParams: { pct: "2.9" }, pct: true },
    credit: { labelKey: "rent_method_credit", fee: 0.029, feeLabelKey: "rent_method_fee_pct", feeLabelParams: { pct: "2.9" }, pct: true },
  };
  const calcFee = () => {
    const amt = parseFloat(payForm.amount) || 0;
    const info = FEE_INFO[payForm.method] || FEE_INFO.ach;
    return info.pct ? Math.round(amt * info.fee * 100) / 100 : info.fee;
  };
  const calcTotal = () => (parseFloat(payForm.amount) || 0) + (payForm.method === "ach" ? 0 : calcFee());

  const PAY_TYPES = [
    { value: "rent", labelKey: "rent_paytype_rent" },
    { value: "late_fee", labelKey: "rent_paytype_late_fee" },
    { value: "deposit", labelKey: "rent_paytype_deposit" },
    { value: "utility", labelKey: "rent_paytype_utility" },
    { value: "other", labelKey: "rent_paytype_other" },
  ];

  const handleSubmit = async () => {
    if (!payForm.amount || submitting) return;
    setSubmitting(true);
    try {
      const amt = parseFloat(payForm.amount) || 0;
      const fee = calcFee();
      const ptype = PAY_TYPES.find(p => p.value === payForm.payType);
      const ptypeLabel = ptype ? t(ptype.labelKey) : "Rent";
      const resp = await fetch("/api/create-checkout", {
        method: "POST",
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          amount: amt,
          fee,
          method: payForm.method,
          payType: payForm.payType,
          residentId: rc?.id,
          residentName: rc?.name || "",
          unit: rc?.unit || "",
          propertyId: rc?.propertyId || "",
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || "Failed to create checkout session");
      window.location.href = data.url;
    } catch (err) {
      showSuccess("Error: " + (err.message || "Payment failed"));
      setSubmitting(false);
    }
  };

  // Check for payment return from Stripe
  useEffect(() => {
    const hash = window.location.hash;
    if (hash.includes("payment=success")) {
      showSuccess("Payment submitted successfully! It may take a moment to appear in your history.");
      window.history.replaceState(null, "", window.location.pathname + "#/rent");
      setTimeout(async () => {
        try {
          const fresh = await fetchRentLedger();
          if (fresh?.length) LIVE_RENT_LEDGER.splice(0, LIVE_RENT_LEDGER.length, ...fresh);
          const allPay = await fetchRentPayments();
          setPayHistory(allPay.filter(p => p.residentId === rc?.id).sort((a, b) => (b.paymentDate || "").localeCompare(a.paymentDate || "")));
        } catch {}
      }, 2000);
    } else if (hash.includes("payment=cancelled")) {
      showSuccess("Payment cancelled.");
      window.history.replaceState(null, "", window.location.pathname + "#/rent");
    }
  }, []);

  return (
    <div>
      <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>{t("rent_title")}</h1>
      <p style={s.sectionSub}>{t("rent_subtitle")}</p>
      <SuccessMessage message={success} />

      <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: 24 }}>
        <StatCard label={t("rent_current_balance")} value={balance > 0 ? `$${balance.toLocaleString()}` : "$0.00"} accent={balance > 0 ? T.danger : T.success} mobile={mobile} />
        <StatCard label={t("rent_monthly_rent")} value={`$${(_ext.rentAmount || 0).toLocaleString()}`} accent={T.accent} mobile={mobile} />
        <StatCard label={t("rent_your_portion")} value={`$${(_ext.tenantPortion || 0).toLocaleString()}`} accent={T.accent} mobile={mobile} />
        <StatCard label={t("rent_hap_payment")} value={`$${(_ext.hapPayment || 0).toLocaleString()}`} accent={T.info} mobile={mobile} />
      </div>

      {/* Make Payment */}
      <button style={{ ...s.btn(), marginBottom: 20 }} onClick={() => { setShowPay(!showPay); if (!showPay) setPayForm(f => ({ ...f, amount: String(_ext.tenantPortion || "") })); }}>
        {showPay ? t("btn_cancel") : t("rent_make_payment")}
      </button>
      {showPay && (
        <div style={{ ...s.card, marginBottom: 20 }}>
          <div style={{ fontWeight: 700, marginBottom: 16, fontSize: 15 }}>{t("rent_make_payment")}</div>
          <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
            <div>
              <label style={s.label}>{t("rent_payment_type")}</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={payForm.payType} onChange={e => setPayForm(p => ({ ...p, payType: e.target.value }))}>
                {PAY_TYPES.map(pt => <option key={pt.value} value={pt.value}>{t(pt.labelKey)}</option>)}
              </select>
            </div>
            <div>
              <label style={s.label}>{t("rent_amount")}</label>
              <input style={{ ...s.mInput(mobile), width: "100%" }} type="number" min="0" step="0.01" placeholder="0.00" value={payForm.amount} onChange={e => setPayForm(p => ({ ...p, amount: e.target.value }))} />
            </div>
            <div>
              <label style={s.label}>{t("rent_payment_method")}</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={payForm.method} onChange={e => setPayForm(p => ({ ...p, method: e.target.value }))}>
                {Object.entries(FEE_INFO).map(([k, v]) => <option key={k} value={k}>{t(v.labelKey)} ({t(v.feeLabelKey, v.feeLabelParams)})</option>)}
              </select>
            </div>
          </div>
          {payForm.amount && payForm.method !== "ach" && (
            <div style={{ padding: "10px 14px", background: T.warnDim, borderRadius: 8, fontSize: 13, marginBottom: 14 }}>
              <span style={{ fontWeight: 600 }}>{t("rent_processing_fee")}</span> ${calcFee().toFixed(2)} · <span style={{ fontWeight: 600 }}>{t("rent_total")}</span> ${calcTotal().toFixed(2)}
            </div>
          )}
          <div style={{ padding: "10px 14px", background: T.infoDim, borderRadius: 8, fontSize: 13, color: T.info, marginBottom: 14 }}>
            {t("rent_secure_payment")}
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <button disabled={!payForm.amount || submitting} style={s.btn()} onClick={handleSubmit}>{submitting ? t("rent_processing") : t("rent_pay_amount", { amount: `$${calcTotal().toFixed(2)}` })}</button>
            <button style={s.btn("ghost")} onClick={() => setShowPay(false)}>{t("btn_cancel")}</button>
          </div>
        </div>
      )}

      {/* Payment History */}
      <div style={s.card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{t("rent_history_title")}</div>
          <ExportButton onClick={() => generateCSV([
            { label: "Date", key: "paymentDate" },
            { label: "Method", key: "method" },
            { label: "Amount", key: "amount", exportValue: r => r.amount.toFixed(2) },
            { label: "Note", key: "note" },
          ], payHistory, "payment_history")} />
        </div>
        {loadingHistory ? (
          <div style={{ padding: 20, textAlign: "center", color: T.muted }}>{t("word_loading")}</div>
        ) : payHistory.length === 0 ? (
          <EmptyState icon="💳" text={t("rent_history_empty")} />
        ) : (
          <table style={s.table}>
            <thead><tr>{[t("rent_col_date"), t("rent_col_type"), t("rent_col_method"), t("rent_col_amount"), t("rent_col_note")].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
            <tbody>
              {payHistory.map((p, i) => (
                <tr key={p.id || i}>
                  <td style={s.td}>{p.paymentDate ? asDate(p.paymentDate).toLocaleDateString() : "—"}</td>
                  <td style={s.td}><span style={s.badge(T.accentDim, T.accent)}>{(p.note || "Rent").split(" — ")[0]}</span></td>
                  <td style={s.td}><span style={{ textTransform: "capitalize" }}>{(p.method || "").replace("_", " ")}</span></td>
                  <td style={{ ...s.td, fontWeight: 600, color: T.success }}>${p.amount.toFixed(2)}</td>
                  <td style={s.td}><span style={{ fontSize: 13, color: T.muted }}>{p.note || "—"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

// --- RECERTIFICATION ---
// ── AMI HELPERS ──
const AMI_FALLBACK = { 1: { 30: 31470, 50: 52450, 60: 62940, 80: 83920, 100: 104900 }, 2: { 30: 35970, 50: 59950, 60: 71940, 80: 95920, 100: 119900 }, 3: { 30: 40455, 50: 67425, 60: 80910, 80: 107880, 100: 134850 }, 4: { 30: 44940, 50: 74900, 60: 89880, 80: 119840, 100: 149800 }, 5: { 30: 48540, 50: 80900, 60: 97080, 80: 129440, 100: 161800 }, 6: { 30: 52140, 50: 86900, 60: 104280, 80: 139040, 100: 173800 }, 7: { 30: 55740, 50: 92900, 60: 111480, 80: 148640, 100: 185800 }, 8: { 30: 59340, 50: 98900, 60: 118680, 80: 158240, 100: 197800 } };
const determineTICEligibility = (totalIncome, hhSize, amiLookup) => {
  const lim = (amiLookup || AMI_FALLBACK)[Math.min(Math.max(hhSize || 1, 1), 8)] || AMI_FALLBACK[1];
  if (totalIncome <= lim[30]) return { pct: Math.round((totalIncome / lim[30]) * 100), category: "Extremely Low (≤30%)", tier: 30, eligible: true };
  if (totalIncome <= lim[50]) return { pct: Math.round((totalIncome / lim[50]) * 100), category: "Very Low (≤50%)", tier: 50, eligible: true };
  if (totalIncome <= lim[60]) return { pct: Math.round((totalIncome / lim[60]) * 100), category: "Low (≤60%)", tier: 60, eligible: true };
  if (totalIncome <= lim[80]) return { pct: Math.round((totalIncome / lim[80]) * 100), category: "Moderate (≤80%)", tier: 80, eligible: true };
  return { pct: Math.round((totalIncome / lim[100]) * 100), category: "Over Income (>80%)", tier: 0, eligible: false };
};
const calcImputed = (totalAssetValue) => totalAssetValue > 5000 ? totalAssetValue * 0.06 : 0;

// ── TYPED SIGNATURE ──
const SignaturePad = ({ value, onChange, label, mobile }) => {
  // Typed name signature — type your full legal name
  const typedName = (typeof value === "string" && !value.startsWith("data:")) ? value : "";
  return (
    <div>
      <label style={s.label}>{label}</label>
      <input
        style={{ ...s.mInput(mobile), width: "100%", fontFamily: "'Georgia', 'Times New Roman', serif", fontSize: mobile ? 18 : 22, fontStyle: "italic", padding: "14px 16px", borderColor: typedName ? T.accent : T.border }}
        value={typedName}
        onChange={e => onChange(e.target.value)}
        placeholder="Type your full legal name"
      />
      {typedName && (
        <div style={{ marginTop: 8, padding: "12px 16px", background: T.bg, borderRadius: T.radiusSm, fontFamily: "'Georgia', 'Times New Roman', serif", fontSize: mobile ? 22 : 26, fontStyle: "italic", color: T.accent, borderBottom: `2px solid ${T.accent}`, letterSpacing: "0.5px" }}>
          {typedName}
        </div>
      )}
      {typedName && <button onClick={() => onChange("")} style={{ ...s.btn("ghost"), fontSize: 13, padding: "2px 8px", marginTop: 4 }}>Clear</button>}
    </div>
  );
};

// ── CERT DUE DATE HELPER ──
const getCertDueDate = (moveInDate) => {
  if (!moveInDate) return null;
  const now = new Date();
  const mi = new Date(moveInDate);
  // Next anniversary of move-in date
  let due = new Date(now.getFullYear(), mi.getMonth(), mi.getDate());
  if (due < now) due = new Date(now.getFullYear() + 1, mi.getMonth(), mi.getDate());
  return due;
};
const getCertStatus = (moveInDate, lastCertDate) => {
  const due = getCertDueDate(moveInDate);
  if (!due) return { status: "unknown", daysUntil: null, label: "No Move-In Date", color: "muted" };
  const now = new Date();
  const days = Math.ceil((due - now) / 86400000);
  if (lastCertDate) {
    const lastCert = new Date(lastCertDate);
    const certYear = lastCert.getFullYear();
    const dueYear = due.getFullYear();
    // If cert was done this year, they're good
    if (certYear >= dueYear || (dueYear - certYear === 1 && due > now)) {
      return { status: "current", daysUntil: days, label: "Current", color: "success" };
    }
  }
  if (days < 0) return { status: "overdue", daysUntil: days, label: `Overdue (${Math.abs(days)}d)`, color: "danger" };
  if (days <= 30) return { status: "urgent", daysUntil: days, label: `Due in ${days}d`, color: "danger" };
  if (days <= 60) return { status: "due-soon", daysUntil: days, label: `Due in ${days}d`, color: "warn" };
  if (days <= 90) return { status: "upcoming", daysUntil: days, label: `Due in ${days}d`, color: "info" };
  return { status: "ok", daysUntil: days, label: `Due in ${days}d`, color: "success" };
};

// ── INCOME CERTIFICATION ──
const IncomeCertification = ({ role, mobile, selectedProperty, rc, pushNotif }) => {
  const { t } = useI18n();
  const isAdmin = role === "admin";
  const isResident = role === "resident";
  const [certs, setCerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeCert, setActiveCert] = useState(null); // full cert being edited
  const [step, setStep] = useState(0);
  const [success, showSuccess] = useSuccess();
  const [amiLookup, setAmiLookup] = useState(AMI_FALLBACK);
  const [rentLimits, setRentLimits] = useState({});
  // Wizard sub-state
  const [hhMembers, setHhMembers] = useState([]);
  const [incomeEntries, setIncomeEntries] = useState([]);
  const [assetEntries, setAssetEntries] = useState([]);
  const [newMemberForm, setNewMemberForm] = useState({ name: "", relationship: "Head of Household", dob: "", ssn4: "", ftStudent: false });
  const [editingMemberId, setEditingMemberId] = useState(null);
  const [editMemberForm, setEditMemberForm] = useState({ name: "", relationship: "", dob: "", ssn4: "", ftStudent: false });
  const [showNewMember, setShowNewMember] = useState(false);
  const [newResidentId, setNewResidentId] = useState("");
  // Defaults: deadline 30 days out
  const [newDeadline, setNewDeadline] = useState(() => addDays(todayPT(), 30));
  const [newNotify, setNewNotify] = useState(true);

  // All possible steps (0–5). Residents skip Eligibility (3) and Rent & Program (4) —
  // admins handle those when they review/approve. The submit on step 5 still
  // computes eligibility automatically from the math.
  const ALL_STEP_LABELS = isResident
    ? [t("cert_step_household"), t("cert_step_income"), t("cert_step_assets"), "Eligibility", "Rent & Program", t("cert_step_review")]
    : ["Household", "Income", "Assets", "Eligibility", "Rent & Program", "Review & Sign"];
  const visibleStepIndices = isAdmin ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 5];
  const stepLabels = visibleStepIndices.map(i => ALL_STEP_LABELS[i]);
  // helpers to move forward/back through only the visible steps
  const goNext = () => {
    const pos = visibleStepIndices.indexOf(step);
    const next = visibleStepIndices[pos + 1];
    if (next !== undefined) setStep(next);
  };
  const goPrev = () => {
    const pos = visibleStepIndices.indexOf(step);
    const prev = visibleStepIndices[pos - 1];
    if (prev !== undefined) setStep(prev);
  };
  const isLastVisibleStep = step === visibleStepIndices[visibleStepIndices.length - 1];
  const lastBeforeReview = visibleStepIndices[visibleStepIndices.length - 2]; // used to label "Next"

  useEffect(() => {
    setLoading(true);
    Promise.all([fetchIncomeCertifications(), fetchAMIReference(undefined, "Marin"), fetchRentLimits(undefined, "Marin")])
      .then(([c, ami, rents]) => { setCerts(c || []); if (ami && Object.keys(ami).length) setAmiLookup(ami); setRentLimits(rents || {}); })
      .catch((err) => { console.error('Failed to load certification data:', err); })
      .finally(() => setLoading(false));
  }, []);

  const loadCertData = async (cert) => {
    try {
      const [members, income, assets] = await Promise.all([fetchTICMembers(cert.id), fetchTICIncome(cert.id), fetchTICAssets(cert.id)]);
      setHhMembers(members || []); setIncomeEntries(income || []); setAssetEntries(assets || []);
    } catch { setHhMembers([]); setIncomeEntries([]); setAssetEntries([]); }
  };

  const startNewCert = async () => {
    if (!newResidentId) return;
    const res = LIVE_RESIDENTS.find(r => r._uuid === newResidentId);
    if (!res) return;
    try {
      const cert = await insertIncomeCertification({ residentId: res._uuid, certType: "annual", effectiveDate: todayPT(), deadline: newDeadline || null });
      // Pre-fill household from existing household_members
      const existing = await fetchHouseholdMembers(res._uuid);
      const headMember = await insertTICMember({ certId: cert.id, name: res.name, relationship: "Head of Household", order: 0 });
      const otherMembers = [];
      for (let i = 0; i < (existing || []).length; i++) {
        const m = existing[i];
        const tm = await insertTICMember({ certId: cert.id, name: m.name, relationship: m.relationship, dob: m.date_of_birth, order: i + 1 });
        otherMembers.push(tm);
      }
      setHhMembers([{ ...headMember, id: headMember.id, name: res.name, relationship: "Head of Household", order: 0 }, ...otherMembers.map((tm, i) => ({ ...tm, id: tm.id, name: existing[i].name, relationship: existing[i].relationship, order: i + 1 }))]);
      setIncomeEntries([]); setAssetEntries([]);
      setActiveCert({ ...cert, id: cert.id, residentName: res.name, unit: res.unit, status: "draft", deadline: newDeadline || null });
      setStep(0);
      // Notify resident with the deadline
      let notified = "";
      if (newNotify) {
        const firstName = res.name?.split(" ")[0] || "there";
        const dl = newDeadline ? new Date(newDeadline + "T00:00:00").toLocaleDateString() : "soon";
        try {
          if (res.email) {
            await sendNotification("custom", {
              to: res.email,
              subject: "Action Required: Annual Income Certification",
              body: `<p>Hi ${firstName},</p><p>It's time to complete your annual income certification with BCLT. The deadline to submit is <strong>${dl}</strong>.</p><p>Please log in to your BCLT HomeBase portal to fill out the form and upload your documents:</p><p><a href="https://bclt-resident-portal.vercel.app">https://bclt-resident-portal.vercel.app</a></p><p>If you have any questions, reply to this email or contact BCLT management.</p>`,
            });
            notified += "📧 ";
          }
          if (res.phone) {
            await sendSMS(res.phone, `BCLT: Your annual income certification is due ${dl}. Log in to BCLT HomeBase to complete it: https://bclt-resident-portal.vercel.app`);
            notified += "💬 ";
          }
          await updateIncomeCertification(cert.id, { lastNotifiedAt: new Date().toISOString() });
        } catch (err) { console.warn("Cert notification failed:", err); }
      }
      showSuccess(`Certification started for ${res.name}${notified ? ` — resident notified ${notified.trim()}` : ""}`);
      setNewResidentId("");
    } catch (err) { showSuccess("Error: " + err.message); }
  };

  // Totals calculation
  const totalAnnualIncome = incomeEntries.reduce((s, e) => s + (e.amount || 0), 0);
  const totalAssetValue = assetEntries.reduce((s, e) => s + (e.cashValue || 0), 0);
  const totalAssetIncome = assetEntries.reduce((s, e) => s + (e.annualIncome || 0), 0);
  const imputedIncome = calcImputed(totalAssetValue);
  const applicableAssetIncome = Math.max(totalAssetIncome, imputedIncome);
  const incomeForDetermination = totalAnnualIncome + applicableAssetIncome;
  const eligibility = determineTICEligibility(incomeForDetermination, hhMembers.length, amiLookup);

  const saveCertTotals = async () => {
    if (!activeCert) return;
    try {
      await updateIncomeCertification(activeCert.id, {
        householdSize: hhMembers.length, totalAnnualIncome, totalAssetValue, totalAssetIncome,
        imputedAssetIncome: imputedIncome, incomeForDetermination,
        amiPercentage: eligibility.pct, amiCategory: eligibility.category, incomeEligible: eligibility.eligible,
      });
    } catch (err) { console.warn("Save totals failed:", err); }
  };

  const printCertification = () => {
    const ext = LIVE_RESIDENTS_EXTENDED[LIVE_RESIDENTS.find(r => r._uuid === activeCert.residentId || r.name === activeCert.residentName)?.id] || {};
    const tenantRent = activeCert.tenantRent || ext.tenantPortion || 0;
    const ua = activeCert.utilityAllowance || 0;
    const grossRent = tenantRent + ua;
    const hapPayment = activeCert.hapPayment || ext.hapPayment || 0;
    const memberRows = hhMembers.map((m, i) => {
      const mIncome = incomeEntries.filter(e => e.memberId === m.id);
      const mAssets = assetEntries.filter(e => e.memberId === m.id);
      const mIncomeTotal = mIncome.reduce((s, e) => s + (e.amount || 0), 0);
      const mAssetValue = mAssets.reduce((s, e) => s + (e.cashValue || 0), 0);
      const mAssetIncome = mAssets.reduce((s, e) => s + (e.annualIncome || 0), 0);
      return `<tr>
        <td style="padding:3px 6px;border:1px solid #ccc;font-size:10px">${i + 1}. ${m.name}</td>
        <td style="padding:3px 6px;border:1px solid #ccc;font-size:10px">${m.relationship || ""}</td>
        <td style="padding:3px 6px;border:1px solid #ccc;font-size:10px">${m.dob || ""}</td>
        <td style="padding:3px 6px;border:1px solid #ccc;font-size:10px;text-align:right">$${mIncomeTotal.toLocaleString()}</td>
        <td style="padding:3px 6px;border:1px solid #ccc;font-size:10px;text-align:right">$${mAssetValue.toLocaleString()}</td>
        <td style="padding:3px 6px;border:1px solid #ccc;font-size:10px;text-align:right">$${mAssetIncome.toLocaleString()}</td>
      </tr>`;
    }).join("");
    const incomeRows = incomeEntries.map(e => {
      const member = hhMembers.find(m => m.id === e.memberId);
      return `<tr>
        <td style="padding:2px 6px;border:1px solid #ccc;font-size:9px">${member?.name || ""}</td>
        <td style="padding:2px 6px;border:1px solid #ccc;font-size:9px">${(e.category || "").replace("_", " ")}</td>
        <td style="padding:2px 6px;border:1px solid #ccc;font-size:9px">${e.source || ""}</td>
        <td style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:right">$${(e.amount || 0).toLocaleString()}</td>
      </tr>`;
    }).join("");
    const assetRows = assetEntries.map(e => {
      const member = hhMembers.find(m => m.id === e.memberId);
      return `<tr>
        <td style="padding:2px 6px;border:1px solid #ccc;font-size:9px">${member?.name || ""}</td>
        <td style="padding:2px 6px;border:1px solid #ccc;font-size:9px">${(e.assetType || "").replace("_", " ")}</td>
        <td style="padding:2px 6px;border:1px solid #ccc;font-size:9px">${e.description || ""}</td>
        <td style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:right">$${(e.cashValue || 0).toLocaleString()}</td>
        <td style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:right">$${(e.annualIncome || 0).toLocaleString()}</td>
      </tr>`;
    }).join("");
    const w = window.open("", "_blank");
    w.document.write(`<!DOCTYPE html><html><head><title>Income Certification — ${activeCert.residentName}</title>
    <style>
      @page { size: letter; margin: 0.4in; }
      * { box-sizing: border-box; margin: 0; padding: 0; }
      body { font-family: Arial, Helvetica, sans-serif; font-size: 11px; color: #1a1a1a; line-height: 1.3; }
      .header { text-align: center; border-bottom: 2px solid #1a3a5c; padding-bottom: 6px; margin-bottom: 8px; }
      .header h1 { font-size: 15px; color: #1a3a5c; margin-bottom: 2px; }
      .header p { font-size: 10px; color: #555; }
      .section { margin-bottom: 8px; }
      .section-title { font-size: 11px; font-weight: 700; color: #1a3a5c; border-bottom: 1px solid #1a3a5c; padding-bottom: 2px; margin-bottom: 4px; text-transform: uppercase; letter-spacing: 0.5px; }
      table { width: 100%; border-collapse: collapse; }
      .info-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 2px 16px; font-size: 11px; margin-bottom: 6px; }
      .info-grid .label { color: #666; font-size: 9px; text-transform: uppercase; }
      .info-grid .value { font-weight: 600; }
      .totals-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3px 24px; font-size: 11px; }
      .totals-grid .row { display: flex; justify-content: space-between; padding: 2px 0; border-bottom: 1px dotted #ddd; }
      .totals-grid .row.highlight { font-weight: 700; color: #1a3a5c; border-bottom: 1px solid #1a3a5c; }
      .sig-line { border-bottom: 1px solid #333; min-width: 200px; padding: 2px 4px; font-family: Georgia, serif; font-style: italic; font-size: 13px; color: #1a3a5c; display: inline-block; min-height: 18px; }
      .sig-row { display: flex; justify-content: space-between; gap: 24px; margin-top: 8px; }
      .sig-block { flex: 1; }
      .sig-label { font-size: 9px; color: #666; text-transform: uppercase; margin-top: 2px; }
      .badge { display: inline-block; padding: 1px 8px; border-radius: 4px; font-size: 10px; font-weight: 600; }
      .eligible { background: #e6f4ea; color: #1e7e34; }
      .ineligible { background: #fde8e8; color: #c62828; }
    </style></head><body>
    <div class="header">
      <h1>Tenant Income Certification</h1>
      <p>Bolinas Community Land Trust &middot; HUD Form 50059 / LIHTC Compliance</p>
    </div>

    <div class="section">
      <div class="info-grid">
        <div><span class="label">Resident</span><br/><span class="value">${activeCert.residentName}</span></div>
        <div><span class="label">Unit</span><br/><span class="value">${activeCert.unit}</span></div>
        <div><span class="label">Effective Date</span><br/><span class="value">${activeCert.effectiveDate || ""}</span></div>
        <div><span class="label">Certification Type</span><br/><span class="value">${activeCert.certType === "annual" ? "Annual Recertification" : activeCert.certType || ""}</span></div>
        <div><span class="label">Program</span><br/><span class="value">${activeCert.programType || "9% LIHTC"}</span></div>
        <div><span class="label">Status</span><br/><span class="value">${(activeCert.status || "").replace("_", " ")}</span></div>
      </div>
    </div>

    <div class="section">
      <div class="section-title">Part I — Household Composition</div>
      <table>
        <thead><tr style="background:#f0f4f8">
          <th style="padding:3px 6px;border:1px solid #ccc;font-size:9px;text-align:left">Member</th>
          <th style="padding:3px 6px;border:1px solid #ccc;font-size:9px;text-align:left">Relationship</th>
          <th style="padding:3px 6px;border:1px solid #ccc;font-size:9px;text-align:left">DOB</th>
          <th style="padding:3px 6px;border:1px solid #ccc;font-size:9px;text-align:right">Annual Income</th>
          <th style="padding:3px 6px;border:1px solid #ccc;font-size:9px;text-align:right">Asset Value</th>
          <th style="padding:3px 6px;border:1px solid #ccc;font-size:9px;text-align:right">Asset Income</th>
        </tr></thead>
        <tbody>${memberRows}</tbody>
      </table>
    </div>

    ${incomeEntries.length > 0 ? `<div class="section">
      <div class="section-title">Part II — Income Detail</div>
      <table>
        <thead><tr style="background:#f0f4f8">
          <th style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:left">Member</th>
          <th style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:left">Category</th>
          <th style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:left">Source</th>
          <th style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:right">Annual Amount</th>
        </tr></thead>
        <tbody>${incomeRows}</tbody>
      </table>
    </div>` : ""}

    ${assetEntries.length > 0 ? `<div class="section">
      <div class="section-title">Part III — Asset Detail</div>
      <table>
        <thead><tr style="background:#f0f4f8">
          <th style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:left">Member</th>
          <th style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:left">Type</th>
          <th style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:left">Description</th>
          <th style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:right">Cash Value</th>
          <th style="padding:2px 6px;border:1px solid #ccc;font-size:9px;text-align:right">Annual Income</th>
        </tr></thead>
        <tbody>${assetRows}</tbody>
      </table>
    </div>` : ""}

    <div class="section">
      <div class="section-title">Part IV — Income Determination & Eligibility</div>
      <div class="totals-grid">
        <div>
          <div class="row"><span>Total Annual Income (E)</span><span>$${totalAnnualIncome.toLocaleString()}</span></div>
          <div class="row"><span>Total Asset Value</span><span>$${totalAssetValue.toLocaleString()}</span></div>
          <div class="row"><span>Actual Asset Income (K)</span><span>$${totalAssetIncome.toLocaleString()}</span></div>
          <div class="row"><span>Imputed Asset Income (6%)</span><span>$${imputedIncome.toLocaleString()}</span></div>
          <div class="row"><span>Applicable Asset Income</span><span>$${applicableAssetIncome.toLocaleString()}</span></div>
          <div class="row highlight"><span>Total Household Income (L)</span><span>$${incomeForDetermination.toLocaleString()}</span></div>
        </div>
        <div>
          <div class="row"><span>Household Size</span><span>${hhMembers.length}</span></div>
          <div class="row"><span>AMI Category</span><span>${eligibility.category}</span></div>
          <div class="row"><span>AMI Percentage</span><span>${eligibility.pct}%</span></div>
          <div class="row highlight"><span>Income Eligible</span><span class="badge ${eligibility.eligible ? "eligible" : "ineligible"}">${eligibility.eligible ? "YES" : "NO"}</span></div>
          <div class="row"><span>Tenant Paid Rent</span><span>$${tenantRent.toLocaleString()}</span></div>
          <div class="row"><span>Utility Allowance</span><span>$${ua.toLocaleString()}</span></div>
          <div class="row"><span>Gross Rent</span><span>$${grossRent.toLocaleString()}</span></div>
          ${hapPayment ? `<div class="row"><span>HAP / Rent Assistance</span><span>$${hapPayment.toLocaleString()}</span></div>` : ""}
        </div>
      </div>
    </div>

    <div class="section">
      <div class="section-title">Part V — Certification & Signatures</div>
      <p style="font-size:9px;color:#555;margin-bottom:8px;line-height:1.4">Under penalties of perjury, I/we certify that the information presented in this certification is true and accurate to the best of my/our knowledge and belief. The owner/management agent has reviewed the documentation and determined the household qualifies.</p>
      <div class="sig-row">
        <div class="sig-block">
          <div class="sig-line">${activeCert.residentSignature || ""}</div>
          <div class="sig-label">Resident Signature</div>
          <div style="font-size:9px;color:#888;margin-top:1px">${activeCert.residentSignedAt ? new Date(activeCert.residentSignedAt).toLocaleDateString() : ""}</div>
        </div>
        <div class="sig-block">
          <div class="sig-line">${activeCert.adminSignature || ""}</div>
          <div class="sig-label">Owner/Representative Signature${activeCert.adminSignerName ? " — " + activeCert.adminSignerName : ""}</div>
          <div style="font-size:9px;color:#888;margin-top:1px">${activeCert.adminSignedAt ? new Date(activeCert.adminSignedAt).toLocaleDateString() : ""}</div>
        </div>
      </div>
    </div>

    <div style="text-align:center;font-size:8px;color:#999;margin-top:8px;border-top:1px solid #ddd;padding-top:4px">
      Generated ${new Date().toLocaleDateString()} &middot; Bolinas Community Land Trust Resident Portal
    </div>
    </body></html>`);
    w.document.close();
    setTimeout(() => w.print(), 300);
  };

  // If editing a cert, show wizard
  if (activeCert) {
    const ext = LIVE_RESIDENTS_EXTENDED[LIVE_RESIDENTS.find(r => r._uuid === activeCert.residentId || r.name === activeCert.residentName)?.id] || {};
    return (
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
          <button onClick={() => { saveCertTotals(); setActiveCert(null); }} style={s.btn("ghost")}>{isResident ? t("cert_back") : "← Back to Certifications"}</button>
          <button onClick={printCertification} style={{ ...s.btn("ghost"), fontSize: 13 }}>{isResident ? t("cert_print") : "Print"}</button>
        </div>
        <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>{isResident ? t("cert_page_title_with_name", { name: activeCert.residentName }) : `Income Certification — ${activeCert.residentName}`}</h1>
        <p style={s.sectionSub}>{isResident ? `${t("word_unit")} ${activeCert.unit} · ${activeCert.certType === "annual" ? t("cert_recert_annual") : activeCert.certType} · ${activeCert.status}` : `Unit ${activeCert.unit} · ${activeCert.certType === "annual" ? "Annual Recertification" : activeCert.certType} · ${activeCert.status}`}</p>

        {/* Step indicator — only shows the steps relevant to the current role */}
        <div style={{ display: "flex", gap: 4, marginBottom: 20, flexWrap: "wrap" }}>
          {stepLabels.map((lbl, i) => {
            const stepIdx = visibleStepIndices[i];
            const currentPos = visibleStepIndices.indexOf(step);
            const isCurrent = stepIdx === step;
            const isDone = i < currentPos;
            return (
              <button key={stepIdx} onClick={() => setStep(stepIdx)} style={{
                flex: 1, minWidth: mobile ? 80 : 100, padding: "8px 4px", border: `1px solid ${isCurrent ? T.accent : T.border}`,
                borderRadius: T.radiusSm, background: isCurrent ? T.accentDim : isDone ? T.successDim : T.bg,
                color: isCurrent ? T.accent : isDone ? T.success : T.muted, fontWeight: isCurrent ? 700 : 500,
                fontSize: 13, cursor: "pointer", textAlign: "center",
              }}>{isDone ? "✓ " : ""}{lbl}</button>
            );
          })}
        </div>
        <SuccessMessage message={success} />

        {/* STEP 0: HOUSEHOLD */}
        {step === 0 && (
          <div>
            <div style={s.card}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{t("cert_hh_members", { n: hhMembers.length })}</div>
                <button onClick={() => setShowNewMember(v => !v)} style={{ ...s.btn(showNewMember ? "ghost" : "primary"), padding: "10px 18px", fontSize: 14 }}>{showNewMember ? t("cert_hh_cancel") : t("cert_hh_add_member")}</button>
              </div>
              {showNewMember && (
                <div style={{ ...s.grid("1fr 1fr 1fr", mobile), gap: 10, marginBottom: 14, padding: 12, background: T.bg, borderRadius: T.radiusSm }}>
                  <div><label style={s.label}>{t("cert_hh_name")}</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={newMemberForm.name} onChange={e => setNewMemberForm(f => ({ ...f, name: e.target.value }))} /></div>
                  <div><label style={s.label}>{t("cert_hh_relationship")}</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={newMemberForm.relationship} onChange={e => setNewMemberForm(f => ({ ...f, relationship: e.target.value }))}><option value="Head of Household">{t("cert_rel_head")}</option><option value="Spouse">{t("cert_rel_spouse")}</option><option value="Co-Head">{t("cert_rel_cohead")}</option><option value="Child">{t("cert_rel_child")}</option><option value="Other Adult">{t("cert_rel_other_adult")}</option><option value="Foster Child">{t("cert_rel_foster")}</option><option value="Live-in Aide">{t("cert_rel_aide")}</option></select></div>
                  <div><label style={s.label}>{t("cert_hh_dob")}</label><input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={newMemberForm.dob} onChange={e => setNewMemberForm(f => ({ ...f, dob: e.target.value }))} /></div>
                  <div><label style={s.label}>{t("cert_hh_ssn4")}</label><input maxLength={4} style={{ ...s.mInput(mobile), width: "100%" }} placeholder="0000" value={newMemberForm.ssn4} onChange={e => setNewMemberForm(f => ({ ...f, ssn4: e.target.value.replace(/\D/g, "").slice(0, 4) }))} /></div>
                  <div><label style={s.label}>{t("cert_hh_ftstudent")}</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={newMemberForm.ftStudent ? "yes" : "no"} onChange={e => setNewMemberForm(f => ({ ...f, ftStudent: e.target.value === "yes" }))}><option value="no">{t("cert_hh_no")}</option><option value="yes">{t("cert_hh_yes")}</option></select></div>
                  <div style={{ display: "flex", alignItems: "flex-end" }}><button disabled={!newMemberForm.name.trim()} onClick={async () => {
                    try {
                      const m = await insertTICMember({ certId: activeCert.id, name: newMemberForm.name.trim(), relationship: newMemberForm.relationship, dob: newMemberForm.dob || null, ssn4: newMemberForm.ssn4 || null, ftStudent: newMemberForm.ftStudent, order: hhMembers.length });
                      setHhMembers(prev => [...prev, { id: m.id, name: newMemberForm.name.trim(), relationship: newMemberForm.relationship, dob: newMemberForm.dob, ssn4: newMemberForm.ssn4, ftStudent: newMemberForm.ftStudent, order: hhMembers.length }]);
                      setNewMemberForm({ name: "", relationship: "Spouse", dob: "", ssn4: "", ftStudent: false });
                      setShowNewMember(false);
                      showSuccess(t("cert_hh_added"));
                    } catch (err) { showSuccess("Error: " + err.message); }
                  }} style={s.mBtn("primary", mobile)}>{t("cert_hh_add_btn")}</button></div>
                </div>
              )}
              <table style={s.table}>
                <thead><tr>{[t("cert_hh_col_num"), t("cert_hh_col_name"), t("cert_hh_col_relationship"), t("cert_hh_col_dob"), t("cert_hh_col_ssn4"), t("cert_hh_col_student"), ""].map((h, idx) => <th key={idx} style={s.th}>{h}</th>)}</tr></thead>
                <tbody>{hhMembers.map((m, i) => {
                  const isEditing = editingMemberId === m.id;
                  const relKey = { "Head of Household": "cert_rel_head", "Spouse": "cert_rel_spouse", "Co-Head": "cert_rel_cohead", "Child": "cert_rel_child", "Other Adult": "cert_rel_other_adult", "Foster Child": "cert_rel_foster", "Live-in Aide": "cert_rel_aide" }[m.relationship];
                  const relDisplay = relKey ? t(relKey) : m.relationship;
                  if (isEditing) {
                    return (
                      <tr key={m.id}>
                        <td style={s.td}>{i + 1}</td>
                        <td style={s.td}><input style={{ ...s.input, padding: "4px 8px", fontSize: 13 }} value={editMemberForm.name} onChange={e => setEditMemberForm(f => ({ ...f, name: e.target.value }))} /></td>
                        <td style={s.td}>
                          <select style={{ ...s.select, padding: "4px 6px", fontSize: 13 }} value={editMemberForm.relationship} onChange={e => setEditMemberForm(f => ({ ...f, relationship: e.target.value }))}>
                            <option value="Head of Household">{t("cert_rel_head")}</option><option value="Spouse">{t("cert_rel_spouse")}</option><option value="Co-Head">{t("cert_rel_cohead")}</option><option value="Child">{t("cert_rel_child")}</option><option value="Other Adult">{t("cert_rel_other_adult")}</option><option value="Foster Child">{t("cert_rel_foster")}</option><option value="Live-in Aide">{t("cert_rel_aide")}</option>
                          </select>
                        </td>
                        <td style={s.td}><input type="date" style={{ ...s.input, padding: "4px 6px", fontSize: 13 }} value={editMemberForm.dob || ""} onChange={e => setEditMemberForm(f => ({ ...f, dob: e.target.value }))} /></td>
                        <td style={s.td}><input maxLength={4} placeholder="0000" style={{ ...s.input, padding: "4px 6px", fontSize: 13, width: 60 }} value={editMemberForm.ssn4 || ""} onChange={e => setEditMemberForm(f => ({ ...f, ssn4: e.target.value.replace(/\D/g, "").slice(0, 4) }))} /></td>
                        <td style={s.td}>
                          <select style={{ ...s.select, padding: "4px 6px", fontSize: 13 }} value={editMemberForm.ftStudent ? "yes" : "no"} onChange={e => setEditMemberForm(f => ({ ...f, ftStudent: e.target.value === "yes" }))}>
                            <option value="no">{t("cert_hh_no")}</option><option value="yes">{t("cert_hh_yes")}</option>
                          </select>
                        </td>
                        <td style={s.td}>
                          <div style={{ display: "flex", gap: 4 }}>
                            <button style={{ ...s.btn("primary"), fontSize: 13, padding: "4px 10px" }} onClick={async () => {
                              try {
                                await updateTICMember(m.id, editMemberForm);
                                setHhMembers(prev => prev.map(x => x.id === m.id ? { ...x, ...editMemberForm } : x));
                                setEditingMemberId(null);
                                showSuccess(t("cert_hh_saved"));
                              } catch (err) { showSuccess("Error: " + err.message); }
                            }}>{t("cert_hh_save")}</button>
                            <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 8px" }} onClick={() => setEditingMemberId(null)}>{t("cert_hh_cancel")}</button>
                          </div>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={m.id || i}>
                      <td style={s.td}>{i + 1}</td>
                      <td style={s.td}><span style={{ fontWeight: 600 }}>{m.name}</span></td>
                      <td style={s.td}>{relDisplay}</td>
                      <td style={s.td}>{m.dob || "—"}</td>
                      <td style={s.td}>{m.ssn4 ? `***-**-${m.ssn4}` : "—"}</td>
                      <td style={s.td}>{m.ftStudent ? t("cert_hh_ft") : t("cert_hh_na")}</td>
                      <td style={s.td}>
                        <div style={{ display: "flex", gap: 4 }}>
                          <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => { setEditingMemberId(m.id); setEditMemberForm({ name: m.name || "", relationship: m.relationship || "Head of Household", dob: m.dob || "", ssn4: m.ssn4 || "", ftStudent: !!m.ftStudent }); }}>{t("cert_hh_edit")}</button>
                          {i > 0 && <button style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13, padding: "4px 10px" }} onClick={async () => { if (!confirm(t("cert_hh_remove_confirm", { name: m.name }))) return; try { await deleteTICMember(m.id); setHhMembers(prev => prev.filter(x => x.id !== m.id)); } catch {} }}>{t("cert_hh_remove")}</button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
              <button onClick={() => { saveCertTotals(); setStep(1); }} style={s.mBtn("primary", mobile)}>{t("cert_btn_next_income")}</button>
            </div>
          </div>
        )}

        {/* STEP 1: INCOME */}
        {step === 1 && (
          <div>
            <div style={{ padding: 14, background: T.infoDim, borderRadius: T.radiusSm, marginBottom: 14, fontSize: 13, color: T.text }}>
              <div style={{ fontWeight: 700, marginBottom: 4 }}>{t("cert_inc_doc_title")}</div>
              <div style={{ color: T.muted }}>{t("cert_inc_doc_intro_1")}<strong>{t("cert_inc_doc_intro_attach")}</strong>{t("cert_inc_doc_intro_2")}</div>
            </div>
            {hhMembers.map((m, mi) => {
              const memberIncome = incomeEntries.filter(e => e.memberId === m.id);
              const memberTotal = memberIncome.reduce((s, e) => s + (e.amount || 0), 0);
              const relKey = { "Head of Household": "cert_rel_head", "Spouse": "cert_rel_spouse", "Co-Head": "cert_rel_cohead", "Child": "cert_rel_child", "Other Adult": "cert_rel_other_adult", "Foster Child": "cert_rel_foster", "Live-in Aide": "cert_rel_aide" }[m.relationship];
              const relDisplay = relKey ? t(relKey) : m.relationship;
              return (
                <div key={m.id} style={{ ...s.card, marginBottom: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                    <span style={{ fontWeight: 700 }}>{m.name} <span style={{ color: T.muted, fontWeight: 400 }}>({relDisplay})</span></span>
                    <span style={{ fontWeight: 600, color: T.accent }}>{t("cert_inc_per_year", { amount: memberTotal.toLocaleString() })}</span>
                  </div>
                  {["employment", "social_security", "public_assistance", "other"].map(cat => {
                    const catEntries = memberIncome.filter(e => e.category === cat);
                    const catKey = cat === "employment" ? "cert_inc_cat_employment" : cat === "social_security" ? "cert_inc_cat_ssi" : cat === "public_assistance" ? "cert_inc_cat_pa" : "cert_inc_cat_other";
                    const catLabel = t(catKey);
                    return (
                      <div key={cat} style={{ marginBottom: 10, padding: "8px 10px", background: T.bg, borderRadius: T.radiusSm }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: catEntries.length ? 8 : 0 }}>
                          <span style={{ fontSize: 13, fontWeight: 600, color: T.muted }}>{catLabel}</span>
                          <button onClick={async () => {
                            try {
                              const e = await insertTICIncome({ certId: activeCert.id, memberId: m.id, category: cat, source: "", amount: 0 });
                              setIncomeEntries(prev => [...prev, { id: e.id, certId: activeCert.id, memberId: m.id, category: cat, source: "", amount: 0 }]);
                            } catch {}
                          }} style={{ ...s.btn("primary"), fontSize: 13, padding: "6px 14px" }}>{t("cert_inc_add")}</button>
                        </div>
                        {catEntries.map(entry => (
                          <div key={entry.id} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                            <input placeholder={t("cert_inc_source_placeholder")} value={entry.source || ""} onChange={e => { setIncomeEntries(prev => prev.map(x => x.id === entry.id ? { ...x, source: e.target.value } : x)); }} onBlur={() => updateTICIncome(entry.id, { source: entry.source }).catch((err) => { showSuccess('Error saving: ' + err.message); })} style={{ ...s.input, flex: 2, fontSize: 13, padding: "4px 8px" }} />
                            <input type="number" placeholder={t("cert_inc_amount_placeholder")} value={entry.amount || ""} onChange={e => { setIncomeEntries(prev => prev.map(x => x.id === entry.id ? { ...x, amount: parseFloat(e.target.value) || 0 } : x)); }} onBlur={() => updateTICIncome(entry.id, { amount: entry.amount }).catch((err) => { showSuccess('Error saving: ' + err.message); })} style={{ ...s.input, flex: 1, fontSize: 13, padding: "4px 8px" }} />
                            <label title={entry.docPath ? t("cert_inc_attach_title_replace") : t("cert_inc_attach_title_new")} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "6px 12px", borderRadius: T.radiusSm, cursor: "pointer", fontSize: 13, fontWeight: 600, background: entry.docPath ? T.successDim : T.accentDim, color: entry.docPath ? T.success : T.accent, border: `1px solid ${entry.docPath ? T.success : T.accent}`, whiteSpace: "nowrap" }}>
                              <input type="file" accept=".pdf,.jpg,.jpeg,.png,.heic,.heif" style={{ display: "none" }} onChange={async (ev) => {
                                const original = ev.target.files?.[0]; if (!original) return;
                                try {
                                  const file = await convertHeicIfNeeded(original);
                                  const path = await uploadTICDocument(file, activeCert.id);
                                  await updateTICIncome(entry.id, { docPath: path });
                                  setIncomeEntries(prev => prev.map(x => x.id === entry.id ? { ...x, docPath: path, verified: true } : x));
                                  showSuccess(t("cert_inc_doc_uploaded"));
                                } catch (err) { showSuccess(t("cert_inc_upload_failed", { msg: err.message || "" })); }
                              }} />
                              {entry.docPath ? t("cert_inc_attached") : t("cert_inc_attach_doc")}
                            </label>
                            <button onClick={async () => { try { await deleteTICIncome(entry.id); setIncomeEntries(prev => prev.filter(x => x.id !== entry.id)); } catch {} }} style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13, padding: "2px 6px" }}>✕</button>
                          </div>
                        ))}
                        {catEntries.length === 0 && <div style={{ fontSize: 13, color: T.dim, padding: "4px 0" }}>{t("cert_inc_none", { label: catLabel.toLowerCase() })}</div>}
                      </div>
                    );
                  })}
                </div>
              );
            })}
            <div style={{ ...s.card, background: T.accentDim }}>
              <DetailRow label={t("cert_inc_total_label")} value={`$${totalAnnualIncome.toLocaleString()}`} accent={T.accent} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16 }}>
              <button onClick={() => setStep(0)} style={s.btn("ghost")}>{t("cert_btn_back_household")}</button>
              <button onClick={() => { saveCertTotals(); setStep(2); }} style={s.mBtn("primary", mobile)}>{t("cert_btn_next_assets")}</button>
            </div>
          </div>
        )}

        {/* STEP 2: ASSETS */}
        {step === 2 && (
          <div>
            <div style={{ padding: 14, background: T.infoDim, borderRadius: T.radiusSm, marginBottom: 14, fontSize: 13, lineHeight: 1.55, color: T.text }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>{t("cert_assets_title")}</div>
              <div style={{ color: T.muted, marginBottom: 8 }}>{t("cert_assets_intro")}</div>
              <ul style={{ margin: "0 0 8px 18px", padding: 0, color: T.text }}>
                <li><strong>{t("cert_assets_bullet_cash_label")}</strong>{t("cert_assets_bullet_cash_text")}</li>
                <li><strong>{t("cert_assets_bullet_invest_label")}</strong>{t("cert_assets_bullet_invest_text")}</li>
                <li><strong>{t("cert_assets_bullet_retire_label")}</strong>{t("cert_assets_bullet_retire_text")}</li>
                <li><strong>{t("cert_assets_bullet_realestate_label")}</strong>{t("cert_assets_bullet_realestate_text")}</li>
                <li><strong>{t("cert_assets_bullet_life_label")}</strong>{t("cert_assets_bullet_life_text")}</li>
                <li><strong>{t("cert_assets_bullet_trust_label")}</strong>{t("cert_assets_bullet_trust_text")}</li>
              </ul>
              <div style={{ color: T.muted, fontStyle: "italic" }}>{t("cert_assets_none_note")}</div>
            </div>
            {hhMembers.map(m => {
              const memberAssets = assetEntries.filter(e => e.memberId === m.id);
              return (
                <div key={m.id} style={{ ...s.card, marginBottom: 12 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                    <span style={{ fontWeight: 700 }}>{m.name}</span>
                    <button onClick={async () => {
                      try {
                        const e = await insertTICAsset({ certId: activeCert.id, memberId: m.id, assetType: "savings", cashValue: 0, annualIncome: 0 });
                        setAssetEntries(prev => [...prev, { id: e.id, certId: activeCert.id, memberId: m.id, assetType: "savings", cashValue: 0, annualIncome: 0 }]);
                      } catch {}
                    }} style={{ ...s.btn("primary"), fontSize: 13, padding: "6px 14px" }}>{t("cert_assets_add")}</button>
                  </div>
                  {memberAssets.length === 0 ? <div style={{ fontSize: 13, color: T.dim }}>{t("cert_assets_none_reported")}</div> : memberAssets.map(a => (
                    <div key={a.id} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 6 }}>
                      <select value={a.assetType} onChange={e => { setAssetEntries(prev => prev.map(x => x.id === a.id ? { ...x, assetType: e.target.value } : x)); updateTICAsset(a.id, { assetType: e.target.value }).catch((err) => { showSuccess('Error saving: ' + err.message); }); }} style={{ ...s.select, flex: 1, fontSize: 13, padding: "4px 6px" }}>
                        <option value="savings">{t("cert_assets_type_savings")}</option><option value="checking">{t("cert_assets_type_checking")}</option><option value="cd">{t("cert_assets_type_cd")}</option><option value="stocks">{t("cert_assets_type_stocks")}</option><option value="real_estate">{t("cert_assets_type_realestate")}</option><option value="retirement">{t("cert_assets_type_retirement")}</option><option value="life_insurance">{t("cert_assets_type_life")}</option><option value="other">{t("cert_assets_type_other")}</option>
                      </select>
                      <input type="number" placeholder={t("cert_assets_cashval_placeholder")} value={a.cashValue || ""} onChange={e => setAssetEntries(prev => prev.map(x => x.id === a.id ? { ...x, cashValue: parseFloat(e.target.value) || 0 } : x))} onBlur={() => updateTICAsset(a.id, { cashValue: a.cashValue }).catch((err) => { showSuccess('Error saving: ' + err.message); })} style={{ ...s.input, flex: 1, fontSize: 13, padding: "4px 8px" }} />
                      <input type="number" placeholder={t("cert_assets_annualinc_placeholder")} value={a.annualIncome || ""} onChange={e => setAssetEntries(prev => prev.map(x => x.id === a.id ? { ...x, annualIncome: parseFloat(e.target.value) || 0 } : x))} onBlur={() => updateTICAsset(a.id, { annualIncome: a.annualIncome }).catch((err) => { showSuccess('Error saving: ' + err.message); })} style={{ ...s.input, flex: 1, fontSize: 13, padding: "4px 8px" }} />
                      <button onClick={async () => { try { await deleteTICAsset(a.id); setAssetEntries(prev => prev.filter(x => x.id !== a.id)); } catch {} }} style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13, padding: "2px 6px" }}>✕</button>
                    </div>
                  ))}
                </div>
              );
            })}
            <div style={s.card}>
              <DetailRow label={t("cert_assets_total_val")} value={`$${totalAssetValue.toLocaleString()}`} />
              <DetailRow label={t("cert_assets_total_inc")} value={`$${totalAssetIncome.toLocaleString()}`} />
              {totalAssetValue > 5000 && <DetailRow label={t("cert_assets_imputed", { val: totalAssetValue.toLocaleString() })} value={`$${imputedIncome.toLocaleString()}`} accent={T.warn} />}
              <DetailRow label={t("cert_assets_total_from")} value={`$${applicableAssetIncome.toLocaleString()}`} accent={T.info} />
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16 }}>
              <button onClick={() => setStep(1)} style={s.btn("ghost")}>{t("cert_btn_back_income")}</button>
              <button onClick={() => { saveCertTotals(); goNext(); }} style={s.mBtn("primary", mobile)}>
                {isAdmin ? "Next: Eligibility →" : t("cert_btn_next_review")}
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: ELIGIBILITY DETERMINATION */}
        {step === 3 && (
          <div>
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Income Eligibility Determination</div>
              <DetailRow label="Total Annual Income (E)" value={`$${totalAnnualIncome.toLocaleString()}`} />
              <DetailRow label="Total Income from Assets (K)" value={`$${applicableAssetIncome.toLocaleString()}`} />
              <div style={{ height: 1, background: T.border, margin: "10px 0" }} />
              <DetailRow label="Total Annual Household Income (L)" value={`$${incomeForDetermination.toLocaleString()}`} accent={T.accent} />
              <div style={{ height: 1, background: T.border, margin: "10px 0" }} />
              <DetailRow label="Household Size" value={hhMembers.length} />
              <DetailRow label="AMI Category" value={eligibility.category} accent={eligibility.eligible ? T.success : T.danger} />
              <DetailRow label="Income Eligible" value={eligibility.eligible ? "Yes ✓" : "No ✕"} accent={eligibility.eligible ? T.success : T.danger} />
              <div style={{ marginTop: 14, padding: 12, background: eligibility.eligible ? T.successDim : T.dangerDim, borderRadius: T.radiusSm }}>
                <div style={{ fontWeight: 700, color: eligibility.eligible ? T.success : T.danger, marginBottom: 6 }}>{eligibility.eligible ? "✓ Household is income eligible" : "✕ Household exceeds income limits"}</div>
                <div style={{ fontSize: 13, color: T.muted }}>
                  {[30, 50, 60, 80].map(pct => {
                    const lim = (amiLookup[hhMembers.length] || {})[pct];
                    return lim ? <div key={pct}>{pct}% AMI limit: ${lim.toLocaleString()} {incomeForDetermination <= lim ? "✓" : ""}</div> : null;
                  })}
                </div>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16 }}>
              <button onClick={() => setStep(2)} style={s.btn("ghost")}>← Assets</button>
              <button onClick={() => { saveCertTotals(); setStep(4); }} style={s.mBtn("primary", mobile)}>Next: Rent →</button>
            </div>
          </div>
        )}

        {/* STEP 4: RENT & PROGRAM */}
        {step === 4 && (() => {
          const tenantRent = activeCert.tenantRent || ext.tenantPortion || 0;
          const ua = activeCert.utilityAllowance || 0;
          const grossRent = tenantRent + ua;
          const bedrooms = ext.bedrooms || 1;
          const tierLimits = rentLimits[eligibility.tier] || {};
          const rentLim = tierLimits[bedrooms] || 0;
          // Look up the resident's unit AMI set-aside so admin sees what tier
          // this unit is restricted to (separate from the calculated eligibility tier)
          const residentRec = LIVE_RESIDENTS.find(r => r._uuid === activeCert.residentId);
          const unitAmi = residentRec?.unitAmiSetAside || null;
          const pullFromLease = async () => {
            const resId = activeCert.residentId || LIVE_RESIDENTS.find(r => r.name === activeCert.residentName)?._uuid;
            if (!resId) { showSuccess("Couldn't tell which resident this certification belongs to."); return; }
            try {
              const lease = await fetchResidentLease(resId);
              if (!lease) { showSuccess("No active lease on file for this resident."); return; }
              const tp = Number(lease.tenant_portion || 0);
              const hap = Number(lease.hap_payment || 0);
              const rentAmt = Number(lease.rent_amount || 0);
              // Tenant Rent comes from tenant_portion if set, otherwise total rent
              const newTenantRent = tp > 0 ? tp : rentAmt;
              setActiveCert(c => ({ ...c, tenantRent: newTenantRent, hapPayment: hap }));
              showSuccess(`Pulled from lease — tenant rent $${newTenantRent.toLocaleString()}${hap ? `, HAP $${hap.toLocaleString()}` : ""}`);
            } catch (err) { showSuccess("Couldn't pull lease: " + err.message); }
          };
          return (
          <div>
            <div style={s.card}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, gap: 10, flexWrap: "wrap" }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>Rent Details</div>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  {unitAmi && (
                    <span style={s.badge(T.accentDim, T.accent)} title="AMI set-aside for this unit (from the Unit record)">Unit: {unitAmi} AMI</span>
                  )}
                  {isAdmin && (
                    <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "6px 12px" }} onClick={pullFromLease}>Pull from active lease</button>
                  )}
                </div>
              </div>
              <div style={{ ...s.grid("1fr 1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
                <div><label style={s.label}>Tenant Paid Monthly Rent</label><input type="number" value={activeCert.tenantRent || ext.tenantPortion || ""} onChange={e => setActiveCert(c => ({ ...c, tenantRent: parseFloat(e.target.value) || 0 }))} style={{ ...s.mInput(mobile), width: "100%" }} /></div>
                <div><label style={s.label}>Monthly Utility Allowance</label><input type="number" value={activeCert.utilityAllowance || ""} onChange={e => setActiveCert(c => ({ ...c, utilityAllowance: parseFloat(e.target.value) || 0 }))} style={{ ...s.mInput(mobile), width: "100%" }} /></div>
                <div><label style={s.label}>Federal Rent Assistance (HAP)</label><input type="number" value={activeCert.hapPayment || ext.hapPayment || ""} onChange={e => setActiveCert(c => ({ ...c, hapPayment: parseFloat(e.target.value) || 0 }))} style={{ ...s.mInput(mobile), width: "100%" }} /></div>
              </div>
              <DetailRow label="Gross Monthly Rent" value={`$${grossRent.toLocaleString()}`} accent={T.accent} />
              {rentLim > 0 && <DetailRow label={`Max LIHTC Rent Limit (${eligibility.tier}% AMI, ${bedrooms}BR)`} value={`$${rentLim.toLocaleString()}`} />}
              {rentLim > 0 && <DetailRow label="Rent Compliant" value={grossRent <= rentLim ? "Yes ✓" : "No — Over limit"} accent={grossRent <= rentLim ? T.success : T.danger} />}
            </div>
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Program Type</div>
              <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14 }}>
                <div><label style={s.label}>Primary Program</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={activeCert.programType || ""} onChange={e => setActiveCert(c => ({ ...c, programType: e.target.value || null }))}><option value="">Select program…</option><option>9% LIHTC</option><option>4% LIHTC</option><option>Tax-Exempt Bond</option><option>HOME</option><option>Section 8</option><option>Section 811</option><option>Section 202</option><option>Market</option><option>Other</option></select></div>
                <div><label style={s.label}>Federal Assistance Source</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={activeCert.federalAssistanceSource || ""} onChange={e => setActiveCert(c => ({ ...c, federalAssistanceSource: e.target.value }))}><option value="">None/Missing</option><option value="1">HUD PBRA</option><option value="2">Section 8 Mod Rehab</option><option value="3">Public Housing</option><option value="4">HOME Rental Assistance</option><option value="5">HUD HCV (tenant-based)</option><option value="6">HUD PBV</option><option value="7">USDA 521</option><option value="8">Other Federal</option></select></div>
              </div>
            </div>
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Student Status</div>
              <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
                <Toggle label="All occupants are full-time students" checked={activeCert.allStudentHousehold || false} onChange={() => setActiveCert(c => ({ ...c, allStudentHousehold: !c.allStudentHousehold }))} />
              </div>
              {activeCert.allStudentHousehold && (
                <div style={{ marginTop: 10 }}><label style={s.label}>Student Exemption</label><select style={{ ...s.mSelect(mobile), width: mobile ? "100%" : 300 }} value={activeCert.studentExemption || ""} onChange={e => setActiveCert(c => ({ ...c, studentExemption: e.target.value }))}><option value="">Select exemption...</option><option value="1">AFDC/TANF Assistance</option><option value="2">Job Training Program</option><option value="3">Single Parent/Dependent Child</option><option value="4">Married/Joint Return</option><option value="5">Former Foster Care</option></select></div>
              )}
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16 }}>
              <button onClick={() => setStep(3)} style={s.btn("ghost")}>← Eligibility</button>
              <button onClick={() => { saveCertTotals(); setStep(5); }} style={s.mBtn("primary", mobile)}>Next: Review & Sign →</button>
            </div>
          </div>
          ); })()}

        {/* STEP 5: REVIEW & SIGNATURE */}
        {step === 5 && (
          <div>
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("cert_rev_title")}</div>
              <DetailRow label={t("cert_rev_hh_size")} value={hhMembers.length} />
              <DetailRow label={t("cert_rev_total_inc")} value={`$${incomeForDetermination.toLocaleString()}`} accent={T.accent} />
              {isAdmin && <DetailRow label="AMI Category" value={eligibility.category} accent={eligibility.eligible ? T.success : T.danger} />}
              {isAdmin && <DetailRow label="Income Eligible" value={eligibility.eligible ? "Yes" : "No"} accent={eligibility.eligible ? T.success : T.danger} />}
              {isAdmin && <DetailRow label="Program" value={activeCert.programType || "—"} />}
            </div>

            {/* Supporting Documents */}
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 6, fontSize: 15 }}>{t("cert_rev_docs_title")}</div>
              <p style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>{t("cert_rev_docs_intro")}</p>

              {(activeCert.supportingDocs || []).map(d => (
                <div key={d.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 14px", background: T.bg, borderRadius: T.radiusSm, marginBottom: 6, border: `1px solid ${T.border}` }}>
                  <span style={{ fontSize: 16 }}></span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{d.name}</div>
                    <div style={{ fontSize: 13, color: T.muted }}>{formatFileSize(d.size)}</div>
                  </div>
                  <button onClick={() => setActiveCert(c => ({ ...c, supportingDocs: (c.supportingDocs || []).filter(doc => doc.id !== d.id) }))} style={{ background: "none", border: "none", color: T.danger, cursor: "pointer", fontSize: 14 }}>✕</button>
                </div>
              ))}

              <label style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: mobile ? "16px 20px" : "14px 20px", background: T.bg, border: `2px dashed ${T.border}`, borderRadius: T.radiusSm, cursor: "pointer", fontSize: 13, fontWeight: 600, color: T.accent, marginTop: 8, minHeight: mobile ? 52 : undefined }}>
                {t("cert_rev_upload_btn")}
                <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" onChange={async (e) => {
                  const files = Array.from(e.target.files || []);
                  const newDocs = [];
                  for (const file of files) {
                    try {
                      const path = await uploadTICDocument(file, activeCert.id);
                      newDocs.push({ id: `doc-${Date.now()}-${Math.random().toString(36).slice(2)}`, name: file.name, size: file.size, path, uploaded_at: new Date().toISOString() });
                    } catch {
                      newDocs.push({ id: `doc-${Date.now()}-${Math.random().toString(36).slice(2)}`, name: file.name, size: file.size, path: null, uploaded_at: new Date().toISOString() });
                    }
                  }
                  setActiveCert(c => ({ ...c, supportingDocs: [...(c.supportingDocs || []), ...newDocs] }));
                  e.target.value = "";
                  if (newDocs.length) showSuccess(t(newDocs.length > 1 ? "cert_rev_docs_uploaded_plural" : "cert_rev_docs_uploaded", { n: newDocs.length }));
                }} style={{ display: "none" }} />
              </label>
              <p style={{ fontSize: 13, color: T.dim, marginTop: 6, textAlign: "center" }}>{t("cert_rev_accept")}</p>
            </div>

            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("cert_rev_sign_title")}</div>
              <div style={{ fontSize: 13, color: T.muted, marginBottom: 16, lineHeight: 1.5 }}>
                {t("cert_rev_sign_intro")}
              </div>
              <SignaturePad label={t("cert_rev_resident_sig")} value={activeCert.residentSignature} onChange={v => setActiveCert(c => ({ ...c, residentSignature: v }))} mobile={mobile} />
              {isAdmin && (
                <div style={{ marginTop: 16 }}>
                  <SignaturePad label="Owner/Representative Signature" value={activeCert.adminSignature} onChange={v => setActiveCert(c => ({ ...c, adminSignature: v }))} mobile={mobile} />
                  <div style={{ marginTop: 8 }}><label style={s.label}>Signer Name</label><input style={{ ...s.mInput(mobile), width: mobile ? "100%" : 300 }} value={activeCert.adminSignerName || ""} onChange={e => setActiveCert(c => ({ ...c, adminSignerName: e.target.value }))} /></div>
                </div>
              )}
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 16, flexWrap: "wrap", gap: 8 }}>
              <button onClick={goPrev} style={s.btn("ghost")}>{isAdmin ? "← Rent & Program" : t("cert_btn_back_assets")}</button>
              <div style={{ display: "flex", gap: 8 }}>
                <button onClick={async () => {
                  try {
                    await saveCertTotals();
                    await updateIncomeCertification(activeCert.id, { status: "draft", stepsCompleted: { household: true, income: true, assets: true, rent: true, eligibility: true, signature: false } });
                    showSuccess(t("cert_rev_saved_draft"));
                  } catch (err) { showSuccess("Error: " + err.message); }
                }} style={s.btn("ghost")}>{t("cert_rev_save_draft")}</button>
                <button onClick={async () => {
                  try {
                    await saveCertTotals();
                    const tenantRent = activeCert.tenantRent || 0;
                    const ua = activeCert.utilityAllowance || 0;
                    await updateIncomeCertification(activeCert.id, {
                      status: isAdmin ? "approved" : "pending_review",
                      stepsCompleted: { household: true, income: true, assets: true, rent: true, eligibility: true, signature: true },
                      tenantRent, utilityAllowance: ua, grossRent: tenantRent + ua,
                      hapPayment: activeCert.hapPayment || 0, programType: activeCert.programType || null,
                      allStudentHousehold: activeCert.allStudentHousehold || false,
                      residentSignature: activeCert.residentSignature, residentSignedAt: activeCert.residentSignature ? new Date().toISOString() : null,
                      adminSignature: activeCert.adminSignature, adminSignedAt: activeCert.adminSignature ? new Date().toISOString() : null,
                      adminSignerName: activeCert.adminSignerName,
                    });
                    showSuccess(isAdmin ? "Certification approved!" : t("cert_rev_submitted"));
                    // Notify admin when resident submits + send resident a confirmation
                    if (!isAdmin) {
                      if (pushNotif) {
                        pushNotif({
                          id: `N-${Date.now()}`,
                          type: "recert",
                          icon: "📋",
                          message: `Income certification submitted by ${activeCert.residentName} (${activeCert.unit}) — $${incomeForDetermination.toLocaleString()}/yr. Review required.`,
                          timestamp: new Date().toISOString(),
                          roles: ["admin"],
                        });
                      }
                      // Email the shared portal mailbox so admins see it in Gmail too
                      sendNotification("custom", {
                        to: "residentportal@bolinaslandtrust.org",
                        subject: `Income Certification Submitted — ${activeCert.residentName} (${activeCert.unit})`,
                        body: `${activeCert.residentName} in Unit ${activeCert.unit} has submitted their income certification for review.\n\nTotal Annual Household Income: $${incomeForDetermination.toLocaleString()}\nAMI Category: ${eligibility.category}\n\nPlease log in to the Resident Portal to review and approve.`,
                      }).catch((err) => { console.error('Income cert admin notification failed:', err); });
                      // Confirm to the resident that we got it
                      const resRec = LIVE_RESIDENTS.find(r => r._uuid === activeCert.residentId);
                      if (resRec?.email) {
                        sendNotification("custom", {
                          to: resRec.email,
                          subject: "Received: Your income certification",
                          body: `<p>Hi ${resRec.name?.split(" ")[0] || "there"},</p><p>Thanks — we've received your annual income certification. BCLT will review it and follow up if anything is missing. Otherwise you'll get a confirmation when it's approved.</p>`,
                        }).catch(() => {});
                      }
                      if (resRec?.phone) {
                        sendSMS(resRec.phone, `BCLT: Got your income certification. We'll review and confirm shortly.`).catch(() => {});
                      }
                    }
                    // Refresh certs before clearing active cert to avoid stale list
                    const refreshed = await fetchIncomeCertifications();
                    setCerts(refreshed || []);
                    setActiveCert(null);
                  } catch (err) { showSuccess("Error: " + err.message); }
                }} style={s.mBtn("primary", mobile)}>{isAdmin ? "✓ Approve & Complete" : t("cert_rev_submit")}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // LIST VIEW
  // In resident mode show only this resident's certifications. An admin using
  // View As still holds an admin session, so the database returns everyone's.
  const filteredCerts = isResident
    ? certs.filter(c => rc && ((rc._uuid && c.residentId === rc._uuid) || (rc.id && c.residentSlug === rc.id)))
    : selectedProperty === "all" ? certs : certs.filter(c => c.propertySlug === selectedProperty);
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        <div>
          <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>{isResident ? t("cert_page_title") : "Income Certification"}</h1>
          <p style={s.sectionSub}>{isResident ? t("cert_subtitle") : "LIHTC / Section 8 tenant income certifications"}</p>
        </div>
      </div>
      <SuccessMessage message={success} />

      {isAdmin ? (
        <div style={{ ...s.card, marginBottom: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Start New Certification</div>
          <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 200 }}><label style={s.label}>Resident</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={newResidentId} onChange={e => setNewResidentId(e.target.value)}>
                <option value="">Select resident...</option>
                {filterByProperty(LIVE_RESIDENTS, selectedProperty).map(r => <option key={r._uuid} value={r._uuid}>{r.name} — {r.unit}</option>)}
              </select>
            </div>
            <div style={{ minWidth: 160 }}><label style={s.label}>Deadline</label>
              <input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={newDeadline} onChange={e => setNewDeadline(e.target.value)} />
            </div>
            <button disabled={!newResidentId} onClick={startNewCert} style={s.mBtn("primary", mobile)}>Start Certification</button>
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 12, cursor: "pointer", fontSize: 13, color: T.muted }}>
            <input type="checkbox" checked={newNotify} onChange={e => setNewNotify(e.target.checked)} />
            <span>Notify resident now (email + SMS) with deadline and a link to the portal</span>
          </label>
        </div>
      ) : (
        <div style={{ ...s.card, marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{t("cert_annual_title")}</div>
              <div style={{ fontSize: 13, color: T.muted, marginTop: 4 }}>{t("cert_annual_intro")}</div>
            </div>
            <button onClick={async () => {
              const me = rc?.id ? LIVE_RESIDENTS.find(r => r.id === rc.id || (rc._uuid && r._uuid === rc._uuid)) : null;
              if (!me) return;
              try {
                const cert = await insertIncomeCertification({ residentId: me._uuid, certType: "annual", effectiveDate: todayPT() });
                const existing = await fetchHouseholdMembers(me._uuid);
                const headMember = await insertTICMember({ certId: cert.id, name: me.name, relationship: "Head of Household", order: 0 });
                const otherMembers = [];
                for (let i = 0; i < (existing || []).length; i++) {
                  const m = existing[i];
                  const tm = await insertTICMember({ certId: cert.id, name: m.name, relationship: m.relationship, dob: m.date_of_birth, order: i + 1 });
                  otherMembers.push(tm);
                }
                setHhMembers([{ ...headMember, name: me.name, relationship: "Head of Household", order: 0 }, ...otherMembers.map((tm, i) => ({ ...tm, name: existing[i].name, relationship: existing[i].relationship, order: i + 1 }))]);
                setIncomeEntries([]); setAssetEntries([]);
                setActiveCert({ ...cert, residentName: me.name, unit: me.unit, status: "draft" });
                setStep(0);
                showSuccess(t("cert_started"));
              } catch (err) { showSuccess("Error: " + err.message); }
            }} style={s.mBtn("primary", mobile)}>{t("cert_start_btn")}</button>
          </div>
          <div style={{ marginTop: 14, padding: 14, background: T.bg, borderRadius: T.radiusSm, fontSize: 13, lineHeight: 1.55 }}>
            <div style={{ fontWeight: 700, marginBottom: 8, color: T.text }}>{t("cert_docs_title")}</div>
            <div style={{ color: T.text, marginBottom: 8 }}>{t("cert_docs_intro")}</div>
            <ul style={{ margin: "0 0 10px 18px", padding: 0, color: T.text }}>
              <li dangerouslySetInnerHTML={{ __html: t("cert_docs_tax") }} />
              <li dangerouslySetInnerHTML={{ __html: t("cert_docs_bank") }} />
            </ul>
            <div style={{ color: T.text, marginTop: 10, marginBottom: 4, fontWeight: 600 }}>{t("cert_docs_employed")}</div>
            <ul style={{ margin: "0 0 10px 18px", padding: 0, color: T.text }}>
              <li dangerouslySetInnerHTML={{ __html: t("cert_docs_paystubs") }} />
            </ul>
            <div style={{ color: T.text, marginBottom: 4, fontWeight: 600 }}>{t("cert_docs_selfemployed")}</div>
            <ul style={{ margin: "0 0 10px 18px", padding: 0, color: T.text }}>
              <li>{t("cert_docs_self_inc")}</li>
            </ul>
            <div style={{ color: T.text, marginTop: 10, marginBottom: 4, fontWeight: 600 }}>{t("cert_docs_other")}</div>
            <ul style={{ margin: "0 0 0 18px", padding: 0, color: T.muted }}>
              <li>{t("cert_docs_ssi")}</li>
              <li>{t("cert_docs_invest")}</li>
              <li>{t("cert_docs_pension")}</li>
              <li>{t("cert_docs_alimony")}</li>
            </ul>
            <div style={{ marginTop: 10, fontSize: 13, color: T.muted, fontStyle: "italic" }}>{t("cert_docs_tip")}</div>
          </div>
        </div>
      )}

      {/* Due Soon / Overdue Summary */}
      {isAdmin && (() => {
        const residents = filterByProperty(LIVE_RESIDENTS, selectedProperty);
        const certsByResident = {};
        certs.forEach(c => {
          if (c.status === "approved" && (!certsByResident[c.residentId] || new Date(c.effectiveDate) > new Date(certsByResident[c.residentId])))
            certsByResident[c.residentId] = c.effectiveDate;
        });
        const resWithStatus = residents.map(r => {
          const ext = LIVE_RESIDENTS_EXTENDED[r.id] || {};
          const lastCert = certsByResident[r._uuid] || null;
          const certStatus = getCertStatus(ext.moveIn || ext.leaseStart, lastCert);
          return { ...r, moveIn: ext.moveIn || ext.leaseStart, lastCert, ...certStatus };
        }).filter(r => r.moveIn);
        const overdue = resWithStatus.filter(r => r.status === "overdue").length;
        const urgent = resWithStatus.filter(r => r.status === "urgent").length;
        const dueSoon = resWithStatus.filter(r => r.status === "due-soon").length;
        const upcoming = resWithStatus.filter(r => r.status === "upcoming").length;
        const current = resWithStatus.filter(r => r.status === "current" || r.status === "ok").length;
        const needsAction = resWithStatus.filter(r => ["overdue", "urgent", "due-soon"].includes(r.status));
        return (<>
          <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: 16 }}>
            <StatCard label="Overdue" value={overdue} accent={overdue > 0 ? T.danger : T.success} mobile={mobile} />
            <StatCard label="Due ≤30 Days" value={urgent} accent={urgent > 0 ? T.danger : T.success} mobile={mobile} />
            <StatCard label="Due ≤60 Days" value={dueSoon} accent={dueSoon > 0 ? T.warn : T.success} mobile={mobile} />
            <StatCard label="Current" value={current} accent={T.success} mobile={mobile} />
          </div>
          {needsAction.length > 0 && (
            <div style={{ ...s.card, borderLeft: `3px solid ${T.danger}`, marginBottom: 16 }}>
              <div style={{ fontWeight: 700, marginBottom: 10, fontSize: 15, color: T.danger }}>Action Required ({needsAction.length})</div>
              {needsAction.sort((a, b) => (a.daysUntil || 0) - (b.daysUntil || 0)).map(r => (
                <div key={r.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: `1px solid ${T.borderLight}` }}>
                  <div>
                    <span style={{ fontWeight: 600 }}>{r.name}</span>
                    <span style={{ color: T.muted, fontSize: 13, marginLeft: 10 }}>Unit {r.unit}</span>
                    {r.lastCert && <span style={{ color: T.dim, fontSize: 13, marginLeft: 10 }}>Last cert: {r.lastCert}</span>}
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <span style={s.badge(r.color === "danger" ? T.dangerDim : T.warnDim, r.color === "danger" ? T.danger : T.warn)}>{r.label}</span>
                    <button style={s.btn("primary")} onClick={() => { setNewResidentId(r._uuid); }}>Start Cert</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>);
      })()}

      {/* Existing Certifications */}
      <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 10 }}>Certification History</div>
      {loading ? <div style={{ padding: 40, textAlign: "center", color: T.muted }}>Loading certifications...</div> :
        filteredCerts.length === 0 ? <EmptyState icon="📋" text={isResident ? "No past certifications yet." : "No income certifications yet. Start one for a resident above."} /> : (
        <SortableTable mobile={mobile} keyField="id" onRowClick={(row) => { setActiveCert(row); loadCertData(row); setStep(0); }} columns={[
          { key: "residentName", label: "Resident", render: v => <span style={{ fontWeight: 600 }}>{v}</span> },
          { key: "propertySlug", label: "Property", render: v => { const p = LIVE_PROPERTIES.find(pr => pr.id === v); return <span style={{ fontWeight: 600 }}>{p?.name || v || "—"}</span>; }, filterOptions: [...new Set(filteredCerts.map(c => c.propertySlug).filter(Boolean))], filterValue: row => row.propertySlug },
          { key: "unit", label: "Unit" },
          { key: "certType", label: "Type", render: v => <span style={s.badge(T.infoDim, T.info)}>{v}</span> },
          { key: "effectiveDate", label: "Effective Date" },
          { key: "status", label: "Status", render: (v, row) => {
            const colors = { draft: [T.dimLight, T.muted], in_progress: [T.warnDim, T.warn], pending_review: [T.infoDim, T.info], needs_info: [T.warnDim, T.warn], approved: [T.successDim, T.success], rejected: [T.dangerDim, T.danger] };
            const [bg, fg] = colors[v] || colors.draft;
            const reason = v === "needs_info" ? row.infoRequest : v === "rejected" ? row.rejectionReason : "";
            return (
              <span title={reason || undefined} style={s.badge(bg, fg)}>
                {(v || "").replace("_", " ")}{reason ? " ⓘ" : ""}
              </span>
            );
          }, filterOptions: ["draft", "in_progress", "pending_review", "needs_info", "approved", "rejected"], filterValue: row => row.status },
          { key: "deadline", label: "Deadline", render: v => v || <span style={{ color: T.dim }}>—</span>, tdStyle: row => ({ color: row.deadline && new Date(row.deadline) < new Date() && row.status !== "approved" ? T.danger : T.text, fontWeight: row.deadline && new Date(row.deadline) < new Date() && row.status !== "approved" ? 600 : 400 }) },
          { key: "amiCategory", label: "AMI", render: v => v || "—" },
          { key: "incomeForDetermination", label: "Income", render: v => v ? `$${Number(v).toLocaleString()}` : "—" },
          ...(isAdmin ? [{ key: "id", label: "Actions", sortable: false, filterable: false, render: (v, row) => {
            if (row.status !== "pending_review") return null;
            const notifyResident = async (subject, body, smsText) => {
              const r = LIVE_RESIDENTS.find(x => x._uuid === row.residentId);
              try {
                if (r?.email) await sendNotification("custom", { to: r.email, subject, body });
                if (r?.phone && smsText) await sendSMS(r.phone, smsText);
              } catch (err) { console.warn("Cert status notify failed:", err); }
            };
            return (
              <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }} onClick={e => e.stopPropagation()}>
                <button title="Approve" style={{ ...s.btn("primary"), fontSize: 13, padding: "4px 8px" }} onClick={async () => {
                  try {
                    await updateIncomeCertification(v, { status: "approved", lastNotifiedAt: new Date().toISOString() });
                    const r = LIVE_RESIDENTS.find(x => x._uuid === row.residentId);
                    const first = r?.name?.split(" ")[0] || "there";
                    await notifyResident(
                      "Your income certification was approved",
                      `<p>Hi ${first},</p><p>Good news — your income certification for Unit ${row.unit} has been <strong>approved</strong>. No further action needed.</p><p>You can view the details any time in BCLT HomeBase.</p>`,
                      `BCLT: Your income certification has been approved. Thanks!`
                    );
                    showSuccess("Approved — resident notified");
                    const refreshed = await fetchIncomeCertifications();
                    setCerts(refreshed || []);
                  } catch (err) { showSuccess("Error: " + err.message); }
                }}>✓ Approve</button>
                <button title="Request more info" style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 8px", color: T.warn }} onClick={async () => {
                  const reason = window.prompt("What additional info do you need from the resident?");
                  if (!reason || !reason.trim()) return;
                  try {
                    await updateIncomeCertification(v, { status: "needs_info", infoRequest: reason.trim(), lastNotifiedAt: new Date().toISOString() });
                    const r = LIVE_RESIDENTS.find(x => x._uuid === row.residentId);
                    const first = r?.name?.split(" ")[0] || "there";
                    await notifyResident(
                      "Additional info needed for your income certification",
                      `<p>Hi ${first},</p><p>BCLT needs some additional info to finish reviewing your income certification:</p><blockquote style="border-left:3px solid #ccc;padding-left:12px;color:#555;">${reason.trim()}</blockquote><p>Please log in to BCLT HomeBase to update your certification.</p>`,
                      `BCLT: More info needed on your income certification: ${reason.trim().slice(0, 120)}`
                    );
                    showSuccess("Info request sent");
                    const refreshed = await fetchIncomeCertifications();
                    setCerts(refreshed || []);
                  } catch (err) { showSuccess("Error: " + err.message); }
                }}>? More Info</button>
                <button title="Reject" style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 8px", color: T.danger }} onClick={async () => {
                  const reason = window.prompt("Reason for rejecting this certification?");
                  if (!reason || !reason.trim()) return;
                  try {
                    await updateIncomeCertification(v, { status: "rejected", rejectionReason: reason.trim(), lastNotifiedAt: new Date().toISOString() });
                    const r = LIVE_RESIDENTS.find(x => x._uuid === row.residentId);
                    const first = r?.name?.split(" ")[0] || "there";
                    await notifyResident(
                      "Your income certification was rejected",
                      `<p>Hi ${first},</p><p>Your income certification was rejected with the following reason:</p><blockquote style="border-left:3px solid #ccc;padding-left:12px;color:#555;">${reason.trim()}</blockquote><p>Please contact BCLT management to discuss next steps.</p>`,
                      `BCLT: Your income certification was rejected. Reason: ${reason.trim().slice(0, 120)}`
                    );
                    showSuccess("Rejected — resident notified");
                    const refreshed = await fetchIncomeCertifications();
                    setCerts(refreshed || []);
                  } catch (err) { showSuccess("Error: " + err.message); }
                }}>✕ Reject</button>
              </div>
            );
          } }] : []),
        ]} data={filteredCerts} />
      )}
    </div>
  );
};

// --- LEASE DOCUMENTS PANEL ---
const formatFileSize = (bytes) => {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / 1048576).toFixed(1) + " MB";
};

const LeaseDocumentsPanel = ({ docs, onUpload, onDelete, canUpload = true, canDelete = false, residentSlug }) => {
  const { t } = useI18n();
  const [showUpload, setShowUpload] = useState(false);
  const [docType, setDocType] = useState("lease");
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploading, setUploading] = useState(false);

  const handleUpload = async () => {
    if (!selectedFile) return;
    setUploading(true);
    try {
      let storagePath = null;
      if (residentSlug) {
        storagePath = await uploadLeaseFile(selectedFile, residentSlug);
      }
      onUpload({
        id: `LD-${Date.now()}`, name: selectedFile.name, type: docType,
        size: selectedFile.size, uploadedAt: new Date().toISOString(),
        uploadedBy: canDelete ? "Admin" : "Resident", storagePath,
      });
    } catch (err) {
      console.warn("File upload failed:", err);
      // Still add the record even if storage fails
      onUpload({
        id: `LD-${Date.now()}`, name: selectedFile.name, type: docType,
        size: selectedFile.size, uploadedAt: new Date().toISOString(),
        uploadedBy: canDelete ? "Admin" : "Resident",
      });
    } finally {
      setSelectedFile(null);
      setDocType("lease");
      setShowUpload(false);
      setUploading(false);
    }
  };

  const sorted = [...docs].sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));

  return (
    <div style={s.card}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 15 }}>{t("leasedocs_title")}</div>
        {canUpload && <button style={s.btn()} onClick={() => setShowUpload(!showUpload)}>{showUpload ? t("leasedocs_cancel") : `+ ${t("leasedocs_upload")}`}</button>}
      </div>
      {showUpload && (
        <div style={{ padding: 14, background: T.bg, borderRadius: T.radiusSm, marginBottom: 14 }}>
          <div style={{ ...s.grid("2fr 1fr", false), gap: 10, marginBottom: 10 }}>
            <div>
              <label style={s.label}>{t("leasedocs_choose_file")}</label>
              <input type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" onChange={e => setSelectedFile(e.target.files?.[0] || null)}
                style={{ fontSize: 13, color: T.text }} />
              {selectedFile && <div style={{ fontSize: 13, color: T.muted, marginTop: 4 }}>{selectedFile.name} ({(selectedFile.size / 1024).toFixed(0)} KB)</div>}
            </div>
            <div><label style={s.label}>{t("leasedocs_doc_type")}</label><select style={{ ...s.select, width: "100%" }} value={docType} onChange={e => setDocType(e.target.value)}>{Object.entries(LEASE_DOC_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          </div>
          <button style={s.btn()} disabled={!selectedFile || uploading} onClick={handleUpload}>{uploading ? t("leasedocs_uploading") : t("leasedocs_upload")}</button>
        </div>
      )}
      {sorted.length === 0 ? (
        <EmptyState icon="📄" text={t("leasedocs_empty")} />
      ) : (
        sorted.map(doc => (
          <div key={doc.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: `1px solid ${T.borderLight}` }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ color: T.muted }}><Icon name="clipboard" size={19} /></span>
              <div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{doc.name}</div>
                <div style={{ fontSize: 13, color: T.muted }}>{LEASE_DOC_TYPES[doc.type] || doc.type} · {formatFileSize(doc.size)} · {new Date(doc.uploadedAt).toLocaleDateString()}</div>
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <button style={s.btn("ghost")} onClick={async () => {
                if (doc.storagePath) {
                  try { const url = await getLeaseFileUrl(doc.storagePath); if (url) window.open(url, "_blank"); else alert("File not found"); } catch { alert("Error opening file"); }
                } else { alert("No file stored — metadata only"); }
              }}>{t("leasedocs_download")}</button>
              {canDelete && onDelete && <button style={{ ...s.btn("danger"), padding: "4px 10px", fontSize: 13 }} onClick={() => onDelete(doc.id)}>{t("leasedocs_delete")}</button>}
            </div>
          </div>
        ))
      )}
    </div>
  );
};

// --- UNIT DETAILS (Resident) ---
const UnitDetails = ({ leaseDocs, setLeaseDocs, mobile, rc }) => {
  const { t } = useI18n();
  if (!rc || !rc.id) return <div><h1 style={s.sectionTitle}>{t("unit_title")}</h1><EmptyState icon="🏠" text={t("unit_no_info")} /></div>;
  const ext = LIVE_RESIDENTS_EXTENDED[rc.id] || {};
  const u = { number: rc.unit || "—", bedrooms: ext.bedrooms || 0, bathrooms: 1, sqft: 0, floorPlan: `${ext.bedrooms || 0}BR`, leaseStart: ext.leaseStart || "—", leaseEnd: ext.leaseEnd || "—", rentAmount: ext.rentAmount || 0, tenantPortion: ext.tenantPortion || 0, hapPayment: ext.hapPayment || 0, utilityResponsibility: {}, appliances: [], lastInspection: null };
  const rid = rc?.id || "";
  const residentDocs = leaseDocs[rid] || [];

  const handleUpload = (doc) => {
    setLeaseDocs(prev => ({ ...prev, [rid]: [...(prev[rid] || []), doc] }));
  };

  return (
    <div>
      <h1 style={s.sectionTitle}>{t("unit_title")} — {u.number}</h1>
      <p style={s.sectionSub}>{u.bedrooms}BR / {u.bathrooms}BA · {u.sqft} sq ft · {u.floorPlan}</p>
      <div style={s.grid("1fr 1fr", mobile)}>
        <div style={s.card}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("unit_lease_details")}</div>
          <DetailRow label={t("unit_lease_start")} value={u.leaseStart} />
          <DetailRow label={t("unit_lease_end")} value={u.leaseEnd} />
          <DetailRow label={t("unit_monthly_rent")} value={`$${u.rentAmount}`} />
          <DetailRow label={t("unit_tenant_portion")} value={`$${u.tenantPortion}`} accent={T.accent} />
          <DetailRow label={t("unit_hap_paid")} value={`$${u.hapPayment}`} accent={T.info} />
        </div>
        <div style={s.card}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("unit_utility_resp")}</div>
          {Object.entries(u.utilityResponsibility).map(([k, v]) => (
            <DetailRow key={k} label={k.charAt(0).toUpperCase() + k.slice(1)} value={v} accent={v === "Tenant" ? T.warn : T.success} />
          ))}
        </div>
      </div>
      <div style={s.card}>
        <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("unit_appliance_inv")}</div>
        <table style={s.table}>
          <thead><tr>{[t("appl_appliance"), t("appl_make"), t("appl_model"), t("appl_age"), t("appl_warranty")].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
          <tbody>
            {u.appliances.map((a, i) => (
              <tr key={i}><td style={s.td}>{a.name}</td><td style={s.td}>{a.make}</td><td style={s.td}>{a.model}</td><td style={s.td}>{a.age}</td><td style={s.td}><span style={s.badge(a.warranty === "Active" ? T.successDim : T.dangerDim, a.warranty === "Active" ? T.success : T.danger)}>{a.warranty}</span></td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={s.card}>
        <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("unit_last_inspection")}</div>
        <DetailRow label={t("insp_date")} value={u.lastInspection?.date || "—"} />
        <DetailRow label={t("insp_type")} value={u.lastInspection?.type || "—"} />
        <DetailRow label={t("insp_result")} value={u.lastInspection?.result || "—"} accent={u.lastInspection?.result === "Pass" ? T.success : T.danger} />
      </div>
      <div style={s.card}>
        <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("unit_property_mgmt")}</div>
        {(() => { const prop = getProperty(rc?.propertyId); return (<>
          <DetailRow label={t("propmgmt_manager")} value={prop?.manager || "—"} />
          <DetailRow label={t("profile_contact_phone")} value={prop?.managerPhone || "—"} />
          <DetailRow label={t("profile_contact_email")} value={prop?.managerEmail || "—"} />
          <DetailRow label={t("propmgmt_office_hours")} value={prop?.officeHours || "—"} />
        </>); })()}
      </div>
      <LeaseDocumentsPanel docs={residentDocs} onUpload={handleUpload} canUpload={true} canDelete={false} residentSlug={rc?.id} />
    </div>
  );
};


// --- RESIDENT PROFILE ---
const ResidentProfile = ({ mobile, commPrefs, setCommPrefs, emergencyContacts, onUpdateEmergencyContacts, rc }) => {
  const { t } = useI18n();
  // Tab keys are stable English values for state; labels render via t()
  const TAB_KEYS = ["Contact", "Emergency Contacts", "Household", "Lease Summary", "Preferences"];
  const TAB_LABEL_KEYS = {
    "Contact": "profile_tab_contact",
    "Emergency Contacts": "profile_tab_emergency",
    "Household": "profile_tab_household",
    "Lease Summary": "profile_tab_lease",
    "Preferences": "profile_tab_prefs",
  };
  const tabs = TAB_KEYS.map(k => ({ id: k, label: t(TAB_LABEL_KEYS[k]) }));
  const [tab, setTab] = useState(TAB_KEYS[0]);
  const [editingContact, setEditingContact] = useState(false);
  const myRes = LIVE_RESIDENTS.find(r => r.id === rc?.id) || { phone: "", email: "", name: rc?.name || "Resident", preferredChannel: "email" };
  const [contactForm, setContactForm] = useState({ phone: myRes.phone || "", email: myRes.email || "" });
  const [editingEC, setEditingEC] = useState(null);
  const [ecForm, setEcForm] = useState({ name: "", relationship: "", phone: "", email: "" });
  const [success, showSuccess] = useSuccess();
  // SMS consent in local state so the checkbox actually updates after save
  const [smsConsent, setSmsConsent] = useState(!!myRes.smsConsent);
  useEffect(() => { setSmsConsent(!!myRes.smsConsent); }, [myRes._uuid, myRes.smsConsent]);
  useEffect(() => {
    if (myRes._uuid && myRes.preferredChannel) setCommPrefs(p => p.preferredChannel === myRes.preferredChannel ? p : { ...p, preferredChannel: myRes.preferredChannel });
  }, [myRes._uuid, myRes.preferredChannel]);
  const myContacts = emergencyContacts[rc?.id || ""] || [];
  const [householdMembers, setHouseholdMembers] = useState([]);
  const [loadingHousehold, setLoadingHousehold] = useState(false);
  const [showAddHh, setShowAddHh] = useState(false);
  const [hhForm, setHhForm] = useState({ name: "", relationship: "Spouse", dob: "", phone: "", email: "" });
  const [editingHh, setEditingHh] = useState(null);
  const [editHhForm, setEditHhForm] = useState({});

  // fetchHouseholdMembers expects the resident UUID, not the slug
  const residentUuid = rc?._uuid || null;
  useEffect(() => {
    if (!residentUuid) { setHouseholdMembers([]); return; }
    setLoadingHousehold(true);
    fetchHouseholdMembers(residentUuid).then(members => {
      setHouseholdMembers(members || []);
      setLoadingHousehold(false);
    }).catch(() => setLoadingHousehold(false));
  }, [residentUuid]);

  // No resident record behind this view: an admin in View As who has not picked
  // a resident, or a login that is not linked yet. Nothing here can be saved.
  const noResident = !myRes._uuid;
  const saveContact = async () => {
    if (noResident) return;
    try {
      await updateResidentContact(myRes._uuid, { phone: contactForm.phone, email: contactForm.email });
      myRes.phone = contactForm.phone; myRes.email = contactForm.email;
      setEditingContact(false);
      showSuccess("Contact information updated!");
    } catch (err) {
      showSuccess("Error: " + (err.message || "Failed to update contact info"));
    }
  };

  const startEditEC = (ec) => {
    setEditingEC(ec.id);
    setEcForm({ name: ec.name, relationship: ec.relationship, phone: ec.phone, email: ec.email });
  };
  const startAddEC = () => {
    setEditingEC("new");
    setEcForm({ name: "", relationship: "", phone: "", email: "" });
  };
  const [savingEC, setSavingEC] = useState(false);
  const saveEC = async () => {
    if (noResident || savingEC) return;
    if (!ecForm.name.trim() || !ecForm.phone.trim()) { showSuccess("Error: " + t("ec_need_name_phone")); return; }
    const isNew = editingEC === "new";
    setSavingEC(true);
    try {
      const saved = await saveEmergencyContact(myRes._uuid, isNew ? ecForm : { ...ecForm, id: editingEC });
      onUpdateEmergencyContacts(rc?.id || "", isNew ? [...myContacts, saved] : myContacts.map(ec => ec.id === editingEC ? saved : ec));
      setEditingEC(null);
      showSuccess(isNew ? t("ec_added") : t("ec_updated"));
    } catch (err) {
      showSuccess("Error: " + (err.message || "Could not save the contact"));
    } finally {
      setSavingEC(false);
    }
  };
  const deleteEC = async (id) => {
    if (noResident) return;
    const ec = myContacts.find(x => x.id === id);
    if (!confirm(t("ec_confirm_remove", { name: ec?.name || "" }))) return;
    try {
      await deleteEmergencyContact(id);
      onUpdateEmergencyContacts(rc?.id || "", myContacts.filter(x => x.id !== id));
      showSuccess(t("ec_removed"));
    } catch (err) {
      showSuccess("Error: " + (err.message || "Could not remove the contact"));
    }
  };

  return (
    <div>
      <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>{t("profile_title")}</h1>
      <p style={s.sectionSub}>{rc?.name || "Resident"} — {t("word_unit")} {rc?.unit || "—"}</p>
      <SuccessMessage message={success} />
      {noResident && (
        <div style={{ ...s.card, marginBottom: 16, borderLeft: `3px solid ${T.warn}`, fontSize: 14, lineHeight: 1.5 }}>
          {t("profile_no_resident")}
        </div>
      )}
      <TabBar tabs={tabs} active={tab} onChange={setTab} mobile={mobile} />

      {tab === "Contact" && (
        <div style={s.card}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>{t("profile_contact_info")}</div>
            <button disabled={noResident} style={{ ...s.btn(editingContact ? "ghost" : "primary"), ...(noResident ? { opacity: 0.5, cursor: "not-allowed" } : {}) }} onClick={() => setEditingContact(!editingContact)}>{editingContact ? t("btn_cancel") : t("btn_edit")}</button>
          </div>
          {editingContact ? (
            <div>
              <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 14 }}>
                <div><label style={s.label}>{t("profile_contact_phone")}</label><input style={s.mInput(mobile)} value={contactForm.phone} onChange={e => setContactForm(p => ({ ...p, phone: e.target.value }))} /></div>
                <div><label style={s.label}>{t("profile_contact_email")}</label><input style={s.mInput(mobile)} type="email" value={contactForm.email} onChange={e => setContactForm(p => ({ ...p, email: e.target.value }))} /></div>
              </div>
              <div style={{ marginBottom: 14 }}>
                <label style={s.label}>{t("profile_contact_pref_method")}</label>
                <ContactMethodPicker value={commPrefs.preferredChannel} disabled={noResident} mobile={mobile}
                  hasPhone={!!(contactForm.phone || myRes.phone)} hasConsent={smsConsent}
                  onPick={ch => savePreferredChannel(myRes, ch, setCommPrefs, showSuccess)} />
              </div>
              {(commPrefs.preferredChannel === "sms" || commPrefs.preferredChannel === "both") && (
                <div style={{ marginBottom: 14, padding: "12px 14px", background: T.bg, borderRadius: T.radiusSm, border: `1px solid ${T.border}` }}>
                  <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
                    <input type="checkbox" checked={smsConsent} disabled={noResident} onChange={async (e) => {
                      const consent = e.target.checked;
                      try {
                        await updateResidentContact(myRes._uuid, { smsConsent: consent });
                        myRes.smsConsent = consent;
                        setSmsConsent(consent);
                        showSuccess(consent ? t("prefs_sms_consent_recorded_short") : t("prefs_sms_consent_removed_short"));
                      } catch (err) { showSuccess("Error: " + err.message); }
                    }} style={{ marginTop: 3, width: 18, height: 18 }} />
                    <span style={{ fontSize: 13, lineHeight: 1.5 }}>{t("profile_contact_sms_short")}</span>
                  </label>
                </div>
              )}
              <button style={s.btn()} onClick={saveContact}>{t("profile_contact_save")}</button>
            </div>
          ) : (
            <div>
              <DetailRow label={t("profile_contact_name")} value={rc?.name || "—"} />
              <DetailRow label={t("profile_contact_unit")} value={rc?.unit || "—"} />
              <DetailRow label={t("profile_contact_phone")} value={contactForm.phone} />
              <DetailRow label={t("profile_contact_email")} value={contactForm.email} />
              <DetailRow label={t("profile_contact_preferred")} value={(() => {
                const ch = CONTACT_METHODS.includes(commPrefs.preferredChannel) ? commPrefs.preferredChannel : "email";
                return t(`prefs_method_${ch}`);
              })()} accent={T.accent} />
              <DetailRow label={t("profile_contact_sms_consent")} value={myRes.smsConsent ? t("profile_contact_sms_opted_in") : t("profile_contact_sms_not_opted")} accent={myRes.smsConsent ? T.success : T.warn} />
            </div>
          )}
        </div>
      )}

      {tab === "Emergency Contacts" && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div style={{ fontSize: 13, color: T.muted }}>{t("ec_subtitle")}</div>
            <button style={{ ...s.btn(), opacity: noResident ? 0.5 : 1 }} disabled={noResident} onClick={startAddEC}>{t("ec_add_btn")}</button>
          </div>
          {editingEC && (
            <div style={{ ...s.card, borderColor: T.accent }}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{editingEC === "new" ? t("ec_form_add_title") : t("ec_form_edit_title")}</div>
              <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 14 }}>
                <div><label style={s.label}>{t("ec_form_name")}</label><input style={s.mInput(mobile)} maxLength={120} value={ecForm.name} onChange={e => setEcForm(p => ({ ...p, name: e.target.value }))} placeholder={t("ec_form_name_placeholder")} /></div>
                <div><label style={s.label}>{t("ec_form_relationship")}</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={ecForm.relationship} onChange={e => setEcForm(p => ({ ...p, relationship: e.target.value }))}><option value="">{t("ec_form_relationship_select")}</option><option value="Spouse">{t("ec_rel_spouse")}</option><option value="Parent">{t("ec_rel_parent")}</option><option value="Mother">{t("ec_rel_mother")}</option><option value="Father">{t("ec_rel_father")}</option><option value="Sibling">{t("ec_rel_sibling")}</option><option value="Sister">{t("ec_rel_sister")}</option><option value="Brother">{t("ec_rel_brother")}</option><option value="Child">{t("ec_rel_child")}</option><option value="Friend">{t("ec_rel_friend")}</option><option value="Other">{t("ec_rel_other")}</option></select></div>
                <div><label style={s.label}>{t("ec_form_phone")}</label><input style={s.mInput(mobile)} type="tel" maxLength={40} value={ecForm.phone} onChange={e => setEcForm(p => ({ ...p, phone: e.target.value }))} placeholder={t("ec_form_phone_placeholder")} /></div>
                <div><label style={s.label}>{t("ec_form_email_optional")}</label><input style={s.mInput(mobile)} type="email" value={ecForm.email} onChange={e => setEcForm(p => ({ ...p, email: e.target.value }))} placeholder={t("ec_form_email_placeholder")} /></div>
              </div>
              <div style={{ display: "flex", gap: 10 }}>
                <button style={{ ...s.btn(), opacity: savingEC ? 0.6 : 1 }} disabled={savingEC} onClick={saveEC}>{savingEC ? t("prefs_method_saving") : t("ec_form_save")}</button>
                <button style={s.btn("ghost")} onClick={() => setEditingEC(null)}>{t("ec_form_cancel")}</button>
              </div>
            </div>
          )}
          {myContacts.map(ec => {
            const relKey = { "Spouse": "ec_rel_spouse", "Parent": "ec_rel_parent", "Mother": "ec_rel_mother", "Father": "ec_rel_father", "Sibling": "ec_rel_sibling", "Sister": "ec_rel_sister", "Brother": "ec_rel_brother", "Child": "ec_rel_child", "Friend": "ec_rel_friend", "Other": "ec_rel_other" }[ec.relationship];
            const relDisplay = relKey ? t(relKey) : ec.relationship;
            return (
            <div key={ec.id} style={s.card}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                <span style={{ fontWeight: 700 }}>{ec.name}</span>
                <span style={s.badge(T.accentDim, T.accent)}>{relDisplay}</span>
              </div>
              <DetailRow label={t("ec_form_phone")} value={ec.phone} />
              {ec.email && <DetailRow label={t("profile_contact_email")} value={ec.email} />}
              <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                <button style={s.btn("ghost")} onClick={() => startEditEC(ec)}>{t("ec_btn_edit")}</button>
                <button style={s.btn("ghost")} onClick={() => deleteEC(ec.id)}>{t("ec_btn_remove")}</button>
              </div>
            </div>
            );
          })}
          {myContacts.length === 0 && !editingEC && <EmptyState icon="📋" text={t("ec_empty_state")} />}
        </div>
      )}

      {tab === "Household" && (
        <div>
          <div style={{ ...s.card }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{t("household_add")}</div>
              <button onClick={() => setShowAddHh(v => !v)} style={{ ...s.btn(showAddHh ? "ghost" : "primary"), fontSize: 13, padding: "8px 14px" }}>
                {showAddHh ? t("btn_cancel") : `${t("btn_add")}`}
              </button>
            </div>
            <p style={{ fontSize: 13, color: T.muted, marginTop: 0, marginBottom: showAddHh ? 14 : 0 }}>
              {t("household_intro")}
            </p>
            {showAddHh && (
              <div style={{ ...s.grid("1fr 1fr", mobile), gap: 12, marginTop: 4 }}>
                <div><label style={s.label}>{t("household_full_name")} *</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={hhForm.name} onChange={e => setHhForm(f => ({ ...f, name: e.target.value }))} /></div>
                <div><label style={s.label}>{t("household_relationship")}</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={hhForm.relationship} onChange={e => setHhForm(f => ({ ...f, relationship: e.target.value }))}><option value="Spouse">{t("household_rel_spouse")}</option><option value="Partner">{t("household_rel_partner")}</option><option value="Child">{t("household_rel_child")}</option><option value="Parent">{t("household_rel_parent")}</option><option value="Sibling">{t("household_rel_sibling")}</option><option value="Roommate">{t("household_rel_roommate")}</option><option value="Other">{t("household_rel_other")}</option></select></div>
                <div><label style={s.label}>{t("household_dob")}</label><input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={hhForm.dob} onChange={e => setHhForm(f => ({ ...f, dob: e.target.value }))} /></div>
                <div><label style={s.label}>{t("profile_contact_phone")}</label><input style={{ ...s.mInput(mobile), width: "100%" }} placeholder="(415) 555-0000" value={hhForm.phone} onChange={e => setHhForm(f => ({ ...f, phone: e.target.value }))} /></div>
                <div style={{ gridColumn: "1 / -1" }}><label style={s.label}>{t("profile_contact_email")}</label><input type="email" style={{ ...s.mInput(mobile), width: "100%" }} placeholder="email@example.com" value={hhForm.email} onChange={e => setHhForm(f => ({ ...f, email: e.target.value }))} /></div>
                <div style={{ gridColumn: "1 / -1" }}>
                  <button disabled={!hhForm.name.trim() || !residentUuid} onClick={async () => {
                    try {
                      const newMem = await insertHouseholdMember({ residentId: residentUuid, name: hhForm.name.trim(), relationship: hhForm.relationship, phone: hhForm.phone, email: hhForm.email, dob: hhForm.dob });
                      setHouseholdMembers(prev => [...prev, newMem]);
                      setHhForm({ name: "", relationship: "Spouse", dob: "", phone: "", email: "" });
                      setShowAddHh(false);
                      showSuccess(`Added ${newMem.name}`);
                    } catch (err) { showSuccess("Error: " + err.message); }
                  }} style={{ ...s.mBtn("primary", mobile) }}>{t("btn_save")}</button>
                </div>
              </div>
            )}
          </div>

          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("household_title")} ({householdMembers.length})</div>
            {loadingHousehold ? (
              <div style={{ textAlign: "center", padding: 24, color: T.muted }}>{t("word_loading")}</div>
            ) : householdMembers.length > 0 ? (
              <table style={s.table}>
                <thead><tr>{[t("household_full_name"), t("household_relationship"), t("household_dob"), t("profile_contact_phone"), t("profile_contact_email"), ""].map((h, i) => <th key={i} style={s.th}>{h}</th>)}</tr></thead>
                <tbody>
                  {householdMembers.map((m) => {
                    const isEditing = editingHh === m.id;
                    if (isEditing) {
                      return (
                        <tr key={m.id} style={{ background: T.accentDim }}>
                          <td style={s.td}><input value={editHhForm.name || ""} onChange={e => setEditHhForm(f => ({ ...f, name: e.target.value }))} style={{ ...s.input, padding: "4px 6px", fontSize: 13, width: "100%" }} /></td>
                          <td style={s.td}>
                            <select value={editHhForm.relationship || "Spouse"} onChange={e => setEditHhForm(f => ({ ...f, relationship: e.target.value }))} style={{ ...s.select, fontSize: 13, padding: "2px 6px" }}>
                              <option>Spouse</option><option>Partner</option><option>Child</option><option>Parent</option><option>Sibling</option><option>Roommate</option><option>Other</option>
                            </select>
                          </td>
                          <td style={s.td}><input type="date" value={editHhForm.dob || ""} onChange={e => setEditHhForm(f => ({ ...f, dob: e.target.value }))} style={{ ...s.input, padding: "4px 6px", fontSize: 13 }} /></td>
                          <td style={s.td}><input value={editHhForm.phone || ""} onChange={e => setEditHhForm(f => ({ ...f, phone: e.target.value }))} placeholder="(415) 555-0000" style={{ ...s.input, padding: "4px 6px", fontSize: 13, width: "100%" }} /></td>
                          <td style={s.td}><input value={editHhForm.email || ""} onChange={e => setEditHhForm(f => ({ ...f, email: e.target.value }))} placeholder="email@example.com" style={{ ...s.input, padding: "4px 6px", fontSize: 13, width: "100%" }} /></td>
                          <td style={s.td}>
                            <button style={{ ...s.btn("primary"), fontSize: 13, padding: "2px 8px", marginRight: 4 }} onClick={async () => {
                              try {
                                await updateHouseholdMember(m.id, editHhForm);
                                setHouseholdMembers(prev => prev.map(x => x.id === m.id ? { ...x, name: editHhForm.name, relationship: editHhForm.relationship, date_of_birth: editHhForm.dob || null, phone: editHhForm.phone || null, email: editHhForm.email || null } : x));
                                setEditingHh(null);
                                showSuccess("Updated");
                              } catch (err) { showSuccess("Error: " + err.message); }
                            }}>Save</button>
                            <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "2px 8px" }} onClick={() => setEditingHh(null)}>Cancel</button>
                          </td>
                        </tr>
                      );
                    }
                    return (
                      <tr key={m.id}>
                        <td style={s.td}><span style={{ fontWeight: 600 }}>{m.name}</span></td>
                        <td style={s.td}>{m.relationship}</td>
                        <td style={s.td}>{m.date_of_birth || "—"}</td>
                        <td style={s.td}><span style={{ fontSize: 13 }}>{m.phone || "—"}</span></td>
                        <td style={s.td}><span style={{ fontSize: 13 }}>{m.email || "—"}</span></td>
                        <td style={s.td}>
                          <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "2px 8px", marginRight: 4 }} onClick={() => {
                            setEditingHh(m.id);
                            setEditHhForm({ name: m.name, relationship: m.relationship, dob: m.date_of_birth || "", phone: m.phone || "", email: m.email || "" });
                          }}>Edit</button>
                          <button style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13, padding: "2px 8px" }} onClick={async () => {
                            if (!confirm(`Remove ${m.name} from your household?`)) return;
                            try {
                              await deleteHouseholdMember(m.id);
                              setHouseholdMembers(prev => prev.filter(x => x.id !== m.id));
                              showSuccess(`${m.name} removed`);
                            } catch (err) { showSuccess("Error: " + err.message); }
                          }}>Remove</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <EmptyState icon="👥" text="No household members on file. Use the form above to add anyone living in your unit." />
            )}
            <div style={{ marginTop: 14, padding: 12, background: T.bg, borderRadius: T.radiusSm, fontSize: 13, color: T.muted }}>
              Changes are saved immediately. The next time you complete an income certification, your updated household will be reflected automatically.
            </div>
          </div>
        </div>
      )}

      {tab === "Lease Summary" && (() => {
        const ext = LIVE_RESIDENTS_EXTENDED[rc?.id] || {};
        return (
        <div style={s.card}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("lease_unit_details")}</div>
          <DetailRow label={t("word_unit")} value={rc?.unit || "—"} />
          <DetailRow label={t("lease_bedrooms")} value={ext.bedrooms || "—"} />
          <DetailRow label={t("lease_type")} value={ext.leaseType === "month-to-month" ? t("tile_unit_mtm") : t("lease_type_fixed")} />
          <DetailRow label={t("unit_lease_start")} value={ext.leaseStart || "—"} />
          {ext.leaseType !== "month-to-month" && <DetailRow label={t("unit_lease_end")} value={ext.leaseEnd || "—"} />}
          <div style={{ marginTop: 14, fontWeight: 700, marginBottom: 10, fontSize: 14 }}>{t("lease_rent_breakdown")}</div>
          <DetailRow label={t("lease_total_rent")} value={ext.rentAmount ? `$${ext.rentAmount}` : "—"} />
          <DetailRow label={t("lease_your_portion")} value={ext.tenantPortion ? `$${ext.tenantPortion}` : "—"} accent={T.accent} />
          <DetailRow label={t("lease_hap")} value={ext.hapPayment ? `$${ext.hapPayment}` : "—"} accent={T.success} />
        </div>
        );
      })()}

      {tab === "Preferences" && (
        <div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("prefs_contact")}</div>
            <div style={{ marginBottom: 14 }}>
              <label style={s.label}>{t("prefs_preferred_channel")}</label>
              <ContactMethodPicker value={commPrefs.preferredChannel} disabled={noResident} mobile={mobile}
                hasPhone={!!myRes.phone} hasConsent={smsConsent}
                onPick={ch => savePreferredChannel(myRes, ch, setCommPrefs, showSuccess)} />
            </div>
            <div style={{ marginBottom: 14, padding: "12px 14px", background: T.bg, borderRadius: T.radiusSm, border: `1px solid ${T.border}` }}>
              <div style={{ fontWeight: 600, marginBottom: 8, fontSize: 13 }}>{t("prefs_sms_consent")}</div>
              <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
                <input type="checkbox" checked={smsConsent} disabled={noResident} onChange={async (e) => {
                  const consent = e.target.checked;
                  const prev = smsConsent;
                  setSmsConsent(consent); // optimistic
                  try {
                    await updateResidentContact(myRes._uuid, { smsConsent: consent });
                    myRes.smsConsent = consent;
                    showSuccess(consent ? t("prefs_sms_consent_recorded_long") : t("prefs_sms_consent_removed_long"));
                  } catch (err) {
                    setSmsConsent(prev); // roll back on failure
                    showSuccess("Error: " + err.message);
                  }
                }} style={{ marginTop: 3, width: 18, height: 18 }} />
                <span style={{ fontSize: 13, lineHeight: 1.5, color: T.text }}>
                  {t("prefs_sms_consent_body")}
                </span>
              </label>
            </div>
            <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 14 }}>
              <div><label style={s.label}>{t("prefs_quiet_start")}</label><input style={s.mInput(mobile)} type="time" value={commPrefs.quietHoursStart} onChange={e => setCommPrefs(prev => ({ ...prev, quietHoursStart: e.target.value }))} /></div>
              <div><label style={s.label}>{t("prefs_quiet_end")}</label><input style={s.mInput(mobile)} type="time" value={commPrefs.quietHoursEnd} onChange={e => setCommPrefs(prev => ({ ...prev, quietHoursEnd: e.target.value }))} /></div>
            </div>
            <div>
              <label style={s.label}>{t("prefs_language")}</label>
              <select style={{ ...s.select, width: "100%" }} value={commPrefs.language} onChange={e => setCommPrefs(prev => ({ ...prev, language: e.target.value }))}>
                <option value="en">{t("prefs_language_en")}</option>
                <option value="es">{t("prefs_language_es")}</option>
              </select>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Moving a resident out, in one step: end the lease, free the unit, remove
// portal access, start the move-out checklist and leave a note of what was
// owed. A future date only records the notice; the rest waits for the day.
const MOVE_OUT_STEPS = { noticeReceived: true, inspectionScheduled: false, finalWalkthrough: false, depositReview: false, keyReturn: false, unitTurnover: false };
const MOVE_IN_STEPS = { appReview: true, bgCheck: false, leaseSigning: false, keyHandoff: false, unitWalkthrough: false, utilitySetup: false, welcomePacket: false };
const dollars = (n) => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MoveOutPanel = ({ mobile, resident, deposits, users, onAddNote, onDone, onCancel }) => {
  const [date, setDate] = useState(todayPT());
  const [revoke, setRevoke] = useState(true);
  const [checklist, setChecklist] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const future = date > todayPT();
  const owed = arrearsByResident(getAdjustedLedger().filter(l => l.residentId === resident.id), [resident]).find(a => a.residentId === resident.id)?.balance || 0;
  const held = (deposits || []).filter(d => d.status === "held" || d.status === "partially_refunded").reduce((t, d) => t + (Number(d.amount) || 0) - (Number(d.refund_amount) || 0), 0);
  const depositDue = addDays(date, 21);
  const row = { display: "flex", justifyContent: "space-between", gap: 12, padding: "8px 0", borderBottom: `1px solid ${T.borderLight}`, fontSize: 14 };
  const submit = async () => {
    setBusy(true); setError("");
    try {
      const noteText = future
        ? `Notice to move out recorded. Move-out date: ${date}.`
        : `Moved out ${date}. Rent owed at move-out: ${dollars(owed)}. Deposits held: ${dollars(held)}${held > 0 ? ` (return or itemize by ${depositDue})` : ""}.${revoke && users.length ? ` Portal access removed for ${users.length} login${users.length === 1 ? "" : "s"}.` : ""}`;
      if (DESIGN_PREVIEW_ROLE) {
        // Invented data: change it in memory only.
        LIVE_RESIDENTS_EXTENDED = { ...LIVE_RESIDENTS_EXTENDED, [resident.id]: { ...(LIVE_RESIDENTS_EXTENDED[resident.id] || {}), leaseEnd: date, ...(future ? {} : { status: "inactive" }) } };
        if (!future) LIVE_RESIDENTS = LIVE_RESIDENTS.map(r => r.id === resident.id ? { ...r, status: "inactive" } : r);
      } else {
        let lease = null;
        try { lease = await fetchResidentLease(resident._uuid); } catch {}
        if (lease?.id) await updateLease(lease.id, { endDate: date });
        if (checklist) {
          try { await insertOnboardingWorkflow({ propertyId: resident.propertyId, residentId: resident.id, type: "move-out", status: "in-progress", startDate: todayPT(), targetDate: date, steps: MOVE_OUT_STEPS }); }
          catch (err) { console.warn("Move-out checklist not created:", err); }
        }
        if (!future) {
          await updateResident(resident._uuid, { status: "inactive" });
          if (revoke) for (const u of users) { try { await deleteUserProfile(u.id); } catch (err) { console.warn("Portal access not removed:", err); } }
        }
      }
      onAddNote?.(resident.id, { id: `AN-${Date.now()}`, date: todayPT(), by: "Admin", text: noteText });
      await onDone?.(future ? `Move-out date saved: ${date}. Come back on that day and click Move out to finish.` : `${resident.name} moved out. Unit ${resident.unit} is now vacant.`);
    } catch (err) { setError(err.message || "Could not record the move-out"); }
    finally { setBusy(false); }
  };
  return (
    <div style={{ ...s.card, marginBottom: 16, borderLeft: `3px solid ${T.warn}` }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <div style={{ fontWeight: 700, fontSize: 15 }}>Move out {resident.name} · Unit {resident.unit}</div>
        <button style={{ ...s.btn("ghost"), fontSize: 13 }} onClick={onCancel}>Cancel</button>
      </div>
      <div style={{ maxWidth: 260, marginBottom: 14 }}>
        <label style={s.label}>Move-out date</label>
        <input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={date} onChange={e => setDate(e.target.value || todayPT())} />
      </div>
      <div style={{ marginBottom: 14 }}>
        <div style={row}><span>Rent owed today</span><b style={{ color: owed > 0 ? T.danger : T.text }}>{dollars(owed)}</b></div>
        <div style={row}><span>Deposits held</span><b>{dollars(held)}</b></div>
        <div style={{ ...row, borderBottom: "none" }}><span>Portal logins for this household</span><b>{users.length}</b></div>
      </div>
      <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, marginBottom: 8 }}><input type="checkbox" checked={checklist} onChange={e => setChecklist(e.target.checked)} /> Start a move-out checklist (inspection, final walkthrough, deposit, keys, unit turnover)</label>
      {!future && <label style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 14, marginBottom: 8 }}><input type="checkbox" checked={revoke} onChange={e => setRevoke(e.target.checked)} /> Remove portal access so they can no longer sign in</label>}
      <div style={{ fontSize: 13, color: T.muted, margin: "10px 0 14px", lineHeight: 1.5 }}>
        {future
          ? <>This date is in the future, so this only records the notice: the lease end date is set to {date} and the checklist starts. The resident stays active and keeps being billed until you come back and complete the move-out.</>
          : <>This ends the lease on {date}, marks unit {resident.unit} vacant, stops rent from being billed, and saves a note with the rent owed and deposits held. Their history (payments, documents, messages) is kept. {held > 0 ? `California gives 21 days to return the deposit or send an itemized statement: by ${depositDue}.` : ""} You can undo this with Reactivate.</>}
      </div>
      {error && <div style={{ color: T.danger, fontSize: 13, marginBottom: 10 }}>Error: {error}</div>}
      <button disabled={busy} onClick={submit} style={{ ...s.mBtn("primary", mobile), opacity: busy ? 0.6 : 1 }}>{busy ? "Saving..." : future ? "Save move-out date" : "Complete move-out"}</button>
    </div>
  );
};

// --- ADMIN RESIDENTS ---
// One form for adding a resident, used from the Residents page and from a
// vacant unit on a property page (lockedUnit fixes the property and unit).
let PREVIEW_UNITS = null;
const loadUnits = (propertyUuid) => PREVIEW_UNITS ? Promise.resolve(PREVIEW_UNITS[propertyUuid] || []) : fetchUnits(propertyUuid);
const NewResidentForm = ({ mobile, defaultPropId, lockedUnit, onAdded, onCancel }) => {
  const blank = { firstName: "", lastName: "", unitId: lockedUnit ? (lockedUnit._uuid || lockedUnit.id) : "", phone: "", email: "", propertyId: defaultPropId, rentAmount: "", tenantPortion: "", hapPayment: "", leaseStart: "", leaseEnd: "", leaseType: "fixed", businessName: "" };
  const [form, setForm] = useState(blank);
  const [units, setUnits] = useState(lockedUnit ? [lockedUnit] : []);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.value }));
  const prop = LIVE_PROPERTIES.find(x => x.id === form.propertyId);
  useEffect(() => {
    if (lockedUnit || !prop?._uuid) return;
    loadUnits(prop._uuid).then(u => setUnits(u || [])).catch((err) => { console.error('Failed to fetch units:', err); });
  }, [prop?._uuid, lockedUnit]);
  const selUnit = units.find(u => (u._uuid || u.id) === form.unitId);
  const commercial = selUnit?.unit_type === "commercial";
  const name = `${form.firstName} ${form.lastName}`.trim();
  const ready = form.firstName.trim() && form.lastName.trim() && form.unitId && prop?._uuid && form.leaseStart && form.rentAmount !== "";
  const input = { ...s.mInput(mobile), width: "100%" };
  const submit = async () => {
    setAdding(true); setError("");
    try {
      if (DESIGN_PREVIEW_ROLE) {
        // Invented data: keep the new resident in memory only.
        const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + Math.random().toString(36).slice(2, 6);
        LIVE_RESIDENTS = [...LIVE_RESIDENTS, { id: slug, _uuid: "pv-" + slug, propertyId: form.propertyId, name, firstName: form.firstName.trim(), lastName: form.lastName.trim(), unit: selUnit?.number || "", unitId: form.unitId, unitBedrooms: selUnit?.bedrooms, unitType: selUnit?.unit_type || "apartment", phone: form.phone, email: form.email, preferredChannel: "email", status: "active", startingBalance: 0, businessName: form.businessName || "" }];
        LIVE_RESIDENTS_EXTENDED = { ...LIVE_RESIDENTS_EXTENDED, [slug]: { propertyId: form.propertyId, unit: selUnit?.number || "", leaseStart: form.leaseStart || null, leaseEnd: form.leaseEnd || null, leaseType: form.leaseType, rentAmount: parseFloat(form.rentAmount) || 0, tenantPortion: parseFloat(form.tenantPortion) || 0, hapPayment: parseFloat(form.hapPayment) || 0, bedrooms: selUnit?.bedrooms, moveIn: form.leaseStart || null, status: "active" } };
        onAdded?.(name, slug); return;
      }
      const resData = await insertResident({
        name, firstName: form.firstName.trim(), lastName: form.lastName.trim(), phone: form.phone, email: form.email,
        preferredChannel: "email", status: "active", moveInDate: form.leaseStart || null,
        businessName: form.businessName || null,
      }, prop._uuid, form.unitId);
      {
        await insertLease({
          startDate: form.leaseStart, endDate: form.leaseType === "fixed" ? (form.leaseEnd || null) : null, leaseType: form.leaseType,
          rentAmount: parseFloat(form.rentAmount) || 0,
          tenantPortion: parseFloat(form.tenantPortion) || 0,
          hapPayment: parseFloat(form.hapPayment) || 0,
        }, resData.id, form.unitId);
      }
      try { await insertOnboardingWorkflow({ propertyId: form.propertyId, residentId: resData.slug, type: "move-in", status: "in-progress", startDate: todayPT(), targetDate: form.leaseStart, steps: MOVE_IN_STEPS }); }
      catch (err) { console.warn("Move-in checklist not created:", err); }
      onAdded?.(name, resData.slug);
    } catch (err) {
      setError(err.message || "Failed to add resident");
    } finally { setAdding(false); }
  };
  return (
    <div style={{ ...s.card, marginBottom: 16 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <div style={{ fontWeight: 700, fontSize: 15 }}>{lockedUnit ? `New resident for unit ${lockedUnit.number}` : "New Resident"}{lockedUnit && prop ? <span style={{ fontWeight: 400, color: T.muted, fontSize: 13 }}> · {prop.name}</span> : null}</div>
        {onCancel && <button style={{ ...s.btn("ghost"), fontSize: 13 }} onClick={onCancel}>Cancel</button>}
      </div>
      <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
        <div><label style={s.label}>First Name *</label><input style={input} value={form.firstName} onChange={set("firstName")} placeholder="First" autoFocus={!!lockedUnit} /></div>
        <div><label style={s.label}>Last Name *</label><input style={input} value={form.lastName} onChange={set("lastName")} placeholder="Last" /></div>
        {!lockedUnit && (<>
          <div><label style={s.label}>Property *</label>
            <select style={{ ...s.mSelect(mobile), width: "100%" }} value={form.propertyId} onChange={e => setForm(f => ({ ...f, propertyId: e.target.value, unitId: "" }))}>
              {LIVE_PROPERTIES.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
          <div><label style={s.label}>Unit *</label>
            <select style={{ ...s.mSelect(mobile), width: "100%" }} value={form.unitId} onChange={set("unitId")}>
              <option value="">Select unit...</option>
              {units.map(u => <option key={u._uuid || u.id} value={u._uuid || u.id}>{u.number} {u.unit_type === "commercial" ? "(Commercial)" : `(${u.bedrooms}BR)`}</option>)}
            </select>
          </div>
        </>)}
        <div><label style={s.label}>Phone</label><input style={input} value={form.phone} onChange={set("phone")} placeholder="(415) 555-0000" /></div>
        <div><label style={s.label}>Email</label><input type="email" style={input} value={form.email} onChange={set("email")} placeholder="name@email.com" /></div>
        {commercial && <div><label style={s.label}>Business Name</label><input style={input} value={form.businessName} onChange={set("businessName")} placeholder="e.g. Bolinas Bakery" /></div>}
      </div>
      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 10, color: T.muted }}>Lease Details</div>
      <div style={{ ...s.grid("1fr 1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
        <div><label style={s.label}>Monthly Rent *</label><input type="number" step="0.01" style={input} value={form.rentAmount} onChange={set("rentAmount")} placeholder="0.00" /></div>
        <div><label style={s.label}>Tenant Portion</label><input type="number" step="0.01" style={input} value={form.tenantPortion} onChange={set("tenantPortion")} placeholder="0.00" /></div>
        <div><label style={s.label}>HAP Payment</label><input type="number" step="0.01" style={input} value={form.hapPayment} onChange={set("hapPayment")} placeholder="0.00" /></div>
        <div><label style={s.label}>Move-in / Lease Start *</label><input type="date" style={input} value={form.leaseStart} onChange={set("leaseStart")} /></div>
        <div><label style={s.label}>Lease Type</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={form.leaseType} onChange={set("leaseType")}><option value="fixed">Fixed Term</option><option value="month-to-month">Month-to-Month</option></select></div>
        {form.leaseType === "fixed" && <div><label style={s.label}>Lease End</label><input type="date" style={input} value={form.leaseEnd} onChange={set("leaseEnd")} /></div>}
      </div>
      {error && <div style={{ color: T.danger, fontSize: 13, marginBottom: 10 }}>Error: {error}</div>}
      <button disabled={!ready || adding} onClick={submit} style={{ ...s.mBtn("primary", mobile), opacity: !ready || adding ? 0.6 : 1 }}>{adding ? "Adding..." : "Add Resident"}</button>
      {!ready && <span style={{ fontSize: 13, color: T.muted, marginLeft: 10 }}>Needs first and last name, unit, monthly rent (0 is fine) and the move-in date.</span>}
    </div>
  );
};

const AdminResidents = ({ mobile, maintenance, threads, emergencyContacts, adminNotes, onAddAdminNote, selectedProperty, onResidentAdded, onDataChanged, leaseDocs: leaseDocsFromApp, sbRentLedger, pendingResidentView, onClearPendingResident, onAddThread, onAddMessage, onOpenImport }) => {
  const [selectedResident, setSelectedResident] = useState(null);
  const [tab, setTab] = useState("Overview");

  // Auto-open resident detail when navigating from property units
  useEffect(() => {
    if (pendingResidentView) {
      const res = LIVE_RESIDENTS.find(r => r.id === pendingResidentView || r._uuid === pendingResidentView);
      if (res) { setSelectedResident(res); setTab("Overview"); }
      if (onClearPendingResident) onClearPendingResident();
    }
  }, [pendingResidentView]);
  const [noteText, setNoteText] = useState("");
  const [success, showSuccess] = useSuccess();
  const [showAddForm, setShowAddForm] = useState(false);
  const defaultPropId = selectedProperty === "all" ? (LIVE_PROPERTIES[0]?.id || "") : selectedProperty;
  const [editingResident, setEditingResident] = useState(false);
  const [editResForm, setEditResForm] = useState({});
  const [msgSubject, setMsgSubject] = useState("");
  const [msgBody, setMsgBody] = useState("");
  const [msgChannel, setMsgChannel] = useState("email");
  const [payForm, setPayForm] = useState({ amount: "", method: "cash", date: todayPT(), month: monthPT(), note: "" });
  const [householdMembers, setHouseholdMembers] = useState([]);
  const [hhForm, setHhForm] = useState({ name: "", relationship: "Spouse", phone: "", email: "" });
  const [residentDocs, setResidentDocs] = useState([]);
  const [residentPayments, setResidentPayments] = useState([]);
  const [residentDeposits, setResidentDeposits] = useState([]);
  const [depositForm, setDepositForm] = useState({ depositType: "security", amount: "", method: "check", date: todayPT(), note: "" });
  const [selectedDeposit, setSelectedDeposit] = useState(null);
  const [refundForm, setRefundForm] = useState({ refundAmount: "", deductions: [], newDeduction: "", newDeductionAmt: "" });
  const [hideInactive, setHideInactive] = useState(true);
  const [movingOut, setMovingOut] = useState(false);
  const [residentUsers, setResidentUsers] = useState([]);
  const [inviteResForm, setInviteResForm] = useState({ firstName: "", lastName: "", email: "", phone: "" });
  const [invitingRes, setInvitingRes] = useState(false);


  const detailTabs = ["Overview", "Household", "Portal Access", "Lease & Docs", "Maintenance", "Payments", "Communications", "Notes"];

  // Load portal-access users for the selected resident
  const loadResidentUsers = useCallback(async (residentUuid) => {
    if (!residentUuid) { setResidentUsers([]); return; }
    try {
      const all = await fetchUserProfiles();
      setResidentUsers((all || []).filter(u => u.resident_id === residentUuid));
    } catch (err) { console.warn("fetchUserProfiles for resident failed:", err); setResidentUsers([]); }
  }, []);
  useEffect(() => { loadResidentUsers(selectedResident?._uuid); }, [selectedResident?._uuid, loadResidentUsers]);

  // Load household members, docs, and payments when resident selected (hooks before conditional returns)
  const selectedResUuid = selectedResident?._uuid || null;
  const loadResidentExtra = useCallback(async () => {
    if (!selectedResUuid) { setHouseholdMembers([]); setResidentDocs([]); setResidentPayments([]); setResidentDeposits([]); return; }
    fetchHouseholdMembers(selectedResUuid).then(setHouseholdMembers).catch(() => setHouseholdMembers([]));
    try {
      const { data: docs } = await supabase.from('lease_documents').select('*').eq('resident_id', selectedResUuid).order('uploaded_at', { ascending: false });
      setResidentDocs((docs || []).map(d => ({ id: d.id, name: d.name, type: d.type, size: d.size, uploadedAt: d.uploaded_at, uploadedBy: d.uploaded_by, storagePath: d.storage_path })));
    } catch (e) { setResidentDocs([]); }
    try {
      const { data: pays } = await supabase.from('rent_payments').select('*').eq('resident_id', selectedResUuid).order('payment_date', { ascending: false });
      setResidentPayments(pays || []);
    } catch (e) { setResidentPayments([]); }
    fetchTenantDeposits(selectedResUuid).then(setResidentDeposits).catch(() => setResidentDeposits([]));
  }, [selectedResUuid]);
  useEffect(() => { loadResidentExtra(); }, [loadResidentExtra]);

  if (selectedResident) {
    const ext = LIVE_RESIDENTS_EXTENDED[selectedResident.id] || {};
    const resMaintenance = maintenance.filter(m => m.unit === selectedResident.unit);
    const resThreads = threads.filter(t => t.participants.includes(selectedResident.id) || t.type === "broadcast");
    const resNotes = adminNotes[selectedResident.id] || [];
    const resEC = emergencyContacts[selectedResident.id] || [];

    const addNote = () => {
      if (!noteText.trim()) return;
      onAddAdminNote(selectedResident.id, { id: `AN-${Date.now()}`, date: todayPT(), by: "Admin", text: noteText.trim() });
      setNoteText("");
      showSuccess("Note added!");
    };

    return (
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 8 }}>
          <button onClick={() => { setSelectedResident(null); setTab("Overview"); }} style={{ ...s.btn("ghost") }}>&larr; Back to Directory</button>
          <button onClick={async () => {
            if (!confirm(`Remove ${selectedResident.name} and all their associated data (lease, maintenance, certifications, household members)? This cannot be undone.`)) return;
            try {
              await deleteResident(selectedResident._uuid);
              showSuccess(`${selectedResident.name} removed`);
              setSelectedResident(null);
              setTab("Overview");
              if (onDataChanged) onDataChanged();
            } catch (err) { showSuccess("Error: " + (err.message || "Failed to delete resident")); }
          }} style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13 }}>Remove Resident</button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 8 }}>
          <div style={{ width: 48, height: 48, borderRadius: "50%", background: T.accent, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 18, color: T.white }}>
            {selectedResident.name.split(" ").map(n => n[0]).join("")}
          </div>
          <div>
            <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26, marginBottom: 2 }}>{selectedResident.name}</h1>
            <p style={{ ...s.sectionSub, marginBottom: 0 }}>Unit {selectedResident.unit} — {ext.status === "inactive" ? `Moved out${ext.leaseEnd ? " " + ext.leaseEnd : ""}` : ext.leaseEnd && ext.leaseEnd >= todayPT() && ext.leaseType === "month-to-month" ? `Active Resident · moving out ${ext.leaseEnd}` : "Active Resident"}</p>
          </div>
        </div>
        <SuccessMessage message={success} />
        {movingOut && ext.status !== "inactive" && (
          <MoveOutPanel mobile={mobile} resident={selectedResident} deposits={residentDeposits} users={residentUsers} onAddNote={onAddAdminNote}
            onCancel={() => setMovingOut(false)}
            onDone={async (msg) => { setMovingOut(false); if (onDataChanged) await onDataChanged(); loadResidentUsers(selectedResident._uuid); showSuccess(msg); }} />
        )}
        <TabBar tabs={detailTabs} active={tab} onChange={setTab} mobile={mobile} />

        {tab === "Overview" && (() => {
          const [editing, setEditing] = [editingResident, setEditingResident];
          const ef = editResForm;
          return (
          <div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginBottom: 8 }}>
              <button style={s.btn(editing ? "ghost" : "primary")} onClick={() => {
                if (!editing) {
                  setEditResForm({ name: selectedResident.name, phone: selectedResident.phone || "", email: selectedResident.email || "", preferredChannel: selectedResident.preferredChannel || "email", smsConsent: selectedResident.smsConsent || false, mailingStreet: selectedResident.mailingStreet || "", mailingCity: selectedResident.mailingCity || "", mailingState: selectedResident.mailingState || "CA", mailingZip: selectedResident.mailingZip || "", rentAmount: String(ext.rentAmount || ""), tenantPortion: String(ext.tenantPortion || ""), hapPayment: String(ext.hapPayment || ""), leaseStart: ext.leaseStart || "", leaseEnd: ext.leaseEnd || "", leaseType: ext.leaseType || "fixed", businessName: selectedResident.businessName || "" });
                }
                setEditing(!editing);
              }}>{editing ? "Cancel" : "Edit Resident"}</button>
              {ext.status === "inactive" ? (
                <button style={{ ...s.btn("ghost"), color: T.success }} onClick={async () => {
                  if (!confirm(`Reactivate ${selectedResident.name}? They go back into unit ${selectedResident.unit} and rent is billed again. Portal access is not restored; send a new welcome email if they need it.`)) return;
                  try {
                    if (DESIGN_PREVIEW_ROLE) {
                      LIVE_RESIDENTS = LIVE_RESIDENTS.map(r => r.id === selectedResident.id ? { ...r, status: "active" } : r);
                      LIVE_RESIDENTS_EXTENDED = { ...LIVE_RESIDENTS_EXTENDED, [selectedResident.id]: { ...ext, status: "active" } };
                    } else {
                      await updateResident(selectedResident._uuid, { status: "active" });
                      if (onDataChanged) await onDataChanged();
                    }
                    showSuccess("Resident reactivated. Check the lease end date on this page.");
                  } catch (err) {
                    console.warn(err);
                    showSuccess("Error: " + (err.message || "Failed to update status"));
                  }
                }}>Reactivate</button>
              ) : (
                <button style={{ ...s.btn("ghost"), color: T.danger }} onClick={() => setMovingOut(v => !v)}>{movingOut ? "Cancel move-out" : "Move out"}</button>
              )}
              {selectedResident.email && (
                <button style={s.btn("ghost")} onClick={async () => {
                  if (!selectedResident.email) { showSuccess("No email address on file"); return; }
                  const resUuid = selectedResident._uuid || LIVE_RESIDENTS.find(r => r.id === selectedResident.id || r.name === selectedResident.name)?._uuid;
                  if (!resUuid) { showSuccess("Error: Could not find resident UUID. Try refreshing the page."); return; }
                  if (!confirm(`Send the welcome email to ${selectedResident.name} (${selectedResident.email})?`)) return;
                  try {
                    const result = await inviteUser(selectedResident.email, "resident", resUuid, selectedResident.name);
                    if (result?.warning) showSuccess(result.warning);
                    else showSuccess(`${result?.resent ? "Re-sent" : "Sent"} welcome email to ${selectedResident.email}.`);
                  } catch (err) {
                    showSuccess("Error: " + (err.message || "Failed to send"));
                  }
                }}>Send Welcome Email</button>
              )}
            </div>
            <div style={s.grid("1fr 1fr", mobile)}>
              <div style={s.card}>
                <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Contact Information</div>
                {editing ? (<>
                  <div style={{ marginBottom: 10 }}><label style={s.label}>Name</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={ef.name || ""} onChange={e => setEditResForm(f => ({ ...f, name: e.target.value }))} /></div>
                  {selectedResident.unitType === "commercial" && <div style={{ marginBottom: 10 }}><label style={s.label}>Business Name</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={ef.businessName || ""} onChange={e => setEditResForm(f => ({ ...f, businessName: e.target.value }))} placeholder="e.g. Bolinas Bakery" /></div>}
                  <div style={{ marginBottom: 10 }}><label style={s.label}>Phone</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={ef.phone || ""} onChange={e => setEditResForm(f => ({ ...f, phone: e.target.value }))} /></div>
                  <div style={{ marginBottom: 10 }}><label style={s.label}>Email</label><input type="email" style={{ ...s.mInput(mobile), width: "100%" }} value={ef.email || ""} onChange={e => setEditResForm(f => ({ ...f, email: e.target.value }))} /></div>
                  <div style={{ marginBottom: 10 }}><label style={s.label}>Preferred Channel</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={ef.preferredChannel || "email"} onChange={e => setEditResForm(f => ({ ...f, preferredChannel: e.target.value }))}><option value="email">Email</option><option value="sms">SMS</option><option value="both">Email + SMS</option><option value="phone">Phone</option></select></div>
                  <div style={{ marginBottom: 10, padding: "8px 12px", background: selectedResident.smsConsent ? T.successDim : T.warnDim, borderRadius: T.radiusSm, fontSize: 13, color: selectedResident.smsConsent ? T.success : T.warn }}>
                    {selectedResident.smsConsent ? "✓ SMS consent recorded by resident" : "⚠ SMS consent not yet provided by resident — resident must opt in from their portal"}
                  </div>
                  <div style={{ fontWeight: 600, fontSize: 13, marginTop: 12, marginBottom: 6, color: T.muted }}>Mailing Address</div>
                  <div style={{ marginBottom: 10 }}><label style={s.label}>Street / PO Box</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={ef.mailingStreet || ""} onChange={e => setEditResForm(f => ({ ...f, mailingStreet: e.target.value }))} placeholder="123 Main St or PO Box 456" /></div>
                  <div style={{ display: "flex", gap: 10, marginBottom: 10 }}>
                    <div style={{ flex: 2 }}><label style={s.label}>City</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={ef.mailingCity || ""} onChange={e => setEditResForm(f => ({ ...f, mailingCity: e.target.value }))} /></div>
                    <div style={{ flex: 1 }}><label style={s.label}>State</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={ef.mailingState || "CA"} onChange={e => setEditResForm(f => ({ ...f, mailingState: e.target.value }))} maxLength={2} /></div>
                    <div style={{ flex: 1 }}><label style={s.label}>Zip</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={ef.mailingZip || ""} onChange={e => setEditResForm(f => ({ ...f, mailingZip: e.target.value }))} maxLength={10} /></div>
                  </div>
                </>) : (<>
                  <DetailRow label="Phone" value={selectedResident.phone} />
                  <DetailRow label="Email" value={selectedResident.email} />
                  <DetailRow label="Preferred Channel" value={(selectedResident.preferredChannel || "email").toUpperCase()} accent={T.accent} />
                  {selectedResident.mailingAddress && <DetailRow label="Mailing Address" value={selectedResident.mailingAddress} />}
                </>)}
              </div>
              <div style={s.card}>
                <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Lease Details</div>
                {editing ? (<>
                  <div style={{ marginBottom: 10 }}><label style={s.label}>Monthly Rent</label><input type="number" step="0.01" style={{ ...s.mInput(mobile), width: "100%" }} value={ef.rentAmount || ""} onChange={e => setEditResForm(f => ({ ...f, rentAmount: e.target.value }))} /></div>
                  <div style={{ marginBottom: 10 }}><label style={s.label}>Tenant Portion</label><input type="number" step="0.01" style={{ ...s.mInput(mobile), width: "100%" }} value={ef.tenantPortion || ""} onChange={e => setEditResForm(f => ({ ...f, tenantPortion: e.target.value }))} /></div>
                  <div style={{ marginBottom: 10 }}><label style={s.label}>HAP Payment</label><input type="number" step="0.01" style={{ ...s.mInput(mobile), width: "100%" }} value={ef.hapPayment || ""} onChange={e => setEditResForm(f => ({ ...f, hapPayment: e.target.value }))} /></div>
                  <div style={{ marginBottom: 10 }}><label style={s.label}>Lease Start</label><input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={ef.leaseStart || ""} onChange={e => setEditResForm(f => ({ ...f, leaseStart: e.target.value }))} /></div>
                  <div style={{ marginBottom: 10 }}><label style={s.label}>Lease Type</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={ef.leaseType || "fixed"} onChange={e => setEditResForm(f => ({ ...f, leaseType: e.target.value }))}><option value="fixed">Fixed Term</option><option value="month-to-month">Month-to-Month</option></select></div>
                  {(ef.leaseType || "fixed") === "fixed" && <div style={{ marginBottom: 10 }}><label style={s.label}>Lease End</label><input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={ef.leaseEnd || ""} onChange={e => setEditResForm(f => ({ ...f, leaseEnd: e.target.value }))} /></div>}
                  <button style={{ ...s.mBtn("primary", mobile), marginTop: 8 }} onClick={async () => {
                    try {
                      await updateResident(selectedResident._uuid, { name: ef.name, phone: ef.phone, email: ef.email, preferredChannel: ef.preferredChannel, smsConsent: ef.smsConsent, mailingStreet: ef.mailingStreet, mailingCity: ef.mailingCity, mailingState: ef.mailingState, mailingZip: ef.mailingZip, businessName: ef.businessName || null });
                      let lease = null;
                      try { lease = await fetchResidentLease(selectedResident._uuid); } catch {}
                      if (lease) {
                        await updateLease(lease.id, { rentAmount: parseFloat(ef.rentAmount) || 0, tenantPortion: parseFloat(ef.tenantPortion) || 0, hapPayment: parseFloat(ef.hapPayment) || 0, startDate: ef.leaseStart || null, endDate: ef.leaseType === "month-to-month" ? null : (ef.leaseEnd || null), leaseType: ef.leaseType || "fixed" });
                      } else if (ef.rentAmount || ef.leaseStart) {
                        // No lease exists — create one, need unit UUID
                        const resRecord = LIVE_RESIDENTS.find(r => r._uuid === selectedResident._uuid) || selectedResident;
                        const unitUuid = resRecord?.unitId || selectedResident?.unitId || null;
                        // If no unit UUID, look it up from the resident's unit_id in Supabase
                        await insertLease({ residentId: selectedResident._uuid, unitId: unitUuid, rentAmount: parseFloat(ef.rentAmount) || 0, tenantPortion: parseFloat(ef.tenantPortion) || 0, hapPayment: parseFloat(ef.hapPayment) || 0, startDate: ef.leaseStart || todayPT(), endDate: ef.leaseType === "month-to-month" ? null : (ef.leaseEnd || null), leaseType: ef.leaseType || "fixed" });
                      }
                      // Optimistically update the visible record so the page reflects the save immediately
                      setSelectedResident(prev => prev ? {
                        ...prev,
                        name: ef.name, phone: ef.phone, email: ef.email,
                        preferredChannel: ef.preferredChannel, smsConsent: ef.smsConsent,
                        mailingStreet: ef.mailingStreet, mailingCity: ef.mailingCity, mailingState: ef.mailingState, mailingZip: ef.mailingZip,
                        mailingAddress: [ef.mailingStreet, ef.mailingCity, ef.mailingState, ef.mailingZip].filter(Boolean).join(", "),
                      } : prev);
                      showSuccess("Resident updated!");
                      setEditing(false);
                      if (onResidentAdded) {
                        await onResidentAdded();
                        // Re-pull the freshly-loaded record so derived fields (joins, lease) reflect the latest server data
                        const updated = LIVE_RESIDENTS.find(r => r._uuid === selectedResident._uuid);
                        if (updated) setSelectedResident(updated);
                      }
                    } catch (err) { showSuccess("Error: " + err.message); }
                  }}>Save Changes</button>
                </>) : (<>
                  <DetailRow label="Unit" value={ext.unit || selectedResident.unit} />
                  {selectedResident.businessName && <DetailRow label="Business Name" value={selectedResident.businessName} />}
                  {selectedResident.unitType !== "commercial" && <DetailRow label="Bedrooms" value={ext.bedrooms || "—"} />}
                  <DetailRow label="Lease Type" value={ext.leaseType === "month-to-month" ? "Month-to-Month" : "Fixed Term"} />
                  <DetailRow label="Lease Start" value={ext.leaseStart || "—"} />
                  {ext.leaseType !== "month-to-month" && <DetailRow label="Lease End" value={ext.leaseEnd || "—"} />}
                  <DetailRow label="Rent" value={ext.rentAmount ? `$${ext.rentAmount}` : "—"} />
                  <DetailRow label="Tenant Portion" value={ext.tenantPortion ? `$${ext.tenantPortion}` : "—"} accent={T.accent} />
                  <DetailRow label="HAP" value={ext.hapPayment ? `$${ext.hapPayment}` : "—"} accent={T.success} />
                </>)}
              </div>
            </div>
            {(() => {
              const resEntries = scopeToArrears(getAdjustedLedger().filter(l => l.residentId === selectedResident.id));
              if (!resEntries.length) return null;
              const curEntry = resEntries.find(l => l.month === monthPT()) || resEntries[resEntries.length - 1];
              const totalBal = Math.max(0, (selectedResident.startingBalance || 0) + resEntries.reduce((s, l) => s + l.rentDue - l.tenantPaid - l.hapReceived, 0));
              const unpaidMonths = resEntries.filter(l => (l.rentDue || 0) - (l.tenantPaid || 0) - (l.hapReceived || 0) > 0).length;
              return (
                <div style={s.card}>
                  <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Payment Status</div>
                  <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: 10 }}>
                    <StatCard label="This Month" value={`$${curEntry.rentDue?.toLocaleString() || 0}`} mobile={mobile} />
                    <StatCard label="Tenant Paid" value={`$${curEntry.tenantPaid?.toLocaleString() || 0}`} accent={T.success} mobile={mobile} />
                    <StatCard label="HAP Received" value={`$${curEntry.hapReceived?.toLocaleString() || 0}`} accent={T.info} mobile={mobile} />
                    <StatCard label="Total Owed" value={`$${totalBal.toLocaleString()}`} accent={totalBal > 0 ? T.danger : T.success} mobile={mobile} />
                    {unpaidMonths > 0 && <StatCard label="Months Behind" value={unpaidMonths} accent={T.danger} mobile={mobile} />}
                  </div>
                  <span style={s.badge(
                    totalBal === 0 ? T.successDim : unpaidMonths > 1 ? T.dangerDim : T.warnDim,
                    totalBal === 0 ? T.success : unpaidMonths > 1 ? T.danger : T.warn
                  )}>{totalBal === 0 ? "Current" : unpaidMonths > 1 ? `${unpaidMonths} Months Behind` : "Partial"}</span>
                </div>
              );
            })()}
            {resEC.length > 0 && (
              <div style={s.card}>
                <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Emergency Contacts</div>
                {resEC.map(ec => (
                  <div key={ec.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: `1px solid ${T.borderLight}` }}>
                    <div>
                      <span style={{ fontWeight: 600, marginRight: 10 }}>{ec.name}</span>
                      <span style={s.badge(T.accentDim, T.accent)}>{ec.relationship}</span>
                    </div>
                    <span style={{ fontSize: 13, textAlign: "right" }}>
                      <a href={`tel:${String(ec.phone).replace(/[^0-9+]/g, "")}`} style={{ color: T.accent, textDecoration: "none", fontWeight: 600 }}>{ec.phone}</a>
                      {ec.email && <span style={{ display: "block", color: T.muted }}>{ec.email}</span>}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
          ); })()}

        {tab === "Household" && (
          <div>
            <div style={{ ...s.card }}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Add Household Member</div>
              <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
                <div><label style={s.label}>Full Name *</label><input style={{ ...s.mInput(mobile), width: "100%" }} placeholder="e.g. Luis Santos" value={hhForm.name} onChange={e => setHhForm(f => ({ ...f, name: e.target.value }))} /></div>
                <div><label style={s.label}>Relationship</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={hhForm.relationship} onChange={e => setHhForm(f => ({ ...f, relationship: e.target.value }))}><option>Spouse</option><option>Partner</option><option>Roommate</option><option>Child</option><option>Parent</option><option>Sibling</option><option>Other</option></select></div>
                <div><label style={s.label}>Phone</label><input style={{ ...s.mInput(mobile), width: "100%" }} placeholder="(415) 555-0000" value={hhForm.phone} onChange={e => setHhForm(f => ({ ...f, phone: e.target.value }))} /></div>
                <div><label style={s.label}>Email</label><input type="email" style={{ ...s.mInput(mobile), width: "100%" }} placeholder="email@example.com" value={hhForm.email} onChange={e => setHhForm(f => ({ ...f, email: e.target.value }))} /></div>
              </div>
              <button disabled={!hhForm.name.trim()} onClick={async () => {
                try {
                  await insertHouseholdMember({ residentId: selectedResident._uuid, name: hhForm.name.trim(), relationship: hhForm.relationship, phone: hhForm.phone, email: hhForm.email });
                  showSuccess(`Added ${hhForm.name}`);
                  setHhForm({ name: "", relationship: "Spouse", phone: "", email: "" });
                  fetchHouseholdMembers(selectedResident._uuid).then(setHouseholdMembers).catch((err) => { console.error('Failed to fetch household members:', err); });
                } catch (err) { showSuccess("Error: " + err.message); }
              }} style={{ ...s.mBtn("primary", mobile) }}>Add Member</button>
            </div>
            {householdMembers.length === 0 ? <EmptyState icon="👥" text="No household members on file. Add a spouse, partner, or roommate above." /> : (
              <div style={s.card}>
                <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Household ({householdMembers.length + 1} total)</div>
                <div style={{ padding: "10px 0", borderBottom: `1px solid ${T.borderLight}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div><span style={{ fontWeight: 600 }}>{selectedResident.name}</span><span style={{ color: T.muted, fontSize: 13, marginLeft: 10 }}>Head of Household</span></div>
                </div>
                {householdMembers.map(m => (
                  <div key={m.id} style={{ padding: "10px 0", borderBottom: `1px solid ${T.borderLight}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div>
                      <span style={{ fontWeight: 600 }}>{m.name}</span>
                      <span style={{ color: T.muted, fontSize: 13, marginLeft: 10 }}>{m.relationship}</span>
                      {m.phone && <span style={{ color: T.dim, fontSize: 13, marginLeft: 14 }}>{m.phone}</span>}
                      {m.email && <span style={{ color: T.dim, fontSize: 13, marginLeft: 14 }}>{m.email}</span>}
                    </div>
                    <button style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13, padding: "2px 8px" }} onClick={async () => {
                      try {
                        await deleteHouseholdMember(m.id);
                        setHouseholdMembers(prev => prev.filter(x => x.id !== m.id));
                        showSuccess(`Removed ${m.name}`);
                      } catch (err) { showSuccess("Error: " + err.message); }
                    }}>Remove</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "Portal Access" && (() => {
          const residentUuid = selectedResident._uuid;
          return (
            <div>
              <div style={{ ...s.card }}>
                <div style={{ fontWeight: 700, marginBottom: 6, fontSize: 15 }}>Invite to Portal</div>
                <p style={{ fontSize: 13, color: T.muted, marginTop: 0, marginBottom: 14 }}>
                  Each person you invite here gets their own login but shares this unit's rent ledger, maintenance requests, lease docs, and income certification.
                </p>
                {householdMembers.length > 0 && (
                  <div style={{ marginBottom: 14, padding: 10, background: T.bg, borderRadius: T.radiusSm, border: `1px solid ${T.border}` }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: T.muted, marginBottom: 8 }}>
                      Household Members on File — click to quick-fill
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {householdMembers.map(hm => {
                        const nameParts = (hm.name || "").trim().split(/\s+/);
                        const fn = nameParts[0] || "";
                        const ln = nameParts.length > 1 ? nameParts.slice(1).join(" ") : "";
                        const alreadyInvited = residentUsers.some(p => (p.email || "").toLowerCase() === (hm.email || "").toLowerCase() && hm.email);
                        return (
                          <button key={hm.id} type="button" disabled={alreadyInvited} onClick={() => setInviteResForm({ firstName: fn, lastName: ln, email: hm.email || "", phone: hm.phone || "" })}
                            style={{
                              padding: "6px 10px", fontSize: 13, fontWeight: 600, borderRadius: T.radiusSm,
                              cursor: alreadyInvited ? "not-allowed" : "pointer",
                              background: alreadyInvited ? T.dimLight : T.surface,
                              color: alreadyInvited ? T.dim : T.text,
                              border: `1px solid ${T.border}`,
                              textAlign: "left",
                            }}
                            title={alreadyInvited ? "This person already has a portal login" : `Use ${hm.name}'s info`}
                          >
                            {hm.name} <span style={{ color: T.muted, fontWeight: 400 }}>· {hm.relationship}</span>{alreadyInvited ? <span style={{ color: T.success, marginLeft: 4 }}> ✓ invited</span> : ""}
                            {hm.phone && <div style={{ fontSize: 13, color: T.muted, fontWeight: 400 }}>{hm.phone}{hm.email ? ` · ${hm.email}` : ""}</div>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div style={{ ...s.grid("1fr 1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
                  <div>
                    <label style={s.label}>First Name *</label>
                    <input type="text" placeholder="First" value={inviteResForm.firstName} onChange={e => setInviteResForm(p => ({ ...p, firstName: e.target.value }))}
                      style={{ ...s.mInput(mobile), width: "100%" }} />
                  </div>
                  <div>
                    <label style={s.label}>Last Name *</label>
                    <input type="text" placeholder="Last" value={inviteResForm.lastName} onChange={e => setInviteResForm(p => ({ ...p, lastName: e.target.value }))}
                      style={{ ...s.mInput(mobile), width: "100%" }} />
                  </div>
                  <div>
                    <label style={s.label}>Email *</label>
                    <input type="email" placeholder="user@example.com" value={inviteResForm.email} onChange={e => setInviteResForm(p => ({ ...p, email: e.target.value }))}
                      style={{ ...s.mInput(mobile), width: "100%" }} />
                  </div>
                </div>
                <button disabled={!inviteResForm.email || !inviteResForm.firstName.trim() || !inviteResForm.lastName.trim() || invitingRes}
                  onClick={async () => {
                    setInvitingRes(true);
                    try {
                      const displayName = `${inviteResForm.firstName.trim()} ${inviteResForm.lastName.trim()}`.trim();
                      const result = await inviteUser(inviteResForm.email, "resident", residentUuid, displayName);
                      if (result?.warning) showSuccess(`${displayName} added. ${result.warning}`);
                      else showSuccess(`${result?.resent ? "Re-sent" : "Sent"} welcome email to ${inviteResForm.email}.`);
                      setInviteResForm({ firstName: "", lastName: "", email: "", phone: "" });
                      loadResidentUsers(residentUuid);
                    } catch (err) {
                      showSuccess("Error: " + (err.message || "Failed to invite"));
                    } finally { setInvitingRes(false); }
                  }}
                  style={{ ...s.mBtn("primary", mobile) }}>
                  {invitingRes ? "Inviting..." : "Send Portal Invite"}
                </button>
              </div>

              <div style={s.card}>
                <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Portal Users for This Unit ({residentUsers.length})</div>
                {residentUsers.length === 0 ? (
                  <EmptyState icon="🔑" text="No one has portal access for this unit yet. Invite someone above." />
                ) : (
                  <table style={s.table}>
                    <thead><tr>{["Name", "Email", "Status", "Actions"].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {residentUsers.map(u => (
                        <tr key={u.id}>
                          <td style={s.td}><span style={{ fontWeight: 600 }}>{u.display_name || "—"}</span></td>
                          <td style={s.td}>{u.email}</td>
                          <td style={s.td}>
                            <span style={s.badge(T.successDim, T.success)}>Active</span>
                            <span style={{ fontSize: 13, color: T.muted, marginLeft: 8 }}>
                              {u.created_at ? `Invited ${new Date(u.created_at).toLocaleDateString()}` : ""}
                            </span>
                          </td>
                          <td style={s.td}>
                            <button style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13, padding: "2px 8px" }} onClick={async () => {
                              if (!confirm(`Revoke portal access for ${u.email}? They will no longer be able to sign in.`)) return;
                              try {
                                await deleteUserProfile(u.id);
                                setResidentUsers(prev => prev.filter(p => p.id !== u.id));
                                showSuccess(`${u.email} revoked`);
                              } catch (err) { showSuccess("Error: " + err.message); }
                            }}>Revoke</button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          );
        })()}

        {tab === "Lease & Docs" && (
          <div>
            <div style={s.grid("1fr 1fr", mobile)}>
              <div style={s.card}>
                <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Lease Details</div>
                <DetailRow label="Unit" value={ext.unit || selectedResident.unit} />
                <DetailRow label="Bedrooms" value={ext.bedrooms || "—"} />
                <DetailRow label="Move-In Date" value={ext.moveIn || "—"} />
                <DetailRow label="Lease Start" value={ext.leaseStart || "—"} />
                <DetailRow label="Lease End" value={ext.leaseEnd || "—"} />
                {ext.leaseEnd && new Date(ext.leaseEnd) < new Date() && (
                  <div style={{ marginTop: 10, padding: "8px 12px", background: T.dangerDim, borderRadius: T.radiusSm, fontSize: 13, color: T.danger, fontWeight: 600 }}>Lease expired — renewal needed</div>
                )}
              </div>
              <div style={s.card}>
                <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Rent & HAP</div>
                <DetailRow label="Total Rent" value={ext.rentAmount ? `$${ext.rentAmount}/mo` : "—"} />
                <DetailRow label="Tenant Portion" value={ext.tenantPortion ? `$${ext.tenantPortion}/mo` : "—"} accent={T.accent} />
                <DetailRow label="HAP Payment" value={ext.hapPayment ? `$${ext.hapPayment}/mo` : "—"} accent={T.success} />
                {ext.rentAmount && (
                  <div style={{ marginTop: 12, padding: 10, background: T.bg, borderRadius: T.radiusSm }}>
                    <div style={{ display: "flex", gap: 4 }}>
                      <div style={{ width: `${((ext.hapPayment || 0) / ext.rentAmount) * 100}%`, height: 20, background: THEMES.light.success, borderRadius: "4px 0 0 4px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, color: T.white, fontWeight: 600 }}>HAP</div>
                      <div style={{ width: `${((ext.tenantPortion || 0) / ext.rentAmount) * 100}%`, height: 20, background: THEMES.light.accent, borderRadius: "0 4px 4px 0", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, color: T.white, fontWeight: 600 }}>Tenant</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div style={s.card}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>Documents</div>
                <label style={{ ...s.btn("primary"), fontSize: 13, cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 6 }}>
                  Upload Document
                  <input type="file" accept=".pdf,.doc,.docx,.jpg,.png" style={{ display: "none" }} onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file || !selectedResident._uuid) return;
                    try {
                      const storagePath = await uploadLeaseFile(file, selectedResident.slug || selectedResident.id);
                      const url = storagePath ? getLeaseFileUrl(storagePath) : null;
                      await insertLeaseDocument({ name: file.name, type: "other", size: file.size, storagePath: storagePath }, selectedResident._uuid);
                      showSuccess(`Uploaded ${file.name}`);
                      await loadResidentExtra(); // refresh docs locally
                    } catch (err) { showSuccess("Error: " + err.message); }
                    e.target.value = "";
                  }} />
                </label>
              </div>
              {(() => {
                const docs = residentDocs;
                if (docs.length === 0) return <EmptyState icon="📄" text="No documents on file. Upload a document above." />;
                return (
                  <table style={s.table}>
                    <thead><tr>{["Document", "Type", "Uploaded", "Size", ""].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {docs.map(d => (
                        <tr key={d.id}>
                          <td style={s.td}><span style={{ fontWeight: 600 }}>{d.name}</span></td>
                          <td style={s.td}><span style={s.badge(T.infoDim, T.info)}>{LEASE_DOC_TYPES[d.type] || d.type}</span></td>
                          <td style={s.td}>{new Date(d.uploadedAt).toLocaleDateString()}</td>
                          <td style={s.td}>{d.size ? `${Math.round(d.size / 1024)} KB` : "—"}</td>
                          <td style={s.td}>
                            <div style={{ display: "flex", gap: 4 }}>
                              <button style={s.btn("ghost")} onClick={async () => {
                                if (d.storagePath) {
                                  try {
                                    const url = await getLeaseFileUrl(d.storagePath);
                                    if (url) window.open(url, "_blank");
                                    else showSuccess("File not found in storage");
                                  } catch (err) { showSuccess("Error opening file"); }
                                } else { showSuccess("No file stored — metadata only"); }
                              }}>View</button>
                              <button style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13 }} onClick={async () => {
                                try { await deleteLeaseDocument(d.id); showSuccess("Deleted"); await loadResidentExtra(); } catch (err) { showSuccess("Error: " + err.message); }
                              }}>Delete</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                );
              })()}
            </div>
          </div>
        )}

        {tab === "Maintenance" && (
          <div>
            {resMaintenance.length === 0 ? <EmptyState icon="🔧" text="No maintenance requests for this unit" /> : resMaintenance.map(m => (
              <div key={m.id} style={s.card}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <div><span style={{ fontWeight: 700, marginRight: 10 }}>{m.id}</span><span style={{ color: T.muted }}>{m.category}</span></div>
                  <div style={{ display: "flex", gap: 8 }}><Badge status={m.priority} type="priority" /><Badge status={m.status} /></div>
                </div>
                <div style={{ fontSize: 14, marginBottom: 6 }}>{m.description}</div>
                <div style={{ display: "flex", gap: 20, fontSize: 13, color: T.muted }}>
                  <span>Submitted: {m.submitted}</span>
                  {m.assignedTo && <span>Assigned: {m.assignedTo}</span>}
                </div>
                {(Array.isArray(m.notes) ? m.notes : []).length > 0 && (
                  <div style={{ marginTop: 10, padding: 10, background: T.bg, borderRadius: T.radiusSm }}>
                    {(Array.isArray(m.notes) ? m.notes : []).map((n, i) => <div key={i} style={{ fontSize: 13, marginBottom: 4 }}><span style={{ fontWeight: 600 }}>{n.by}</span> ({n.date}): {n.text}</div>)}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {tab === "Payments" && (() => {
          const resEntriesAll = getAdjustedLedger().filter(l => l.residentId === selectedResident.id);
          const resEntries = scopeToArrears(resEntriesAll);
          const trackedFrom = getArrearsStart();
          const rentHistory = [...resEntriesAll].sort((a, b) => String(b.month).localeCompare(String(a.month)));
          const sb = selectedResident.startingBalance || 0;
          const totalBalance = Math.max(0, sb + resEntries.reduce((s, l) => s + l.rentDue - l.tenantPaid - l.hapReceived, 0));
          const unpaidMonths = resEntries.filter(l => (l.rentDue || 0) - (l.tenantPaid || 0) - (l.hapReceived || 0) > 0).length;
          const curEntry = resEntries.find(l => l.month === monthPT()) || resEntries[resEntries.length - 1];
          return (
          <div>
            {curEntry && (
              <div style={{ ...s.card, marginBottom: 16 }}>
                <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Current Balance</div>
                <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap" }}>
                  <StatCard label="This Month" value={`$${curEntry.rentDue?.toLocaleString() || 0}`} mobile={mobile} />
                  <StatCard label="Tenant Paid" value={`$${curEntry.tenantPaid?.toLocaleString() || 0}`} accent={T.success} mobile={mobile} />
                  <StatCard label="HAP Received" value={`$${curEntry.hapReceived?.toLocaleString() || 0}`} accent={T.info} mobile={mobile} />
                  {sb > 0 && <StatCard label="Prior Balance" value={`$${sb.toLocaleString()}`} accent={T.warn} mobile={mobile} />}
                  <StatCard label="Total Owed" value={`$${totalBalance.toLocaleString()}`} accent={totalBalance > 0 ? T.danger : T.success} mobile={mobile} />
                  {unpaidMonths > 0 && <StatCard label="Months Behind" value={unpaidMonths} accent={T.danger} mobile={mobile} />}
                </div>
              </div>
            )}
            <div style={{ ...s.card, marginBottom: 16, borderLeft: `3px solid ${T.warn}` }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>Starting Balance</div>
                  <div style={{ fontSize: 13, color: T.muted }}>Amount owed from before HomeBase</div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 14 }}>$</span>
                  <input type="number" min="0" step="0.01" placeholder="0.00"
                    defaultValue={sb || ""}
                    id={`starting-bal-${selectedResident.id}`}
                    style={{ ...s.mInput(mobile), width: 120, fontSize: 13 }} />
                  <button style={{ ...s.btn("primary"), fontSize: 13, padding: "6px 14px" }} onClick={async () => {
                    const input = document.getElementById(`starting-bal-${selectedResident.id}`);
                    const val = parseFloat(input?.value) || 0;
                    try {
                      await updateResident(selectedResident._uuid, { startingBalance: val });
                      setSelectedResident(prev => prev ? { ...prev, startingBalance: val } : prev);
                      showSuccess(`Starting balance set to $${val.toFixed(2)}`);
                      if (onResidentAdded) await onResidentAdded();
                    } catch (err) { showSuccess("Error: " + err.message); }
                  }}>Save</button>
                </div>
              </div>
            </div>
            <div style={{ ...s.card, borderLeft: `3px solid ${T.success}` }}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Record Payment</div>
              {(() => {
                const [pAmt, setPAmt] = [payForm?.amount || "", (v) => setPayForm(f => ({ ...f, amount: v }))];
                return (
                <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
                  <div><label style={s.label}>Amount ($)</label><input type="number" min="0" step="0.01" placeholder="0.00" value={payForm.amount} onChange={e => setPayForm(f => ({ ...f, amount: e.target.value }))} style={{ ...s.mInput(mobile), width: "100%" }} /></div>
                  <div><label style={s.label}>Method</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={payForm.method} onChange={e => setPayForm(f => ({ ...f, method: e.target.value }))}><option value="cash">Cash</option><option value="check">Check</option><option value="money_order">Money Order</option></select></div>
                  <div><label style={s.label}>Date Received</label><input type="date" value={payForm.date} onChange={e => setPayForm(f => ({ ...f, date: e.target.value, month: (!f.month || f.month === f.date?.slice(0, 7)) ? e.target.value.slice(0, 7) : f.month }))} style={{ ...s.mInput(mobile), width: "100%" }} /></div>
                  <div><label style={s.label}>Applies To</label><input type="month" value={payForm.month || payForm.date?.slice(0, 7) || ""} onChange={e => setPayForm(f => ({ ...f, month: e.target.value }))} style={{ ...s.mInput(mobile), width: "100%" }} /><div style={{ fontSize: 13, color: T.muted, marginTop: 4 }}>Billing month this covers</div></div>
                </div>
                );
              })()}
              <div style={{ marginBottom: 14 }}><label style={s.label}>Note</label><input type="text" placeholder="e.g. Check #1234" value={payForm.note} onChange={e => setPayForm(f => ({ ...f, note: e.target.value }))} style={{ ...s.mInput(mobile), width: "100%" }} /></div>
              <button disabled={!payForm.amount} onClick={async () => {
                const amt = parseFloat(payForm.amount);
                if (!amt || !selectedResident._uuid) return;
                try {
                  await recordPayment({ residentSlug: selectedResident.id, amount: amt, method: payForm.method, paymentDate: payForm.date, month: payForm.month || payForm.date?.slice(0, 7), note: payForm.note });
                  showSuccess(`Recorded $${amt.toFixed(2)} ${payForm.method} payment`);
                  setPayForm({ residentId: "", amount: "", method: "cash", payType: "rent", date: todayPT(), month: monthPT(), note: "" });
                  loadResidentExtra(); // refresh payments locally
                  if (onDataChanged) onDataChanged();
                } catch (err) { showSuccess("Error: " + err.message); }
              }} style={{ ...s.mBtn("primary", mobile) }}>Record Payment</button>
            </div>
            {residentPayments.length > 0 && (
              <div style={s.card}>
                <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Payment History ({residentPayments.length})</div>
                <SortableTable mobile={mobile} keyField="id" columns={[
                  { key: "payment_date", label: "Date", render: v => v || "—" },
                  { key: "amount", label: "Amount", render: v => <span style={{ fontWeight: 600, color: T.success }}>${parseFloat(v).toFixed(2)}</span>, sortValue: r => parseFloat(r.amount) },
                  { key: "method", label: "Method", render: v => <span style={s.badge(T.accentDim, T.accent)}>{(v || "").replace("_", " ")}</span>, filterOptions: ["cash", "check", "money_order", "hap"] },
                  { key: "month", label: "Period", render: v => v || "—" },
                  { key: "note", label: "Note", render: v => v || "—", filterable: false },
                  { key: "recorded_by", label: "Recorded By", filterable: false },
                ]} data={residentPayments} />
              </div>
            )}

            {rentHistory.length > 0 && (
              <div style={s.card}>
                <div style={{ fontWeight: 700, marginBottom: 4, fontSize: 15 }}>Rent History ({rentHistory.length} months)</div>
                <div style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>
                  Every month since the lease started. Payments were first recorded in {trackedFrom}; earlier months are listed for completeness but have no records, so they are not counted as missed.
                </div>
                <SortableTable mobile={mobile} keyField="_key" columns={[
                  { key: "month", label: "Month" },
                  { key: "rentDue", label: "Rent Due", render: v => `$${(v || 0).toLocaleString()}` },
                  { key: "_paid", label: "Paid", filterable: false, sortValue: r => (r.tenantPaid || 0) + (r.hapReceived || 0),
                    render: (_, r) => {
                      if (r.month < trackedFrom) return <span style={{ color: T.dim }}>—</span>;
                      const paid = (r.tenantPaid || 0) + (r.hapReceived || 0);
                      return <span style={{ color: paid > 0 ? T.success : T.dim, fontWeight: paid > 0 ? 600 : 400 }}>${paid.toLocaleString()}</span>;
                    } },
                  { key: "_diff", label: "Short / Over", filterable: false, sortValue: r => (r.rentDue || 0) - (r.tenantPaid || 0) - (r.hapReceived || 0),
                    render: (_, r) => {
                      if (r.month < trackedFrom) return <span style={{ color: T.dim }}>—</span>;
                      const d = (r.rentDue || 0) - (r.tenantPaid || 0) - (r.hapReceived || 0);
                      if (d > 0) return <span style={{ color: T.danger, fontWeight: 700 }}>${d.toLocaleString()}</span>;
                      if (d < 0) return <span style={{ color: T.success, fontWeight: 600 }}>+${Math.abs(d).toLocaleString()}</span>;
                      return <span style={{ color: T.dim }}>—</span>;
                    } },
                  { key: "_state", label: "Status",
                    filterOptions: ["No records", "Due", "Paid", "Paid +extra", "Partial", "Missed"],
                    filterValue: r => rentMonthState(r, trackedFrom),
                    render: (_, r) => {
                      const st = rentMonthState(r, trackedFrom);
                      const c = { "No records": [T.dimLight, T.muted], "Due": [T.infoDim, T.info], "Paid": [T.successDim, T.success], "Paid +extra": [T.successDim, T.success], "Partial": [T.warnDim, T.warn], "Missed": [T.dangerDim, T.danger] }[st];
                      return <span style={s.badge(c[0], c[1])}>{st}</span>;
                    } },
                ]} data={rentHistory} />
              </div>
            )}

            {/* ── Tenant Deposits ── */}
            <div style={{ ...s.card, marginTop: 16 }}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Record Deposit</div>
              <div style={{ ...s.grid("1fr 1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
                <div><label style={s.label}>Type</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={depositForm.depositType} onChange={e => setDepositForm(f => ({ ...f, depositType: e.target.value }))}><option value="security">Security Deposit</option><option value="pet">Pet Deposit</option><option value="key">Key Deposit</option><option value="other">Other</option></select></div>
                <div><label style={s.label}>Amount ($)</label><input type="number" min="0" step="0.01" placeholder="0.00" value={depositForm.amount} onChange={e => setDepositForm(f => ({ ...f, amount: e.target.value }))} style={{ ...s.mInput(mobile), width: "100%" }} /></div>
                <div><label style={s.label}>Method</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={depositForm.method} onChange={e => setDepositForm(f => ({ ...f, method: e.target.value }))}><option value="cash">Cash</option><option value="check">Check</option><option value="money_order">Money Order</option><option value="ach">ACH</option></select></div>
              </div>
              <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
                <div><label style={s.label}>Date Collected</label><input type="date" value={depositForm.date} onChange={e => setDepositForm(f => ({ ...f, date: e.target.value }))} style={{ ...s.mInput(mobile), width: "100%" }} /></div>
                <div><label style={s.label}>Note</label><input type="text" placeholder="e.g. Check #5678" value={depositForm.note} onChange={e => setDepositForm(f => ({ ...f, note: e.target.value }))} style={{ ...s.mInput(mobile), width: "100%" }} /></div>
              </div>
              <button disabled={!depositForm.amount} onClick={async () => {
                const amt = parseFloat(depositForm.amount);
                if (!amt || !selectedResident._uuid) return;
                try {
                  const propUuid = LIVE_PROPERTIES.find(p => p.id === selectedResident.propertyId)?._uuid;
                  await insertTenantDeposit({ residentId: selectedResident._uuid, propertyId: propUuid, depositType: depositForm.depositType, amount: amt, dateCollected: depositForm.date, method: depositForm.method, note: depositForm.note });
                  showSuccess(`Recorded $${amt.toFixed(2)} ${depositForm.depositType} deposit`);
                  setDepositForm({ depositType: "security", amount: "", method: "check", date: todayPT(), note: "" });
                  fetchTenantDeposits(selectedResident._uuid).then(setResidentDeposits).catch(() => {}); fetchAllDeposits().then(d => { LIVE_DEPOSITS = d; }).catch(() => {});
                } catch (err) { showSuccess("Error: " + err.message); }
              }} style={{ ...s.mBtn("primary", mobile) }}>Record Deposit</button>
            </div>

            {residentDeposits.length > 0 && (
              <div style={s.card}>
                <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Deposit History ({residentDeposits.length})</div>
                {residentDeposits.map(dep => {
                  const typeLabels = { security: "Security", pet: "Pet", key: "Key", other: "Other" };
                  const statusColors = { held: T.info, partially_refunded: T.warn, refunded: T.success, applied: T.danger };
                  const deductions = Array.isArray(dep.deductions) ? dep.deductions : [];
                  const totalDeductions = deductions.reduce((sum, d) => sum + (parseFloat(d.amount) || 0), 0);
                  return (
                    <div key={dep.id} style={{ padding: "12px 0", borderBottom: `1px solid ${T.borderLight}` }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                          <span style={{ fontWeight: 600 }}>{typeLabels[dep.deposit_type] || dep.deposit_type} Deposit</span>
                          <span style={{ fontWeight: 700, color: T.success }}>${parseFloat(dep.amount).toFixed(2)}</span>
                          <span style={s.badge((statusColors[dep.status] || T.info) + "22", statusColors[dep.status] || T.info)}>{(dep.status || "held").replace("_", " ")}</span>
                        </div>
                        <div style={{ display: "flex", gap: 8 }}>
                          {dep.status === "held" && <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => { setSelectedDeposit(dep); setRefundForm({ refundAmount: String(dep.amount), deductions: deductions, newDeduction: "", newDeductionAmt: "" }); }}>Process Return</button>}
                          <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px", color: T.danger }} onClick={async () => { if (confirm("Delete this deposit record?")) { try { await deleteTenantDeposit(dep.id); setResidentDeposits(prev => prev.filter(d => d.id !== dep.id)); LIVE_DEPOSITS = LIVE_DEPOSITS.filter(d => d.id !== dep.id); showSuccess("Deposit deleted"); } catch (err) { showSuccess("Error: " + err.message); } } }}>Delete</button>
                        </div>
                      </div>
                      <div style={{ fontSize: 13, color: T.muted }}>
                        Collected {dep.date_collected} via {dep.method}{dep.note ? ` · ${dep.note}` : ""}
                        {dep.status !== "held" && dep.refund_amount > 0 && <> · Refunded ${parseFloat(dep.refund_amount).toFixed(2)} on {dep.refund_date}</>}
                        {totalDeductions > 0 && <> · Deductions: ${totalDeductions.toFixed(2)}</>}
                      </div>
                      {deductions.length > 0 && (
                        <div style={{ marginTop: 6, paddingLeft: 12 }}>
                          {deductions.map((d, i) => <div key={i} style={{ fontSize: 13, color: T.dim }}>— {d.description}: ${parseFloat(d.amount).toFixed(2)}</div>)}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Deposit refund/return modal */}
            {selectedDeposit && (
              <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,0.5)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={() => setSelectedDeposit(null)}>
                <div style={{ ...s.card, maxWidth: 520, width: "100%", maxHeight: "90vh", overflowY: "auto" }} onClick={e => e.stopPropagation()}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
                    <h2 style={{ margin: 0, fontSize: 18 }}>Process Deposit Return</h2>
                    <button style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer", color: T.text }} onClick={() => setSelectedDeposit(null)}>×</button>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 16, fontSize: 14 }}>
                    <div><span style={{ color: T.dim }}>Type:</span> <strong>{({ security: "Security", pet: "Pet", key: "Key", other: "Other" })[selectedDeposit.deposit_type] || selectedDeposit.deposit_type}</strong></div>
                    <div><span style={{ color: T.dim }}>Amount:</span> <strong>${parseFloat(selectedDeposit.amount).toFixed(2)}</strong></div>
                    <div><span style={{ color: T.dim }}>Collected:</span> <strong>{selectedDeposit.date_collected}</strong></div>
                  </div>

                  <div style={{ borderTop: `1px solid ${T.border}`, paddingTop: 16, marginBottom: 16 }}>
                    <div style={{ fontWeight: 700, marginBottom: 12, fontSize: 15 }}>Deductions</div>
                    {refundForm.deductions.map((d, i) => (
                      <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", borderBottom: `1px solid ${T.borderLight}` }}>
                        <span style={{ fontSize: 13 }}>{d.description}</span>
                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                          <span style={{ fontSize: 13, fontWeight: 600, color: T.danger }}>${parseFloat(d.amount).toFixed(2)}</span>
                          <button style={{ background: "none", border: "none", fontSize: 14, cursor: "pointer", color: T.danger }} onClick={() => setRefundForm(f => ({ ...f, deductions: f.deductions.filter((_, j) => j !== i) }))}>×</button>
                        </div>
                      </div>
                    ))}
                    <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                      <input type="text" placeholder="Description (e.g. Wall damage)" value={refundForm.newDeduction} onChange={e => setRefundForm(f => ({ ...f, newDeduction: e.target.value }))} style={{ ...s.mInput(mobile), flex: 1 }} />
                      <input type="number" min="0" step="0.01" placeholder="$" value={refundForm.newDeductionAmt} onChange={e => setRefundForm(f => ({ ...f, newDeductionAmt: e.target.value }))} style={{ ...s.mInput(mobile), width: 80 }} />
                      <button disabled={!refundForm.newDeduction || !refundForm.newDeductionAmt} style={s.btn("ghost")} onClick={() => {
                        setRefundForm(f => ({
                          ...f,
                          deductions: [...f.deductions, { description: f.newDeduction, amount: parseFloat(f.newDeductionAmt) || 0 }],
                          newDeduction: "", newDeductionAmt: "",
                        }));
                      }}>Add</button>
                    </div>
                  </div>

                  {(() => {
                    const totalDeductions = refundForm.deductions.reduce((sum, d) => sum + (parseFloat(d.amount) || 0), 0);
                    const depositAmt = parseFloat(selectedDeposit.amount) || 0;
                    const refundAmt = Math.max(0, depositAmt - totalDeductions);
                    return (
                      <div style={{ background: T.cardBg, border: `1px solid ${T.border}`, borderRadius: T.radiusSm, padding: 14, marginBottom: 16 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, marginBottom: 6 }}>
                          <span>Original deposit:</span><strong>${depositAmt.toFixed(2)}</strong>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, marginBottom: 6, color: T.danger }}>
                          <span>Total deductions:</span><strong>−${totalDeductions.toFixed(2)}</strong>
                        </div>
                        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 16, fontWeight: 700, borderTop: `1px solid ${T.border}`, paddingTop: 8 }}>
                          <span>Refund amount:</span><span style={{ color: T.success }}>${refundAmt.toFixed(2)}</span>
                        </div>
                      </div>
                    );
                  })()}

                  <div style={{ display: "flex", gap: 10 }}>
                    <button style={s.btn()} onClick={async () => {
                      const totalDeductions = refundForm.deductions.reduce((sum, d) => sum + (parseFloat(d.amount) || 0), 0);
                      const depositAmt = parseFloat(selectedDeposit.amount) || 0;
                      const refundAmt = Math.max(0, depositAmt - totalDeductions);
                      const status = refundAmt === 0 ? "applied" : refundAmt < depositAmt ? "partially_refunded" : "refunded";
                      try {
                        await updateTenantDeposit(selectedDeposit.id, {
                          status,
                          refundAmount: refundAmt,
                          refundDate: todayPT(),
                          deductions: refundForm.deductions,
                        });
                        showSuccess(`Deposit ${status.replace("_", " ")} — $${refundAmt.toFixed(2)} refunded`);
                        setSelectedDeposit(null);
                        fetchTenantDeposits(selectedResident._uuid).then(setResidentDeposits).catch(() => {}); fetchAllDeposits().then(d => { LIVE_DEPOSITS = d; }).catch(() => {});
                      } catch (err) { showSuccess("Error: " + err.message); }
                    }}>Process Return</button>
                    <button style={s.btn("ghost")} onClick={() => setSelectedDeposit(null)}>Cancel</button>
                  </div>
                </div>
              </div>
            )}
          </div>
          );
        })()}

        {tab === "Communications" && (
          <div>
            <div style={{ ...s.card, marginBottom: 16 }}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Send Message to {selectedResident.name.split(" ")[0]}</div>
              <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
                {[{ id: "email", label: "Email" }, { id: "sms", label: "SMS" }, { id: "both", label: "+Both" }].map(ch => (
                  <button key={ch.id} onClick={() => setMsgChannel(ch.id)} style={{ ...s.btn(msgChannel === ch.id ? "primary" : "ghost"), fontSize: 13 }}>{ch.label}</button>
                ))}
              </div>
              {(msgChannel) !== "sms" && (
                <div style={{ marginBottom: 14 }}><label style={s.label}>Subject</label><input type="text" placeholder="e.g. Lease renewal reminder" value={msgSubject} onChange={e => setMsgSubject(e.target.value)} style={{ ...s.mInput(mobile), width: "100%" }} /></div>
              )}
              <div style={{ marginBottom: 14 }}><label style={s.label}>{(msgChannel) === "sms" ? "SMS Message (160 chars)" : "Message"}</label><textarea placeholder="Type your message..." value={msgBody} onChange={e => setMsgBody(e.target.value)} style={{ ...s.mInput(mobile), width: "100%", minHeight: (msgChannel) === "sms" ? 60 : 80, resize: "vertical" }} />
                {(msgChannel) === "sms" && <div style={{ fontSize: 13, color: msgBody.length > 160 ? T.danger : T.dim, marginTop: 4 }}>{msgBody.length}/160</div>}
              </div>
              <button disabled={!msgBody.trim() || ((msgChannel) !== "sms" && !msgSubject.trim())} onClick={async () => {
                const channel = msgChannel;
                try {
                  // Create thread first so we can include threadCode in emails
                  const threadId = `THR-${Date.now()}`;
                  const now = new Date().toISOString();
                  if (onAddThread) await onAddThread({
                    id: threadId, participants: [selectedResident.id], subject: msgSubject || `${channel.toUpperCase()} to ${selectedResident.name}`,
                    lastMessage: msgBody.slice(0, 100), lastDate: now, unread: 0, channel: channel === "both" ? "multi" : channel, type: "direct",
                  });
                  if (onAddMessage) await onAddMessage({
                    id: `MSG-${Date.now()}`, threadId, from: "admin", body: msgBody, date: now, status: "delivered",
                  });
                  if (channel === "email" && selectedResident.email) {
                    await sendNotification("custom", { to: selectedResident.email, subject: msgSubject, body: msgBody, threadCode: threadId });
                  } else if (channel === "sms" && selectedResident.phone) {
                    const result = await sendSMS(selectedResident.phone, msgBody);
                    if (!result?.success) throw new Error(result?.error || "SMS failed");
                  } else if (channel === "both") {
                    await sendBoth({ email: selectedResident.email, phone: selectedResident.phone, subject: msgSubject, emailBody: msgBody, smsBody: msgBody, threadCode: threadId });
                  } else {
                    throw new Error(channel === "sms" ? "No phone number on file" : "No email on file");
                  }
                  showSuccess(`${channel === "both" ? "Email + SMS" : channel === "sms" ? "SMS" : "Email"} sent to ${selectedResident.name}`);
                  setMsgSubject(""); setMsgBody("");
                } catch (err) { showSuccess("Error: " + err.message); }
              }} style={{ ...s.mBtn("primary", mobile) }}>Send {(msgChannel) === "both" ? "Email + SMS" : (msgChannel) === "sms" ? "SMS" : "Email"}</button>
              {msgChannel !== "email" && !selectedResident.phone && <div style={{ color: T.warn, fontSize: 13, marginTop: 8 }}>⚠ No phone number on file for this resident</div>}
              {msgChannel !== "email" && selectedResident.phone && !selectedResident.smsConsent && <div style={{ color: T.warn, fontSize: 13, marginTop: 8 }}>⚠ SMS consent not recorded. Go to Edit Resident → Preferred Channel to record opt-in.</div>}
              {(msgChannel) !== "sms" && !selectedResident.email && <div style={{ color: T.warn, fontSize: 13, marginTop: 8 }}>⚠ No email on file for this resident</div>}
            </div>
            {resThreads.length === 0 ? <EmptyState icon="💬" text="No communication threads yet" /> : resThreads.sort((a, b) => new Date(b.lastDate) - new Date(a.lastDate)).map(t => (
              <div key={t.id} style={s.card}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontWeight: 700, fontSize: 14 }}>{t.subject}</span>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <span style={s.badge(T.accentDim, T.accent)}>{t.channel}</span>
                    {t.type === "broadcast" && <span style={s.badge(T.infoDim, T.info)}>Broadcast</span>}
                    {t.unread > 0 && <span style={{ width: 8, height: 8, borderRadius: "50%", background: T.accent }} />}
                  </div>
                </div>
                <div style={{ fontSize: 13, color: T.muted, marginBottom: 4 }}>{t.lastMessage}</div>
                <div style={{ fontSize: 13, color: T.dim }}>{new Date(t.lastDate).toLocaleDateString()}</div>
              </div>
            ))}
          </div>
        )}

        {tab === "Notes" && (
          <div>
            <div style={{ ...s.card, borderColor: T.accent }}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Add Note</div>
              <textarea style={{ ...s.mInput(mobile), minHeight: 80, resize: "vertical", marginBottom: 14 }} placeholder="Add an internal note about this resident..." value={noteText} onChange={e => setNoteText(e.target.value)} />
              <button style={s.btn()} onClick={addNote}>Add Note</button>
            </div>
            {resNotes.length === 0 ? <EmptyState icon="📝" text="No notes for this resident" /> : resNotes.slice().reverse().map(n => (
              <div key={n.id} style={s.card}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>{n.by}</span>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <span style={{ color: T.dim, fontSize: 13 }}>{n.date}</span>
                    <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "2px 8px", color: T.danger }} onClick={() => {
                      onAddAdminNote(selectedResident.id, resNotes.filter(x => x.id !== n.id), true);
                      showSuccess("Note deleted");
                    }}>Delete</button>
                  </div>
                </div>
                <div style={{ fontSize: 13, lineHeight: 1.5 }}>{n.text}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4, flexWrap: "wrap", gap: 8 }}>
        <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26, marginBottom: 0 }}>Primary Residents</h1>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setShowAddForm(v => !v)} style={{ ...s.btn(showAddForm ? "ghost" : "primary"), fontSize: 13 }}>
            {showAddForm ? "Cancel" : "Add Resident"}
          </button>
          {onOpenImport && <button onClick={onOpenImport} style={{ ...s.btn("ghost"), fontSize: 13 }}>Import</button>}
          <ExportButton mobile={mobile} onClick={() => generateCSV(
          [{ label: "Name", key: "name" }, { label: "Unit", key: "unit" }, { label: "BR", key: "bedrooms" }, { label: "Rent", key: "rentAmount" }, { label: "Lease Start", key: "leaseStart" }, { label: "Lease End", key: "leaseEnd" }, { label: "Phone", key: "phone" }, { label: "Email", key: "email" }],
          filterByProperty(LIVE_RESIDENTS, selectedProperty).map(r => ({ ...r, ...(LIVE_RESIDENTS_EXTENDED[r.id] || {}) })), "residents"
        )} />
        </div>
      </div>
      <p style={{ ...s.sectionSub, marginTop: 4 }}>Click a row to see household members, lease details, and portal access.</p>
      {showAddForm && (
        <NewResidentForm mobile={mobile} defaultPropId={defaultPropId}
          onAdded={(name) => { showSuccess(`Added ${name}`); setShowAddForm(false); if (onResidentAdded) onResidentAdded(); }} />
      )}
      {(() => {
        const allRes = filterByProperty(LIVE_RESIDENTS, selectedProperty).map(r => ({ ...r, ...(LIVE_RESIDENTS_EXTENDED[r.id] || {}) }));
        const fr = hideInactive ? allRes.filter(r => (r.status || "active") !== "inactive") : allRes;
        const inactiveCount = allRes.length - allRes.filter(r => (r.status || "active") !== "inactive").length;
        const propLabel = selectedProperty === "all" ? "All Properties" : getProperty(selectedProperty).name;
        return (<>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <p style={{ ...s.sectionSub, marginBottom: 0 }}>{propLabel} — {fr.length} Residents{hideInactive && inactiveCount > 0 ? ` (${inactiveCount} inactive hidden)` : ""}</p>
        {inactiveCount > 0 && <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => setHideInactive(h => !h)}>{hideInactive ? `Show ${inactiveCount} Inactive` : "Hide Inactive"}</button>}
      </div>
      <SuccessMessage message={success} />
      <SortableTable
        mobile={mobile}
        columns={[
          { key: "name", label: "Name", render: (v, row) => <div><span style={{ fontWeight: 600 }}>{v}</span>{row.businessName ? <div style={{ fontSize: 13, color: T.muted }}>{row.businessName}</div> : null}</div> },
          ...(selectedProperty === "all" ? [{ key: "propertyId", label: "Property", render: v => getProperty(v)?.name || v, filterOptions: [...new Set(LIVE_RESIDENTS.map(r => getProperty(r.propertyId)?.name).filter(Boolean))], filterValue: row => getProperty(row.propertyId)?.name || "" }] : []),
          { key: "unit", label: "Unit" },
          { key: "bedrooms", label: "BR", render: (v, row) => row.unitType === "commercial" ? "—" : (v ? `${v}BR` : "—") },
          { key: "rentAmount", label: "Rent", render: v => v ? `$${v.toLocaleString()}` : "—" },
          { key: "_portal", label: "Portal", sortable: false,
            filterOptions: ["Can sign in", "No access"],
            filterValue: row => LIVE_USER_PROFILES.some(u => u.resident_id === row._uuid) ? "Can sign in" : "No access",
            render: (_, row) => {
              // A resident with no user_profiles row authenticates fine and is
              // then dropped back to the sign-in page. That has to be visible
              // here, before they try, rather than after they complain.
              const has = LIVE_USER_PROFILES.some(u => u.resident_id === row._uuid);
              return has
                ? <span style={s.badge(T.successDim, T.success)}>Can sign in</span>
                : <span style={s.badge(T.warnDim, T.warn)}>No access</span>;
            } },
          { key: "_deposit", label: "Deposit", sortable: false, filterable: false, render: (_, row) => {
            const deps = LIVE_DEPOSITS.filter(d => d.resident_id === row._uuid);
            if (!deps.length) return <span style={{ color: T.dim }}>—</span>;
            const held = deps.filter(d => d.status === "held");
            const total = held.reduce((s, d) => s + parseFloat(d.amount), 0);
            if (total > 0) return <span style={{ color: T.success, fontWeight: 600 }}>${total.toLocaleString()}</span>;
            return <span style={s.badge(T.successDim, T.success)}>Returned</span>;
          }},
          { key: "leaseEnd", label: "Lease End", render: v => {
            if (!v) return "—";
            const exp = new Date(v) < new Date();
            const soon = !exp && new Date(v) < new Date(Date.now() + 90 * 86400000);
            return <span style={{ fontWeight: exp || soon ? 600 : 400, color: exp ? T.danger : soon ? T.warn : T.text }}>{v}{exp ? " !" : ""}</span>;
          }},
          { key: "_status", label: "Status", sortable: false, filterable: false, render: (_, row) => {
            const s2 = row.status || "active";
            return <span style={s.badge(s2 === "active" ? T.successDim : T.dimLight, s2 === "active" ? T.success : T.muted)}>{s2.charAt(0).toUpperCase() + s2.slice(1)}</span>;
          }},
        ]}
        data={fr}
        keyField="id"
        onRowClick={(row) => { setSelectedResident(row); setTab("Overview"); }}
      />
      </>); })()}
    </div>
  );
};

// --- PROPERTY DETAILS (Admin) ---
const PropertyCard = ({ p, mobile, onSelect, maintenance = [] }) => {
  const residents = LIVE_RESIDENTS.filter(r => r.propertyId === p.id);
  const maint = maintenance.filter(m => m.propertyId === p.id);
  const openMaint = maint.filter(m => MAINT_OPEN(m)).length;
  const ledgerAll = getAdjustedLedger().filter(r => r.propertyId === p.id);
  const cur = monthPT();
  const ledger = ledgerAll.filter(r => r.month === cur);
  const rentRoll = ledger.length > 0
    ? ledger.reduce((s, r) => s + r.rentDue, 0)
    : residents.reduce((s, r) => s + ((LIVE_RESIDENTS_EXTENDED[r.id] || {}).rentAmount || 0), 0);
  const collected = ledger.reduce((s, r) => s + r.tenantPaid + r.hapReceived, 0);
  const collRate = rentRoll ? Math.round((collected / rentRoll) * 100) : 0;
  const occupancy = p.totalUnits > 0 ? Math.round((residents.length / p.totalUnits) * 100) : 0;
  return (
    <div style={{ ...s.card, cursor: onSelect ? "pointer" : undefined }} onClick={onSelect}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 16 }}>{p.name}</div>
          <div style={{ fontSize: 13, color: T.muted }}>{p.address}</div>
        </div>
        <span style={s.badge(T.accentDim, T.accent)}>{p.type}</span>
      </div>
      <div style={{ display: "flex", gap: mobile ? 8 : 12, flexWrap: "wrap", marginBottom: 12 }}>
        {[
          { label: "Units", value: p.totalUnits, color: T.text },
          { label: "Residents", value: residents.length, color: T.text },
          { label: "Occupancy", value: `${occupancy}%`, color: occupancy >= 90 ? T.success : T.warn },
          { label: "Open W/O", value: openMaint, color: openMaint > 0 ? T.warn : T.success },
        ].map(stat => (
          <div key={stat.label} style={{ flex: 1, minWidth: 70, padding: "12px 10px", background: T.bg, borderRadius: T.radiusSm, textAlign: "center" }}>
            <div style={{ fontSize: 20, fontWeight: 600, letterSpacing: "-0.01em", fontVariantNumeric: "tabular-nums", color: stat.color, lineHeight: 1.1 }}>{stat.value}</div>
            <div style={{ fontSize: 13, color: T.muted, marginTop: 3 }}>{stat.label}</div>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderTop: `1px solid ${T.borderLight}` }}>
        <div style={{ fontSize: 13, color: T.muted }}>Rent Roll: <span style={{ fontWeight: 600, color: T.text }}>${rentRoll.toLocaleString()}/mo</span></div>
        <div style={{ fontSize: 13, color: T.muted }}>Collection: <span style={{ fontWeight: 600, color: collRate >= 95 ? T.success : collRate >= 80 ? T.warn : T.danger }}>{collRate}%</span></div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
        <div style={{ fontSize: 13, color: T.dim }}>Manager: {p.manager}</div>
        {onSelect && <span style={{ fontSize: 13, color: T.accent, fontWeight: 600 }}>View Details →</span>}
      </div>
    </div>
  );
};

const PropertySingleView = ({ p, mobile }) => (
  <>
    <div style={s.grid("1fr 1fr", mobile)}>
      <div style={s.card}>
        <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Physical Data</div>
        <DetailRow label="Building Type" value={p.type} />
        <DetailRow label="Year Built" value={p.yearBuilt} />
        <DetailRow label="Last Renovation" value={p.lastRenovation || "—"} />
        <DetailRow label="Total Units" value={p.totalUnits} />
        <DetailRow label="Total Building SF" value={`${p.totalSF.toLocaleString()} sq ft`} />
        <DetailRow label="Common Area SF" value={`${p.commonAreaSF.toLocaleString()} sq ft`} />
        <DetailRow label="Lot Size" value={p.lotSize} />
        <DetailRow label="ADA-Accessible Units" value={p.adaUnits} />
      </div>
      <div style={s.card}>
        <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Unit Breakdown</div>
        {Object.entries(p.unitBreakdown).map(([type, count]) => (
          <DetailRow key={type} label={type} value={`${count} units`} />
        ))}
        <div style={{ marginTop: 16, padding: 12, background: T.bg, borderRadius: T.radiusSm, textAlign: "center" }}>
          <div style={{ display: "flex", justifyContent: "center", gap: 4, marginBottom: 8 }}>
            {Object.entries(p.unitBreakdown).map(([type, count]) => (
              <div key={type} style={{ width: `${(count / p.totalUnits) * 200}px`, height: 24, background: type === "1BR" ? T.accent : type === "2BR" ? T.success : type === "3BR" ? T.warn : T.info, borderRadius: 4, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 600, color: T.white }}>{count}</div>
            ))}
          </div>
          <div style={{ fontSize: 13, color: T.dim }}>Unit distribution</div>
        </div>
      </div>
    </div>
    <div style={s.card}>
      <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Property Management</div>
      <DetailRow label="Manager" value={p.manager} />
      <DetailRow label="Phone" value={p.managerPhone} />
      <DetailRow label="Email" value={p.managerEmail} />
      <DetailRow label="Office Hours" value={p.officeHours} />
    </div>
    <div style={s.card}>
      <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Property Documents & Plans</div>
      <table style={s.table}>
        <thead><tr>{["Document", "Type", "Uploaded", ""].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
        <tbody>
          {(p.documents || []).map((d, i) => (
            <tr key={i}>
              <td style={s.td}><span style={{ fontWeight: 600 }}>{d.name}</span></td>
              <td style={s.td}><span style={s.badge(T.infoDim, T.info)}>{d.type}</span></td>
              <td style={s.td}>{d.uploaded}</td>
              <td style={s.td}><button style={s.btn("ghost")}>View</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </>
);

const PropertyDetails = ({ leaseDocs, setLeaseDocs, mobile, selectedProperty, onSelectProperty, onDataRefresh, settings, maintenance = [], unitInspections = [], threads = [], setPage, onOpenMaintenance }) => {
  const isAll = !selectedProperty || selectedProperty === "all";
  const totalUnits = LIVE_PROPERTIES.reduce((s, p) => s + p.totalUnits, 0);
  const totalResidents = LIVE_RESIDENTS.length;
  const totalSF = LIVE_PROPERTIES.reduce((s, p) => s + p.totalSF, 0);
  const [showAddProp, setShowAddProp] = useState(false);
  const [propForm, setPropForm] = useState({ name: "", street: "", city: "", state: "CA", zip: "", type: "" });
  const [newUnits, setNewUnits] = useState([{ number: "", bedrooms: "1", unitType: "apartment" }]);
  const [creatingProp, setCreatingProp] = useState(false);
  const [propSuccess, showPropSuccess] = useSuccess();
  const [showAddUnit, setShowAddUnit] = useState(false);
  const [unitForm, setUnitForm] = useState({ number: "", bedrooms: "1", bathrooms: "1", sqft: "", amiSetAside: "", unitType: "apartment", isRv: false, rvInfo: {} });
  const [unitSuccess, showUnitSuccess] = useSuccess();
  const [unitList, setUnitList] = useState([]);
  const [editingUnit, setEditingUnit] = useState(null);
  const [editUnitForm, setEditUnitForm] = useState({});
  const [qrUnit, setQrUnit] = useState(null);
  const [showEditProp, setShowEditProp] = useState(false);
  const [editPropForm, setEditPropForm] = useState({});
  const [propDocs, setPropDocs] = useState([]);
  const [docForm, setDocForm] = useState({ docType: "plan", name: "", notes: "", file: null });
  const [showAddDoc, setShowAddDoc] = useState(false);
  const [docUploading, setDocUploading] = useState(false);
  const [detailsTab, setDetailsTab] = useState("Overview");
  const [unitDetailModal, setUnitDetailModal] = useState(null); // { unit, tab, editing?: bool }
  const [propTab, setPropTab] = useState("units");
  const [addResUnit, setAddResUnit] = useState(null);
  const [movedIn, setMovedIn] = useState(null);
  const resFormTop = useRef(null);
  useEffect(() => { if (addResUnit) resFormTop.current?.scrollIntoView?.({ block: "center", behavior: "smooth" }); }, [addResUnit]);

  // Load units for selected property (must be before early return to satisfy hooks rules)
  const p = !isAll ? getProperty(selectedProperty) : null;
  useEffect(() => {
    setPropTab("units"); setAddResUnit(null); setShowAddUnit(false);
    if (p?._uuid) loadUnits(p._uuid).then(setUnitList).catch((err) => { console.error('Failed to fetch units:', err); });
    if (p?._uuid && !PREVIEW_UNITS) fetchPropertyDocuments(p._uuid).then(setPropDocs).catch(() => {});
  }, [p?._uuid]);

  if (isAll) {
    return (
      <div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
          <div>
            <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>Property Portfolio</h1>
            <p style={s.sectionSub}>BCLT — {LIVE_PROPERTIES.length} Properties · {totalUnits} Units</p>
          </div>
          <button onClick={() => setShowAddProp(v => !v)} style={{ ...s.btn(showAddProp ? "ghost" : "primary"), fontSize: 13 }}>
            {showAddProp ? "Cancel" : "Add Property"}
          </button>
        </div>
        {showAddProp && (() => {
          const input = { ...s.mInput(mobile), width: "100%" };
          const setP = (k) => (e) => setPropForm(f => ({ ...f, [k]: e.target.value }));
          const setU = (i, k, v) => setNewUnits(list => list.map((u, j) => j === i ? { ...u, [k]: v } : u));
          const named = newUnits.filter(u => u.number.trim());
          const create = async () => {
            const numbers = named.map(u => u.number.trim().toLowerCase());
            if (new Set(numbers).size !== numbers.length) { showPropSuccess("Error: two units have the same number"); return; }
            setCreatingProp(true);
            try {
              const fields = { name: propForm.name.trim(), street: propForm.street || "", city: propForm.city || "", state: propForm.state || "CA", zip: propForm.zip || "", type: propForm.type || "", totalUnits: named.length, totalSF: 0 };
              const unitFields = named.map(u => ({ number: u.number.trim(), bedrooms: parseInt(u.bedrooms) || 1, bathrooms: 1, sqft: 0, unitType: u.unitType, is_rv: u.unitType === "rv", amiSetAside: null }));
              let created;
              if (DESIGN_PREVIEW_ROLE) {
                // Invented data: keep the new property in memory only.
                const slug = fields.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + Math.random().toString(36).slice(2, 6);
                created = { ...fields, id: slug, _uuid: "pv-" + slug, address: [fields.street, fields.city, fields.state, fields.zip].filter(Boolean).join(", "), documents: [], appliances: [], finishes: [] };
                LIVE_PROPERTIES = [...LIVE_PROPERTIES, created];
                PREVIEW_UNITS[created._uuid] = unitFields.map(u => ({ id: `pv-${slug}-${u.number}`, _uuid: `pv-${slug}-${u.number}`, number: u.number, bedrooms: u.bedrooms, bathrooms: 1, sqft: 0, ami_set_aside: null, unit_type: u.unitType, is_rv: u.is_rv }));
              } else {
                created = await insertProperty(fields);
                for (const u of unitFields) await insertUnit(u, created._uuid);
                if (onDataRefresh) await onDataRefresh();
              }
              setPropForm({ name: "", street: "", city: "", state: "CA", zip: "", type: "" });
              setNewUnits([{ number: "", bedrooms: "1", unitType: "apartment" }]);
              setShowAddProp(false);
              onSelectProperty?.(created.id, "property");
            } catch (err) { showPropSuccess("Error: " + err.message); }
            finally { setCreatingProp(false); }
          };
          return (
          <div style={{ ...s.card, marginBottom: 16 }}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>New property</div>
            <SuccessMessage message={propSuccess} />
            <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 18 }}>
              <div><label style={s.label}>Property Name *</label><input style={input} value={propForm.name} onChange={setP("name")} placeholder="e.g. Wharf Road Apartments" autoFocus /></div>
              <div><label style={s.label}>Street Address</label><input style={input} value={propForm.street || ""} onChange={setP("street")} placeholder="123 Main St" /></div>
              <div><label style={s.label}>City</label><input style={input} value={propForm.city || ""} onChange={setP("city")} placeholder="Bolinas" /></div>
              <div style={{ display: "flex", gap: 10 }}>
                <div style={{ flex: 1 }}><label style={s.label}>State</label><input style={input} value={propForm.state ?? "CA"} onChange={setP("state")} placeholder="CA" maxLength={2} /></div>
                <div style={{ flex: 1 }}><label style={s.label}>Zip</label><input style={input} value={propForm.zip || ""} onChange={setP("zip")} placeholder="94924" maxLength={10} /></div>
              </div>
              <div><label style={s.label}>Type</label><input style={input} value={propForm.type || ""} onChange={setP("type")} placeholder="e.g. Garden-Style Apartments" /></div>
            </div>
            <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 2 }}>Units</div>
            <div style={{ fontSize: 13, color: T.muted, marginBottom: 10 }}>List the units now, or leave this blank and add them later. Residents are added to a unit on the next screen.</div>
            {newUnits.map((u, i) => (
              <div key={i} style={{ display: "flex", gap: 10, alignItems: "flex-end", marginBottom: 8, flexWrap: "wrap" }}>
                <div style={{ flex: "1 1 140px" }}>{i === 0 && <label style={s.label}>Unit number</label>}<input style={input} value={u.number} onChange={e => setU(i, "number", e.target.value)} placeholder="e.g. A or 101" /></div>
                <div style={{ flex: "1 1 160px" }}>{i === 0 && <label style={s.label}>Type</label>}
                  <select style={{ ...s.mSelect(mobile), width: "100%" }} value={u.unitType} onChange={e => setU(i, "unitType", e.target.value)}>
                    <option value="apartment">Apartment</option><option value="house">House</option><option value="sro">SRO</option><option value="rv">RV</option><option value="commercial">Commercial Space</option>
                  </select>
                </div>
                <div style={{ flex: "0 0 110px" }}>{i === 0 && <label style={s.label}>Bedrooms</label>}<input type="number" min="0" style={input} value={u.bedrooms} onChange={e => setU(i, "bedrooms", e.target.value)} /></div>
                <button style={{ ...s.btn("ghost"), fontSize: 13, visibility: newUnits.length > 1 ? "visible" : "hidden" }} onClick={() => setNewUnits(list => list.filter((_, j) => j !== i))}>Remove</button>
              </div>
            ))}
            <button style={{ ...s.btn("ghost"), fontSize: 13, marginBottom: 18 }} onClick={() => setNewUnits(list => [...list, { number: "", bedrooms: list[list.length - 1]?.bedrooms || "1", unitType: list[list.length - 1]?.unitType || "apartment" }])}>+ Add another unit</button>
            <div>
              <button disabled={!propForm.name.trim() || creatingProp} onClick={create} style={{ ...s.mBtn("primary", mobile), opacity: !propForm.name.trim() || creatingProp ? 0.6 : 1 }}>
                {creatingProp ? "Creating..." : named.length ? `Create property with ${named.length} unit${named.length === 1 ? "" : "s"}` : "Create property"}
              </button>
            </div>
          </div>
          );
        })()}
        <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: 20 }}>
          <StatCard label="Properties" value={LIVE_PROPERTIES.length} mobile={mobile} />
          <StatCard label="Total Units" value={totalUnits} accent={T.accent} mobile={mobile} />
          <StatCard label="Total Residents" value={totalResidents} accent={T.info} mobile={mobile} />
        </div>
        {LIVE_PROPERTIES.length === 0 && <EmptyState icon="🏘️" text="No properties yet. Click Add Property above to get started." />}
        {LIVE_PROPERTIES.map(p => <PropertyCard key={p.id} p={p} mobile={mobile} maintenance={maintenance} onSelect={() => onSelectProperty?.(p.id, "property")} />)}
      </div>
    );
  }

  if (!p) return <EmptyState icon="🏘️" text="Property not found" />;
  // A resident who has moved out (inactive) no longer occupies their unit.
  const propResidents = LIVE_RESIDENTS.filter(r => r.propertyId === selectedProperty && (r.status || "active") !== "inactive");
  const openMaint = maintenance.filter(m => m.propertyId === selectedProperty && MAINT_OPEN(m));
  const openMaintCount = openMaint.length;
  const occupiedCount = unitList.filter(u => propResidents.some(r => r.unit === u.number)).length;

  // Financials roll-up for this property
  const propLedger = getAdjustedLedger().filter(l => l.propertyId === selectedProperty);
  const currentMonth = monthPT();
  const currentMonthLedger = propLedger.filter(l => l.month === currentMonth);
  // Fallback: if no current-month entries exist, use the most recent month per resident
  const ledgerForRollup = currentMonthLedger.length > 0
    ? currentMonthLedger
    : Object.values(propLedger.reduce((acc, l) => {
        if (!acc[l.residentId] || acc[l.residentId].month < l.month) acc[l.residentId] = l;
        return acc;
      }, {}));
  const monthlyRent = ledgerForRollup.reduce((s, l) => s + (l.rentDue || 0), 0);
  const collected = ledgerForRollup.reduce((s, l) => s + (l.tenantPaid || 0) + (l.hapReceived || 0), 0);
  const tenantCollected = ledgerForRollup.reduce((s, l) => s + (l.tenantPaid || 0), 0);
  const hapCollected = ledgerForRollup.reduce((s, l) => s + (l.hapReceived || 0), 0);
  const propArrearsList = arrearsByResident(propLedger, propResidents);
  const outstanding = propArrearsList.reduce((s, a) => s + a.balance, 0);
  const collectionRate = monthlyRent > 0 ? Math.round((collected / monthlyRent) * 100) : 0;
  const topDelinquent = propArrearsList
    .filter(l => l.balance > 0)
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 5)
    .map(l => ({ ...l, resident: LIVE_RESIDENTS.find(r => r.id === l.residentId) }));

  return (
    <div>
      {onSelectProperty && <button onClick={() => onSelectProperty("all", "property")} style={{ ...s.btn("ghost"), marginBottom: 12, fontSize: 13 }}>← All Properties</button>}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
        <div>
          <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>{p.name}</h1>
          <p style={s.sectionSub}>{p.address} · {unitList.length} unit{unitList.length === 1 ? "" : "s"} · {occupiedCount} occupied · {unitList.length - occupiedCount} vacant</p>
        </div>
      </div>
      <TabBar mobile={mobile} active={propTab} onChange={setPropTab} tabs={[
        { id: "units", label: "Units and residents" },
        { id: "maintenance", label: openMaintCount ? `Maintenance (${openMaintCount})` : "Maintenance" },
        { id: "messages", label: "Messages" },
        { id: "money", label: "Money" },
        { id: "details", label: "Details" },
      ]} />
      {propTab === "units" && (<>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <div style={{ fontSize: 13, color: T.muted }}>Click a unit to see its details. Click a name to open the resident.</div>
          <button style={{ ...s.btn(showAddUnit ? "ghost" : "primary"), fontSize: 13 }} onClick={() => { setShowAddUnit(v => !v); setAddResUnit(null); }}>{showAddUnit ? "Done adding units" : "Add unit"}</button>
        </div>
      {showAddUnit && (
        <div style={{ ...s.card, marginBottom: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Add Unit to {p.name}</div>
          <SuccessMessage message={unitSuccess} />
          <div style={{ ...s.grid("1fr 1fr 1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
            <div><label style={s.label}>Unit Number *</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={unitForm.number} onChange={e => setUnitForm(u => ({ ...u, number: e.target.value }))} placeholder="e.g. A-101" autoFocus /></div>
            <div><label style={s.label}>Bedrooms</label><input type="number" min="0" style={{ ...s.mInput(mobile), width: "100%" }} value={unitForm.bedrooms} onChange={e => setUnitForm(u => ({ ...u, bedrooms: e.target.value }))} /></div>
            <div><label style={s.label}>Bathrooms</label><input type="number" min="0" style={{ ...s.mInput(mobile), width: "100%" }} value={unitForm.bathrooms} onChange={e => setUnitForm(u => ({ ...u, bathrooms: e.target.value }))} /></div>
            <div><label style={s.label}>Sqft</label><input type="number" style={{ ...s.mInput(mobile), width: "100%" }} value={unitForm.sqft} onChange={e => setUnitForm(u => ({ ...u, sqft: e.target.value }))} /></div>
            <div><label style={s.label}>AMI Set-Aside</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={unitForm.amiSetAside || ""} onChange={e => setUnitForm(u => ({ ...u, amiSetAside: e.target.value }))}>
                <option value="">Not set</option>
                {["30%", "40%", "50%", "60%", "70%", "80%", "100%", "120%", "Market"].map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
          </div>
          <div style={{ marginBottom: 14, maxWidth: 300 }}>
            <label style={s.label}>Type</label>
            <select style={{ ...s.mSelect(mobile), width: "100%" }} value={unitForm.unitType} onChange={e => setUnitForm(u => ({ ...u, unitType: e.target.value, isRv: e.target.value === "rv", rvInfo: e.target.value === "rv" ? u.rvInfo : {} }))}>
              <option value="apartment">Apartment</option>
              <option value="house">House</option>
              <option value="sro">SRO</option>
              <option value="rv">RV</option>
              <option value="commercial">Commercial Space</option>
            </select>
          </div>
          {unitForm.unitType === "rv" && (
            <div style={{ background: T.cardBg, border: `1px solid ${T.border}`, borderRadius: T.radiusSm, padding: 14, marginBottom: 14 }}>
              <div style={{ fontWeight: 600, marginBottom: 10, fontSize: 13, color: T.accent }}>RV Information</div>
              <div style={{ ...s.grid("1fr 1fr 1fr 1fr", mobile), gap: 14 }}>
                {(settings.rvFields || []).map(f => (
                  <div key={f.key}>
                    <label style={s.label}>{f.label}</label>
                    {f.type === "select" ? (
                      <select style={{ ...s.mSelect(mobile), width: "100%" }} value={unitForm.rvInfo[f.key] || ""} onChange={e => setUnitForm(u => ({ ...u, rvInfo: { ...u.rvInfo, [f.key]: e.target.value } }))}>
                        <option value="">Select...</option>
                        {(f.options || []).map(o => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : (
                      <input style={{ ...s.mInput(mobile), width: "100%" }} placeholder={f.placeholder || ""} value={unitForm.rvInfo[f.key] || ""} onChange={e => setUnitForm(u => ({ ...u, rvInfo: { ...u.rvInfo, [f.key]: e.target.value } }))} />
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          <button disabled={!unitForm.number.trim()} onClick={async () => {
            try {
              const previewUnit = DESIGN_PREVIEW_ROLE ? { id: `pv-${p.id}-${unitForm.number}`, _uuid: `pv-${p.id}-${unitForm.number}`, number: unitForm.number.trim(), bedrooms: parseInt(unitForm.bedrooms) || 1, bathrooms: parseInt(unitForm.bathrooms) || 1, sqft: parseInt(unitForm.sqft) || 0, ami_set_aside: unitForm.amiSetAside || null, unit_type: unitForm.unitType || "apartment", is_rv: unitForm.unitType === "rv" } : null;
              if (previewUnit) PREVIEW_UNITS[p._uuid] = [...(PREVIEW_UNITS[p._uuid] || []), previewUnit];
              const newUnit = previewUnit || await insertUnit({ ...unitForm, bedrooms: parseInt(unitForm.bedrooms) || 1, bathrooms: parseInt(unitForm.bathrooms) || 1, sqft: parseInt(unitForm.sqft) || 0, is_rv: unitForm.unitType === "rv", rv_info: unitForm.unitType === "rv" ? unitForm.rvInfo : null, amiSetAside: unitForm.amiSetAside || null, unitType: unitForm.unitType || "apartment" }, p._uuid);
              showUnitSuccess(`Unit ${unitForm.number} added. It is in the list below; add another or click Done.`);
              setUnitList(prev => [...prev, newUnit]);
              // Update property total_units count in global state so sidebar reflects it
              const propIdx = LIVE_PROPERTIES.findIndex(x => x._uuid === p._uuid);
              if (propIdx >= 0) LIVE_PROPERTIES[propIdx] = { ...LIVE_PROPERTIES[propIdx], totalUnits: (LIVE_PROPERTIES[propIdx].totalUnits || 0) + 1 };
              setUnitForm({ number: "", bedrooms: "1", bathrooms: "1", sqft: "", amiSetAside: "", unitType: "apartment", isRv: false, rvInfo: {} });
              if (onDataRefresh) onDataRefresh();
            } catch (err) { showUnitSuccess("Error: " + err.message); }
          }} style={{ ...s.mBtn("primary", mobile), opacity: unitForm.number.trim() ? 1 : 0.5, cursor: unitForm.number.trim() ? "pointer" : "not-allowed" }}>Save unit</button>
          {!unitForm.number.trim() && <span style={{ fontSize: 13, color: T.muted, marginLeft: 10 }}>Enter a unit number to save.</span>}
        </div>
      )}
      <div ref={resFormTop} />
      {movedIn && (
        <div style={{ ...s.card, marginBottom: 16, borderLeft: `3px solid ${T.success}` }}>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>{movedIn.name} added to unit {movedIn.unit}</div>
          <div style={{ fontSize: 14, color: T.muted, marginBottom: 10 }}>The lease is recorded and a move-in checklist has been started. Still to do, all on the resident's page:</div>
          <ol style={{ margin: "0 0 14px 18px", padding: 0, fontSize: 14, lineHeight: 1.7 }}>
            <li>Send the welcome email so they can sign in to the portal (Overview)</li>
            <li>Record the security deposit (Payments)</li>
            <li>Upload the signed lease (Lease &amp; Docs)</li>
            <li>Add spouse, children and other household members (Household)</li>
            <li>Do the move-in walkthrough and hand over keys (Move-ins &amp; Move-outs in the menu)</li>
          </ol>
          <button style={s.btn()} onClick={() => { const slug = movedIn.slug; setMovedIn(null); onSelectProperty?.(selectedProperty, "residents", slug); }}>Open {movedIn.name}</button>
          <button style={{ ...s.btn("ghost"), marginLeft: 8 }} onClick={() => setMovedIn(null)}>Done</button>
        </div>
      )}
      {addResUnit && (
        <NewResidentForm mobile={mobile} defaultPropId={selectedProperty} lockedUnit={addResUnit}
          onCancel={() => setAddResUnit(null)}
          onAdded={(name, slug) => { setMovedIn({ name, slug, unit: addResUnit.number }); setAddResUnit(null); if (onDataRefresh) onDataRefresh(); }} />
      )}
      {/* Always show unit list section */}
      <div style={{ ...s.card, marginBottom: 16 }}>
        {!showAddUnit && <SuccessMessage message={unitSuccess} />}
      {unitList.length > 0 ? (
        <>
          <table style={s.table}>
            <thead><tr>{["Unit", "Resident", "Needs attention", ""].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
            <tbody>
              {unitList.map(u => {
                const uid = u._uuid || u.id;
                const unitResident = propResidents.find(r => r.unit === u.number);
                const openUnit = () => setUnitDetailModal({ unit: u, tab: "Overview" });
                const t = u.unit_type || (u.is_rv ? "rv" : "apartment");
                const typeLabel = { apartment: `${u.bedrooms}BR`, house: `${u.bedrooms}BR house`, sro: "SRO", rv: "RV", commercial: "Commercial" }[t] || t;
                const unitMaint = openMaint.filter(m => m.unit === u.number);
                const urgent = unitMaint.some(m => /critical|urgent|emergency/i.test(m.priority || ""));
                const arrears = unitResident ? propArrearsList.find(a => a.residentId === unitResident.id && a.balance > 0) : null;
                return (
                  <tr key={uid}
                    onClick={openUnit}
                    style={{ cursor: "pointer" }}
                    onMouseEnter={e => { e.currentTarget.style.background = T.surfaceHover; }}
                    onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}>
                    <td style={{ ...s.td, whiteSpace: "nowrap" }}><span style={{ fontWeight: 700 }}>{u.number}</span> <span style={{ color: T.dim, fontSize: 13, marginLeft: 6 }}>{typeLabel}</span></td>
                    <td style={{ ...s.td, whiteSpace: "nowrap" }}>{unitResident ? (
                      <button style={{ background: "none", border: "none", padding: 0, fontFamily: "inherit", fontSize: "inherit", fontWeight: 600, color: T.accent, cursor: "pointer" }} onClick={e => {
                        e.stopPropagation();
                        if (onSelectProperty) onSelectProperty(selectedProperty, "residents", unitResident.id);
                      }}>{unitResident.name}</button>
                    ) : <span style={{ color: T.dim, fontSize: 13 }}>Vacant</span>}</td>
                    <td style={s.td}>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        {unitMaint.length > 0 && <span style={s.badge(urgent ? T.dangerDim : T.warnDim, urgent ? T.danger : T.warn)}>{unitMaint.length} open request{unitMaint.length > 1 ? "s" : ""}</span>}
                        {arrears && <span style={s.badge(T.dimLight, T.muted)}>Rent {arrears.monthsBehind} month{arrears.monthsBehind === 1 ? "" : "s"} behind</span>}
                        {unitMaint.length === 0 && !arrears && <span style={{ color: T.dim, fontSize: 13 }}>—</span>}
                      </div>
                    </td>
                    <td style={{ ...s.td, textAlign: "right", whiteSpace: "nowrap" }} onClick={e => e.stopPropagation()}>
                      <div style={{ display: "flex", gap: 4, alignItems: "center", justifyContent: "flex-end" }}>
                        {!unitResident && <button style={{ ...s.btn(), fontSize: 13, padding: "4px 10px" }} onClick={() => { setAddResUnit(u); setShowAddUnit(false); }}>Add resident</button>}
                        <button title="QR code for maintenance requests" style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 8px" }} onClick={() => setQrUnit(qrUnit === u.number ? null : u.number)}>QR code</button>
                        {!unitResident && <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 8px", color: T.danger }} onClick={async () => {
                          if (!confirm(`Delete unit ${u.number}?`)) return;
                          try {
                            if (DESIGN_PREVIEW_ROLE) PREVIEW_UNITS[p._uuid] = (PREVIEW_UNITS[p._uuid] || []).filter(x => x._uuid !== uid);
                            else await deleteUnit(uid);
                            setUnitList(prev => prev.filter(x => (x._uuid || x.id) !== uid));
                            const propIdx = LIVE_PROPERTIES.findIndex(x => x._uuid === p._uuid);
                            if (propIdx >= 0) LIVE_PROPERTIES[propIdx] = { ...LIVE_PROPERTIES[propIdx], totalUnits: Math.max(0, (LIVE_PROPERTIES[propIdx].totalUnits || 1) - 1) };
                            showUnitSuccess(`Unit ${u.number} deleted`);
                            if (onDataRefresh) onDataRefresh();
                          } catch (err) { showUnitSuccess("Error: " + err.message); }
                        }}>Delete</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {/* Unit Details Modal — full details: overview / resident / appliances / finishes / maintenance / inspections */}
          {unitDetailModal && (() => {
            const u = unitDetailModal.unit;
            const uid = u._uuid || u.id;
            const tab = unitDetailModal.tab;
            const setTab = (t) => setUnitDetailModal(prev => ({ ...prev, tab: t }));
            const appliances = Array.isArray(u.appliances) ? u.appliances : (typeof u.appliances === 'string' ? (() => { try { return JSON.parse(u.appliances); } catch { return []; } })() : []);
            const finishes = Array.isArray(u.finishes) ? u.finishes : (typeof u.finishes === 'string' ? (() => { try { return JSON.parse(u.finishes); } catch { return []; } })() : []);
            const resident = LIVE_RESIDENTS.find(r => r.unit === u.number && r.propertyId === selectedProperty);
            const ext = resident ? (LIVE_RESIDENTS_EXTENDED[resident.id] || {}) : {};
            const unitMaint = (maintenance || []).filter(m => m.unit === u.number && (!selectedProperty || m.propertyId === selectedProperty));
            const openMaint = unitMaint.filter(m => MAINT_OPEN(m));
            const doneMaint = unitMaint.filter(m => MAINT_DONE(m));
            const unitInsp = (unitInspections || []).filter(i => i.unitId ? i.unitId === uid : i.unit === u.number).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
            const saveAppliances = async (newList) => {
              try {
                await updateUnit(uid, { appliances: newList });
                setUnitList(prev => prev.map(x => (x._uuid || x.id) === uid ? { ...x, appliances: newList } : x));
                setUnitDetailModal(prev => ({ ...prev, unit: { ...prev.unit, appliances: newList } }));
              } catch (err) { showUnitSuccess("Error: " + err.message); }
            };
            const saveFinishes = async (newList) => {
              try {
                await updateUnit(uid, { finishes: newList });
                setUnitList(prev => prev.map(x => (x._uuid || x.id) === uid ? { ...x, finishes: newList } : x));
                setUnitDetailModal(prev => ({ ...prev, unit: { ...prev.unit, finishes: newList } }));
              } catch (err) { showUnitSuccess("Error: " + err.message); }
            };
            const tabsList = ["Overview", "Resident", "Appliances", "Finishes", "Maintenance", "Inspections"];
            const counts = { Maintenance: unitMaint.length, Inspections: unitInsp.length, Appliances: appliances.length, Finishes: finishes.length };
            return (
              <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={() => setUnitDetailModal(null)}>
                <div onClick={e => e.stopPropagation()} style={{ background: T.surface, borderRadius: T.radius, maxWidth: 880, width: "100%", maxHeight: "92vh", overflowY: "auto", padding: 24 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14, gap: 10 }}>
                    <div>
                      <h2 style={{ margin: 0, fontSize: 18 }}>Unit {u.number}</h2>
                      <div style={{ fontSize: 13, color: T.muted, marginTop: 2 }}>
                        {u.bedrooms}BR / {u.bathrooms}BA
                        {u.sqft ? ` · ${u.sqft} sqft` : ""}
                        {u.ami_set_aside ? ` · ${u.ami_set_aside} AMI` : ""}
                        {(u.unit_type && u.unit_type !== "apartment") ? ` · ${({ rv: "RV", house: "House", sro: "SRO", commercial: "Commercial Space" })[u.unit_type] || u.unit_type}` : (u.is_rv ? " · RV" : "")}
                      </div>
                    </div>
                    <button style={s.btn("ghost")} onClick={() => setUnitDetailModal(null)}>✕</button>
                  </div>

                  <div style={{ display: "flex", gap: 4, marginBottom: 14, borderBottom: `1px solid ${T.border}`, overflowX: "auto" }}>
                    {tabsList.map(t => (
                      <button key={t} onClick={() => setTab(t)} style={{
                        background: "transparent", border: "none", padding: "8px 12px",
                        fontWeight: 600, cursor: "pointer", fontSize: 13, whiteSpace: "nowrap",
                        borderBottom: tab === t ? `2px solid ${T.accent}` : "2px solid transparent",
                        color: tab === t ? T.accent : T.text,
                      }}>{t}{counts[t] > 0 ? ` (${counts[t]})` : ""}</button>
                    ))}
                  </div>

                  {tab === "Overview" && (
                    unitDetailModal.editing ? (
                      <div>
                        <div style={{ ...s.grid("1fr 1fr 1fr", mobile), gap: 12, marginBottom: 14 }}>
                          <div><label style={s.label}>Unit Number</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={editUnitForm.number || ""} onChange={e => setEditUnitForm(f => ({ ...f, number: e.target.value }))} /></div>
                          <div><label style={s.label}>Bedrooms</label><input type="number" min="0" style={{ ...s.mInput(mobile), width: "100%" }} value={editUnitForm.bedrooms || ""} onChange={e => setEditUnitForm(f => ({ ...f, bedrooms: e.target.value }))} /></div>
                          <div><label style={s.label}>Bathrooms</label><input type="number" min="0" style={{ ...s.mInput(mobile), width: "100%" }} value={editUnitForm.bathrooms || ""} onChange={e => setEditUnitForm(f => ({ ...f, bathrooms: e.target.value }))} /></div>
                          <div><label style={s.label}>Sqft</label><input type="number" style={{ ...s.mInput(mobile), width: "100%" }} value={editUnitForm.sqft || ""} onChange={e => setEditUnitForm(f => ({ ...f, sqft: e.target.value }))} /></div>
                          <div><label style={s.label}>AMI Set-Aside</label>
                            <select style={{ ...s.mSelect(mobile), width: "100%" }} value={editUnitForm.amiSetAside || ""} onChange={e => setEditUnitForm(f => ({ ...f, amiSetAside: e.target.value }))}>
                              <option value="">Not set</option>
                              {["30%", "40%", "50%", "60%", "70%", "80%", "100%", "120%", "Market"].map(v => <option key={v} value={v}>{v}</option>)}
                            </select>
                          </div>
                          <div><label style={s.label}>Type</label>
                            <select style={{ ...s.mSelect(mobile), width: "100%" }} value={editUnitForm.unitType || "apartment"} onChange={e => setEditUnitForm(f => ({ ...f, unitType: e.target.value, isRv: e.target.value === "rv", rvInfo: e.target.value === "rv" ? (f.rvInfo || {}) : {} }))}>
                              <option value="apartment">Apartment</option>
                              <option value="house">House</option>
                              <option value="sro">SRO</option>
                              <option value="rv">RV</option>
                              <option value="commercial">Commercial Space</option>
                            </select>
                          </div>
                        </div>
                        {(editUnitForm.unitType || (editUnitForm.isRv ? "rv" : "")) === "rv" && (
                          <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: T.radiusSm, padding: 14, marginBottom: 14 }}>
                            <div style={{ fontWeight: 600, marginBottom: 10, fontSize: 13, color: T.accent }}>RV Information</div>
                            <div style={{ display: "grid", gridTemplateColumns: mobile ? "1fr" : "1fr 1fr", gap: 10 }}>
                              {(settings.rvFields || []).map(f => (
                                <div key={f.key}>
                                  <label style={{ ...s.label, fontSize: 13 }}>{f.label}</label>
                                  {f.type === "select" ? (
                                    <select style={{ ...s.mSelect(mobile), width: "100%" }} value={(editUnitForm.rvInfo || {})[f.key] || ""} onChange={e => setEditUnitForm(prev => ({ ...prev, rvInfo: { ...(prev.rvInfo || {}), [f.key]: e.target.value } }))}>
                                      <option value="">Select...</option>
                                      {(f.options || []).map(o => <option key={o} value={o}>{o}</option>)}
                                    </select>
                                  ) : (
                                    <input style={{ ...s.mInput(mobile), width: "100%" }} placeholder={f.placeholder || ""} value={(editUnitForm.rvInfo || {})[f.key] || ""} onChange={e => setEditUnitForm(prev => ({ ...prev, rvInfo: { ...(prev.rvInfo || {}), [f.key]: e.target.value } }))} />
                                  )}
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                        <div style={{ display: "flex", gap: 10 }}>
                          <button style={s.btn("primary")} onClick={async () => {
                            try {
                              const isRv = (editUnitForm.unitType || "apartment") === "rv";
                              const updated = { number: editUnitForm.number, bedrooms: parseInt(editUnitForm.bedrooms) || 1, bathrooms: parseInt(editUnitForm.bathrooms) || 1, sqft: parseInt(editUnitForm.sqft) || 0, amiSetAside: editUnitForm.amiSetAside || null, is_rv: isRv, rv_info: isRv ? (editUnitForm.rvInfo || {}) : null, unitType: editUnitForm.unitType || "apartment" };
                              await updateUnit(uid, updated);
                              const merged = { ...u, number: updated.number, bedrooms: updated.bedrooms, bathrooms: updated.bathrooms, sqft: updated.sqft, ami_set_aside: updated.amiSetAside, is_rv: updated.is_rv, rv_info: updated.rv_info, unit_type: updated.unitType };
                              setUnitList(prev => prev.map(x => (x._uuid || x.id) === uid ? merged : x));
                              setUnitDetailModal(prev => ({ ...prev, unit: merged, editing: false }));
                              showUnitSuccess("Unit updated");
                            } catch (err) { showUnitSuccess("Error: " + err.message); }
                          }}>Save Changes</button>
                          <button style={s.btn("ghost")} onClick={() => setUnitDetailModal(prev => ({ ...prev, editing: false }))}>Cancel</button>
                        </div>
                      </div>
                    ) : (
                      <div>
                        <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 10 }}>
                          <button style={s.btn("ghost")} onClick={() => { setEditUnitForm({ number: u.number, bedrooms: String(u.bedrooms), bathrooms: String(u.bathrooms), sqft: String(u.sqft || ""), amiSetAside: u.ami_set_aside || "", unitType: u.unit_type || (u.is_rv ? "rv" : "apartment"), isRv: u.is_rv || false, rvInfo: u.rv_info || {} }); setUnitDetailModal(prev => ({ ...prev, editing: true })); }}>Edit</button>
                        </div>
                        <div style={{ ...s.grid("1fr 1fr", mobile), gap: 10, fontSize: 13 }}>
                          <div><span style={{ color: T.muted }}>Unit Number:</span> <strong>{u.number}</strong></div>
                          <div><span style={{ color: T.muted }}>Property:</span> <strong>{p?.name || "—"}</strong></div>
                          <div><span style={{ color: T.muted }}>Bedrooms:</span> <strong>{u.bedrooms || "—"}</strong></div>
                          <div><span style={{ color: T.muted }}>Bathrooms:</span> <strong>{u.bathrooms || "—"}</strong></div>
                          <div><span style={{ color: T.muted }}>Square Feet:</span> <strong>{u.sqft ? u.sqft.toLocaleString() : "—"}</strong></div>
                          <div><span style={{ color: T.muted }}>AMI Set-Aside:</span> <strong>{u.ami_set_aside || "—"}</strong></div>
                          <div><span style={{ color: T.muted }}>Type:</span> <strong>{({ apartment: "Apartment", house: "House", sro: "SRO", rv: "RV", commercial: "Commercial Space" })[u.unit_type || (u.is_rv ? "rv" : "apartment")] || u.unit_type || "Apartment"}</strong></div>
                          {(u.unit_type === "rv" || u.is_rv) && u.rv_info && Object.entries(u.rv_info).map(([k, v]) => (
                            v ? <div key={k}><span style={{ color: T.muted }}>{k}:</span> <strong>{v}</strong></div> : null
                          ))}
                        </div>
                      </div>
                    )
                  )}

                  {tab === "Resident" && (
                    resident ? (
                      <div style={{ ...s.grid("1fr 1fr", mobile), gap: 10, fontSize: 13 }}>
                        <div style={{ gridColumn: "1 / -1", marginBottom: 8 }}>
                          <button style={{ ...s.btn("primary"), fontSize: 13 }} onClick={() => { setUnitDetailModal(null); if (onSelectProperty) onSelectProperty(selectedProperty, "residents", resident.id); }}>View Full Resident Profile →</button>
                        </div>
                        <div><span style={{ color: T.muted }}>Name:</span> <strong>{resident.name}</strong></div>
                        <div><span style={{ color: T.muted }}>Phone:</span> <strong>{resident.phone || "—"}</strong></div>
                        <div><span style={{ color: T.muted }}>Email:</span> <strong>{resident.email || "—"}</strong></div>
                        <div><span style={{ color: T.muted }}>Preferred Channel:</span> <strong>{resident.preferredChannel || "—"}</strong></div>
                        <div><span style={{ color: T.muted }}>Move-In:</span> <strong>{ext.moveIn || ext.leaseStart || "—"}</strong></div>
                        <div><span style={{ color: T.muted }}>Lease End:</span> <strong>{ext.leaseEnd || "—"}</strong></div>
                        <div><span style={{ color: T.muted }}>Monthly Rent:</span> <strong>{ext.rentAmount ? `$${Number(ext.rentAmount).toLocaleString()}` : "—"}</strong></div>
                        <div><span style={{ color: T.muted }}>Tenant Portion:</span> <strong>{ext.tenantPortion ? `$${Number(ext.tenantPortion).toLocaleString()}` : "—"}</strong></div>
                        <div><span style={{ color: T.muted }}>HAP Payment:</span> <strong>{ext.hapPayment ? `$${Number(ext.hapPayment).toLocaleString()}` : "—"}</strong></div>
                        {resident.mailingAddress && <div style={{ gridColumn: "1 / -1" }}><span style={{ color: T.muted }}>Mailing Address:</span> <strong>{resident.mailingAddress}</strong></div>}
                      </div>
                    ) : (
                      <EmptyState icon="🏠" text="Vacant — no resident currently in this unit" />
                    )
                  )}

                  {tab === "Appliances" && (
                    <div>
                      <div style={{ fontSize: 13, color: T.muted, marginBottom: 10 }}>In-unit appliances (fridge, stove, dishwasher, etc.).</div>
                      {appliances.length === 0 ? (
                        <div style={{ color: T.dim, fontSize: 13, fontStyle: "italic", marginBottom: 10 }}>No appliances logged yet.</div>
                      ) : (
                        <table style={{ ...s.table, marginBottom: 10 }}>
                          <thead><tr>{["Name", "Brand", "Model", "Serial / Notes", ""].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
                          <tbody>{appliances.map((a, i) => (
                            <tr key={i}>
                              <td style={s.td}><strong>{a.name}</strong></td>
                              <td style={s.td}>{a.brand || "—"}</td>
                              <td style={s.td}>{a.model || "—"}</td>
                              <td style={{ ...s.td, color: T.muted, fontSize: 13, maxWidth: 200, overflow: "hidden", textOverflow: "ellipsis" }}>{a.serial || a.notes || "—"}</td>
                              <td style={s.td}><button style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13, padding: "2px 8px" }} onClick={async () => { if (!confirm(`Remove ${a.name}?`)) return; await saveAppliances(appliances.filter((_, idx) => idx !== i)); }}></button></td>
                            </tr>
                          ))}</tbody>
                        </table>
                      )}
                      <button style={{ ...s.btn("ghost"), fontSize: 13 }} onClick={async () => {
                        const name = window.prompt("Appliance (e.g. Fridge, Stove, Dishwasher):"); if (!name) return;
                        const brand = window.prompt("Brand (optional):") || "";
                        const model = window.prompt("Model (optional):") || "";
                        const serial = window.prompt("Serial number or notes (optional):") || "";
                        await saveAppliances([...appliances, { name, brand, model, serial }]);
                      }}>＋ Add Appliance</button>
                    </div>
                  )}

                  {tab === "Finishes" && (
                    <div>
                      <div style={{ fontSize: 13, color: T.muted, marginBottom: 10 }}>Finishes in this specific unit (paint, flooring, countertops, fixtures).</div>
                      {finishes.length === 0 ? (
                        <div style={{ color: T.dim, fontSize: 13, fontStyle: "italic", marginBottom: 10 }}>No finishes logged yet.</div>
                      ) : (
                        <table style={{ ...s.table, marginBottom: 10 }}>
                          <thead><tr>{["Area", "Material", "Color / Style", "Year", ""].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
                          <tbody>{finishes.map((f, i) => (
                            <tr key={i}>
                              <td style={s.td}><strong>{f.area}</strong></td>
                              <td style={s.td}>{f.material || "—"}</td>
                              <td style={s.td}>{f.color || "—"}</td>
                              <td style={s.td}>{f.year || "—"}</td>
                              <td style={s.td}><button style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13, padding: "2px 8px" }} onClick={async () => { if (!confirm(`Remove ${f.area} finish?`)) return; await saveFinishes(finishes.filter((_, idx) => idx !== i)); }}></button></td>
                            </tr>
                          ))}</tbody>
                        </table>
                      )}
                      <button style={{ ...s.btn("ghost"), fontSize: 13 }} onClick={async () => {
                        const area = window.prompt("Area (e.g. Kitchen, Bath, Bedroom 1):"); if (!area) return;
                        const material = window.prompt("Material (e.g. Quartz, LVP, Tile):") || "";
                        const color = window.prompt("Color or style (optional):") || "";
                        const year = window.prompt("Year installed (optional):") || "";
                        await saveFinishes([...finishes, { area, material, color, year }]);
                      }}>＋ Add Finish</button>
                    </div>
                  )}

                  {tab === "Maintenance" && (
                    <div>
                      <div style={{ fontSize: 13, color: T.muted, marginBottom: 10 }}>{unitMaint.length === 0 ? "No maintenance history for this unit." : `${openMaint.length} open, ${doneMaint.length} closed.`}</div>
                      {unitMaint.length > 0 && (
                        <table style={s.table}>
                          <thead><tr>{["Issue", "Category", "Priority", "Status", "Submitted", "Assigned"].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
                          <tbody>
                            {unitMaint.sort((a, b) => (b.submitted || "").localeCompare(a.submitted || "")).map(m => (
                              <tr key={m.id} onClick={() => { setUnitDetailModal(null); if (onOpenMaintenance) onOpenMaintenance(m.id); }} style={{ cursor: onOpenMaintenance ? "pointer" : "default" }}>
                                <td style={s.td}><div style={{ fontWeight: 600, color: T.accent }}>{m.description}</div><div style={{ fontSize: 13, color: T.dim }}>{m.id}</div></td>
                                <td style={s.td}>{m.category}</td>
                                <td style={s.td}><Badge status={m.priority} type="priority" /></td>
                                <td style={s.td}><Badge status={m.status} /></td>
                                <td style={s.td}>{m.submitted || "—"}</td>
                                <td style={s.td}>{m.assignedTo || <span style={{ color: T.dim }}>Unassigned</span>}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}

                  {tab === "Inspections" && (
                    <div>
                      <div style={{ fontSize: 13, color: T.muted, marginBottom: 10 }}>{unitInsp.length === 0 ? "No inspection history for this unit." : `${unitInsp.length} inspection${unitInsp.length === 1 ? "" : "s"} on file.`}</div>
                      {unitInsp.length > 0 && (
                        <table style={s.table}>
                          <thead><tr>{["Date", "Category", "Inspector", "Result", "Failed Items"].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
                          <tbody>
                            {unitInsp.map(i => (
                              <tr key={i.id}>
                                <td style={s.td}>{i.date}{i.timeWindow ? <span style={{ color: T.dim, fontSize: 13 }}> · {i.timeWindow}</span> : ""}</td>
                                <td style={s.td}>{typeLabel(i)}</td>
                                <td style={s.td}>{i.inspector || "—"}</td>
                                <td style={s.td}><InspResultBadge result={i.result} /></td>
                                <td style={{ ...s.td, fontSize: 13, color: (i.failedItems || []).length ? T.danger : T.dim }}>{(i.failedItems || []).length ? i.failedItems.join("; ") : (i.notes || "None")}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* QR Code Popup */}
          {qrUnit && (
            <div style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, background: "rgba(0,0,0,0.4)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center" }} onClick={() => setQrUnit(null)}>
              <div style={{ background: "#fff", borderRadius: 12, padding: 24, textAlign: "center", maxWidth: 320, boxShadow: "0 8px 30px rgba(0,0,0,0.2)" }} onClick={e => e.stopPropagation()}>
                <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 4 }}>{p?.name || ""} — Unit {qrUnit}</div>
                <div style={{ fontSize: 13, color: "#666", marginBottom: 14 }}>Scan to submit a maintenance request</div>
                <QRCodeCanvas
                  id={"qr-unit-popup-" + qrUnit}
                  value={maintenanceQrUrl(qrUnit, p?.id)}
                  size={200}
                  level="M"
                  includeMargin
                />
                <div style={{ fontSize: 13, color: "#999", marginTop: 8, wordBreak: "break-all" }}>
                  {maintenanceQrUrl(qrUnit, p?.id)}
                </div>
                <div style={{ marginTop: 14, display: "flex", gap: 8, justifyContent: "center" }}>
                  <button style={{ padding: "8px 16px", background: "#2563eb", color: "#fff", border: "none", borderRadius: 6, cursor: "pointer", fontSize: 13 }} onClick={() => {
                    const canvas = document.getElementById("qr-unit-popup-" + qrUnit);
                    if (canvas) { const a = document.createElement("a"); a.download = `QR-${(p?.name || "Property").replace(/\s+/g, "_")}-Unit_${qrUnit}.png`; a.href = canvas.toDataURL(); a.click(); }
                  }}>Download PNG</button>
                  <button style={{ padding: "8px 16px", background: "#e5e7eb", color: "#333", border: "none", borderRadius: 6, cursor: "pointer", fontSize: 13 }} onClick={() => setQrUnit(null)}>Close</button>
                </div>
              </div>
            </div>
          )}
        </>
      ) : (
        <div style={{ color: T.dim, fontSize: 13, textAlign: "center", padding: "12px 0" }}>No units yet. Click "Add unit" above to create the first one.</div>
      )}
      </div>
      </>)}
      {propTab === "maintenance" && (<>
      {/* Maintenance for this property */}
      <div style={{ ...s.card, marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Maintenance — Open</div>
          {setPage && <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => setPage("maintenance")}>See all →</button>}
        </div>
        {(() => {
          const propMaint = maintenance.filter(m => m.propertyId === selectedProperty && MAINT_OPEN(m));
          if (propMaint.length === 0) return <div style={{ color: T.dim, fontSize: 13, fontStyle: "italic" }}>No open maintenance items for this property.</div>;
          return (
            <table style={s.table}>
              <thead><tr>{["Issue", "Requester", "Unit", "Category", "Priority", "Status", "Assigned"].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
              <tbody>
                {propMaint.slice(0, 10).map(m => (
                  <tr key={m.id} onClick={() => onOpenMaintenance && onOpenMaintenance(m.id)} style={{ cursor: onOpenMaintenance ? "pointer" : "default" }}
                    onMouseEnter={e => { e.currentTarget.style.background = T.surfaceHover; }}
                    onMouseLeave={e => { e.currentTarget.style.background = "transparent"; }}>
                    <td style={s.td}>
                      <div style={{ fontWeight: 600, color: T.accent }}>{m.description}</div>
                      <div style={{ fontSize: 13, color: T.dim, marginTop: 2 }}>{m.id}</div>
                    </td>
                    <td style={s.td}>{m.residentName || m.requesterName || "—"}</td>
                    <td style={s.td}>{m.unit || "—"}</td>
                    <td style={s.td}>{m.category}</td>
                    <td style={s.td}><Badge status={m.priority} type="priority" /></td>
                    <td style={s.td}><Badge status={m.status} /></td>
                    <td style={s.td}>{m.assignedTo || <span style={{ color: T.dim }}>Unassigned</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          );
        })()}
      </div>
      </>)}
      {propTab === "messages" && (<>
      {/* Recent Communications */}
      <div style={{ ...s.card, marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Recent Communications</div>
          {setPage && <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => setPage("communications")}>See all →</button>}
        </div>
        {(() => {
          const propResIds = new Set(propResidents.map(r => r.id));
          const propThreads = (threads || [])
            .filter(t => t.type === "broadcast" || (t.participants || []).some(pid => propResIds.has(pid)))
            .sort((a, b) => new Date(b.lastDate) - new Date(a.lastDate))
            .slice(0, 5);
          if (propThreads.length === 0) return <div style={{ color: T.dim, fontSize: 13, fontStyle: "italic" }}>No recent communications.</div>;
          return propThreads.map(t => {
            const isBroadcast = t.type === "broadcast";
            const resident = !isBroadcast ? propResidents.find(r => (t.participants || []).includes(r.id)) : null;
            return (
              <div key={t.id} onClick={() => setPage && setPage("communications")} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: `1px solid ${T.borderLight}`, cursor: setPage ? "pointer" : "default" }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 2 }}>{t.subject}</div>
                  <div style={{ fontSize: 13, color: T.muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {isBroadcast ? "Broadcast" : (resident?.name || "Resident")} · {t.lastMessage}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0, marginLeft: 12 }}>
                  {t.unread > 0 && <span style={{ width: 8, height: 8, borderRadius: "50%", background: T.accent }} />}
                  <span style={{ fontSize: 13, color: T.dim }}>{new Date(t.lastDate).toLocaleDateString()}</span>
                </div>
              </div>
            );
          });
        })()}
      </div>
      </>)}
      {propTab === "money" && (<>
      {/* Financials roll-up for this property */}
      <div style={{ ...s.card, marginBottom: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Financials <span style={{ fontSize: 13, color: T.muted, fontWeight: 400 }}>· current month</span></div>
          {onSelectProperty && <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => onSelectProperty(selectedProperty, "financial")}>Full report →</button>}
        </div>
        <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: outstanding > 0 ? 16 : 0 }}>
          <StatCard label="Monthly Rent" value={`$${monthlyRent.toLocaleString()}`} accent={T.accent} mobile={mobile} />
          <StatCard label="Collected" value={`$${collected.toLocaleString()}`} accent={T.success} mobile={mobile} />
          <StatCard label="Tenant Paid" value={`$${tenantCollected.toLocaleString()}`} accent={T.info} mobile={mobile} />
          <StatCard label="HAP / Subsidy" value={`$${hapCollected.toLocaleString()}`} accent={T.info} mobile={mobile} />
          <StatCard label="Collection Rate" value={`${collectionRate}%`} accent={collectionRate >= 95 ? T.success : collectionRate >= 80 ? T.warn : T.danger} mobile={mobile} />
          <StatCard label="Outstanding" value={`$${outstanding.toLocaleString()}`} accent={outstanding > 0 ? T.danger : T.success} mobile={mobile} />
        </div>
        {topDelinquent.length > 0 && (
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: T.muted, marginBottom: 8 }}>Top delinquencies</div>
            <table style={s.table}>
              <thead><tr>{["Resident", "Unit", "Months Behind", "Balance"].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
              <tbody>
                {topDelinquent.map((l, i) => (
                  <tr key={i} onClick={() => l.resident && onSelectProperty?.(selectedProperty, "residents", l.resident.id)} style={{ cursor: l.resident && onSelectProperty ? "pointer" : "default" }}>
                    <td style={s.td}>{l.resident?.name || "—"}</td>
                    <td style={s.td}>{l.resident?.unit || "—"}</td>
                    <td style={s.td}>{l.monthsBehind || 0}</td>
                    <td style={{ ...s.td, fontWeight: 600, color: T.danger }}>${(l.balance || 0).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      </>)}
      {propTab === "details" && (<>
      {/* Property Details — metadata + documents (appliances/finishes live on units) */}
      {(() => {
        const detailTabs = ["Overview", "Documents"];
        return (
          <div style={{ ...s.card, marginBottom: 16 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 10, flexWrap: "wrap" }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Property Details</div>
              {detailsTab === "Overview" && (
                <button style={s.btn("ghost")} onClick={() => { setShowEditProp(v => !v); if (!showEditProp) setEditPropForm({ name: p.name, address: p.address, type: p.type, totalUnits: String(p.totalUnits || ""), totalSF: String(p.totalSF || ""), lotSize: p.lotSize || "", yearBuilt: String(p.yearBuilt || ""), adaUnits: String(p.adaUnits || ""), manager: p.manager || "", managerPhone: p.managerPhone || "", managerEmail: p.managerEmail || "", officeHours: p.officeHours || "" }); }}>
                  {showEditProp ? "Cancel" : "Edit"}
                </button>
              )}
            </div>
            <div style={{ display: "flex", gap: 6, marginBottom: 14, borderBottom: `1px solid ${T.border}` }}>
              {detailTabs.map(tk => (
                <button key={tk} onClick={() => setDetailsTab(tk)} style={{
                  background: "transparent", border: "none", padding: "8px 12px",
                  fontWeight: 600, cursor: "pointer", fontSize: 13,
                  borderBottom: detailsTab === tk ? `2px solid ${T.accent}` : "2px solid transparent",
                  color: detailsTab === tk ? T.accent : T.text,
                }}>{tk}{tk === "Documents" && propDocs.length > 0 ? ` (${propDocs.length})` : ""}</button>
              ))}
            </div>

            {detailsTab === "Overview" && (
              showEditProp ? (
                <div>
                  <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
                    <div><label style={s.label}>Name</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.name || ""} onChange={e => setEditPropForm(f => ({ ...f, name: e.target.value }))} /></div>
                    <div><label style={s.label}>Address</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.address || ""} onChange={e => setEditPropForm(f => ({ ...f, address: e.target.value }))} /></div>
                    <div><label style={s.label}>Type</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.type || ""} onChange={e => setEditPropForm(f => ({ ...f, type: e.target.value }))} /></div>
                    <div><label style={s.label}>Total Units</label><input type="number" style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.totalUnits || ""} onChange={e => setEditPropForm(f => ({ ...f, totalUnits: e.target.value }))} /></div>
                    <div><label style={s.label}>Total SF</label><input type="number" style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.totalSF || ""} onChange={e => setEditPropForm(f => ({ ...f, totalSF: e.target.value }))} /></div>
                    <div><label style={s.label}>Year Built</label><input type="number" style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.yearBuilt || ""} onChange={e => setEditPropForm(f => ({ ...f, yearBuilt: e.target.value }))} /></div>
                    <div><label style={s.label}>Lot Size</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.lotSize || ""} onChange={e => setEditPropForm(f => ({ ...f, lotSize: e.target.value }))} /></div>
                    <div><label style={s.label}>ADA Units</label><input type="number" style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.adaUnits || ""} onChange={e => setEditPropForm(f => ({ ...f, adaUnits: e.target.value }))} /></div>
                    <div><label style={s.label}>Manager</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.manager || ""} onChange={e => setEditPropForm(f => ({ ...f, manager: e.target.value }))} /></div>
                    <div><label style={s.label}>Manager Phone</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.managerPhone || ""} onChange={e => setEditPropForm(f => ({ ...f, managerPhone: e.target.value }))} /></div>
                    <div><label style={s.label}>Manager Email</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.managerEmail || ""} onChange={e => setEditPropForm(f => ({ ...f, managerEmail: e.target.value }))} /></div>
                    <div><label style={s.label}>Office Hours</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={editPropForm.officeHours || ""} onChange={e => setEditPropForm(f => ({ ...f, officeHours: e.target.value }))} /></div>
                  </div>
                  <button style={{ ...s.mBtn("primary", mobile) }} onClick={async () => {
                    try {
                      await updateProperty(p._uuid, { ...editPropForm, totalUnits: parseInt(editPropForm.totalUnits) || 0, totalSF: parseInt(editPropForm.totalSF) || 0, yearBuilt: parseInt(editPropForm.yearBuilt) || null, adaUnits: parseInt(editPropForm.adaUnits) || 0 });
                      showUnitSuccess("Property updated!");
                      setShowEditProp(false);
                      if (onDataRefresh) onDataRefresh();
                    } catch (err) { showUnitSuccess("Error: " + err.message); }
                  }}>Save Changes</button>
                </div>
              ) : (
                <div style={{ ...s.grid("1fr 1fr", mobile), gap: 10, fontSize: 13 }}>
                  <div><span style={{ color: T.muted }}>Address:</span> <strong>{p?.address || "—"}</strong></div>
                  <div><span style={{ color: T.muted }}>Type:</span> <strong>{p?.type || "—"}</strong></div>
                  <div><span style={{ color: T.muted }}>Year Built:</span> <strong>{p?.yearBuilt || "—"}</strong></div>
                  <div><span style={{ color: T.muted }}>Last Renovation:</span> <strong>{p?.lastRenovation || "—"}</strong></div>
                  <div><span style={{ color: T.muted }}>Total Units:</span> <strong>{p?.totalUnits || 0}</strong></div>
                  <div><span style={{ color: T.muted }}>Total SF:</span> <strong>{p?.totalSF ? p.totalSF.toLocaleString() : "—"}</strong></div>
                  <div><span style={{ color: T.muted }}>Lot Size:</span> <strong>{p?.lotSize || "—"}</strong></div>
                  <div><span style={{ color: T.muted }}>ADA Units:</span> <strong>{p?.adaUnits || 0}</strong></div>
                  <div><span style={{ color: T.muted }}>Manager:</span> <strong>{p?.manager || "—"}</strong></div>
                  <div><span style={{ color: T.muted }}>Office Hours:</span> <strong>{p?.officeHours || "—"}</strong></div>
                  {p?.managerPhone && <div><span style={{ color: T.muted }}>Phone:</span> <strong>{p.managerPhone}</strong></div>}
                  {p?.managerEmail && <div><span style={{ color: T.muted }}>Email:</span> <strong>{p.managerEmail}</strong></div>}
                </div>
              )
            )}

            {detailsTab === "Documents" && (
              <div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, gap: 10 }}>
                  <div style={{ fontSize: 13, color: T.muted }}>Plans, manuals, regulatory agreements, insurance, inspection reports, etc.</div>
                  <button style={{ ...s.btn(showAddDoc ? "ghost" : "primary"), fontSize: 13, padding: "4px 12px" }} onClick={() => setShowAddDoc(v => !v)}>{showAddDoc ? "Cancel" : "Upload"}</button>
                </div>
                {showAddDoc && (
                  <div style={{ padding: 14, background: T.bg, borderRadius: T.radiusSm, marginBottom: 14 }}>
                    <div style={{ ...s.grid("1fr 1fr 1fr", mobile), gap: 10, marginBottom: 10 }}>
                      <div><label style={s.label}>Type</label>
                        <select style={{ ...s.mSelect(mobile), width: "100%" }} value={docForm.docType} onChange={e => setDocForm(f => ({ ...f, docType: e.target.value }))}>
                          <option value="plan">Plan</option>
                          <option value="manual">Manual</option>
                          <option value="regulatory_agreement">Regulatory Agreement</option>
                          <option value="inspection_report">Inspection Report</option>
                          <option value="insurance">Insurance</option>
                          <option value="lease_template">Lease Template</option>
                          <option value="other">Other</option>
                        </select>
                      </div>
                      <div><label style={s.label}>Document Name</label>
                        <input style={{ ...s.mInput(mobile), width: "100%" }} placeholder="e.g. 2025 Site Plan" value={docForm.name} onChange={e => setDocForm(f => ({ ...f, name: e.target.value }))} />
                      </div>
                      <div><label style={s.label}>File</label>
                        <input type="file" style={{ fontSize: 13 }} onChange={e => setDocForm(f => ({ ...f, file: e.target.files?.[0] || null, name: f.name || e.target.files?.[0]?.name?.replace(/\.[^.]+$/, "") || "" }))} />
                      </div>
                    </div>
                    <div style={{ marginBottom: 10 }}>
                      <label style={s.label}>Notes (optional)</label>
                      <input style={{ ...s.mInput(mobile), width: "100%" }} placeholder="Any context for this document" value={docForm.notes} onChange={e => setDocForm(f => ({ ...f, notes: e.target.value }))} />
                    </div>
                    <button disabled={!docForm.file || !p?._uuid || docUploading} style={s.btn("primary")} onClick={async () => {
                      if (!docForm.file || !p?._uuid) return;
                      setDocUploading(true);
                      try {
                        const saved = await uploadPropertyDocument(docForm.file, p._uuid, docForm.docType, docForm.name || docForm.file.name, docForm.notes);
                        setPropDocs(prev => [saved, ...prev]);
                        setDocForm({ docType: "plan", name: "", notes: "", file: null });
                        setShowAddDoc(false);
                        showUnitSuccess("Document uploaded");
                      } catch (err) { showUnitSuccess("Upload failed: " + (err.message || "")); }
                      setDocUploading(false);
                    }}>{docUploading ? "Uploading…" : "Upload"}</button>
                  </div>
                )}
                {propDocs.length === 0 && !showAddDoc ? (
                  <div style={{ color: T.dim, fontSize: 13, fontStyle: "italic" }}>No documents yet. Upload plans, manuals, regulatory agreements, etc.</div>
                ) : propDocs.length > 0 && (
                  <table style={s.table}>
                    <thead><tr>{["Name", "Type", "Notes", "Uploaded", ""].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
                    <tbody>
                      {propDocs.map(d => {
                        const typeLabels = { plan: "Plan", manual: "Manual", regulatory_agreement: "Regulatory Agreement", inspection_report: "Inspection Report", insurance: "Insurance", lease_template: "Lease Template", other: "Other" };
                        return (
                          <tr key={d.id}>
                            <td style={s.td}><span style={{ fontWeight: 600 }}>{d.name}</span></td>
                            <td style={s.td}><span style={s.badge(T.accentDim, T.accent)}>{typeLabels[d.doc_type] || d.doc_type}</span></td>
                            <td style={{ ...s.td, color: T.muted, fontSize: 13, maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis" }}>{d.notes || "—"}</td>
                            <td style={{ ...s.td, fontSize: 13, color: T.muted }}>{d.uploaded_at ? new Date(d.uploaded_at).toLocaleDateString() : "—"}</td>
                            <td style={s.td}>
                              <div style={{ display: "flex", gap: 6 }}>
                                <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={async () => {
                                  try { const url = await getPropertyDocumentUrl(d.path); if (url) window.open(url, "_blank"); else showUnitSuccess("Could not generate link"); }
                                  catch (err) { showUnitSuccess("Error: " + err.message); }
                                }}>Open</button>
                                <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px", color: T.danger }} onClick={async () => {
                                  if (!confirm(`Delete "${d.name}"?`)) return;
                                  try { await deletePropertyDocument(d.id, d.path); setPropDocs(prev => prev.filter(x => x.id !== d.id)); showUnitSuccess("Deleted"); }
                                  catch (err) { showUnitSuccess("Error: " + err.message); }
                                }}></button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>
        );
      })()}
        <div style={{ ...s.card, marginBottom: 16, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
          <div style={{ fontSize: 13, color: T.muted }}>Deleting a property also deletes all of its units. This cannot be undone.</div>
          <button style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13 }} onClick={async () => {
            if (!confirm(`Delete "${p.name}" and all its units? This cannot be undone.`)) return;
            try {
              if (DESIGN_PREVIEW_ROLE) LIVE_PROPERTIES = LIVE_PROPERTIES.filter(x => x._uuid !== p._uuid);
              else await deleteProperty(p._uuid);
              if (onDataRefresh) await onDataRefresh();
              if (onSelectProperty) onSelectProperty("all", "property");
            } catch (err) { alert("Error: " + err.message); }
          }}>Delete property</button>
        </div>
      </>)}
    </div>
  );
};

// --- ADMIN DOCUMENTS (Centralized Hub) ---
const COMPLIANCE_STATUS = { current: { bg: T.successDim, text: T.success }, expired: { bg: T.dangerDim, text: T.danger }, missing: { bg: T.dimLight, text: T.muted } };
const PAYMENT_STATUS = { paid: { bg: T.successDim, text: T.success, label: "Paid" }, partial: { bg: T.warnDim, text: T.warn, label: "Partial" }, outstanding: { bg: T.dangerDim, text: T.danger, label: "Outstanding" } };

const ONBOARDING_STATUS = {
  "not-started": { bg: T.dimLight, text: T.muted, label: "Not Started" },
  "in-progress": { bg: T.warnDim, text: T.warn, label: "In Progress" },
  completed: { bg: T.successDim, text: T.success, label: "Completed" },
};

const AdminDocuments = ({ leaseDocs, setLeaseDocs, mobile, selectedProperty }) => {
  const tabs = ["All Documents", "By Resident", "Property"];
  const [tab, setTab] = useState(tabs[0]);
  const filteredResidents = filterByProperty(LIVE_RESIDENTS, selectedProperty);
  const [selectedResident, setSelectedResident] = useState(filteredResidents[0]?.id || LIVE_RESIDENTS[0]?.id || "");
  const [success, showSuccess] = useSuccess();

  const resIds = new Set(filteredResidents.map(r => r.id));
  const allDocs = Object.entries(leaseDocs).filter(([resId]) => resIds.has(resId)).flatMap(([resId, docs]) => {
    const res = LIVE_RESIDENTS.find(r => r.id === resId);
    return docs.map(d => ({ ...d, residentName: res?.name || resId, unit: res?.unit || "—", residentId: resId }));
  });
  const propObj = selectedProperty === "all" ? LIVE_PROPERTIES[0] : getProperty(selectedProperty);
  const propertyDocs = (propObj.documents || []).map((d, i) => ({
    id: `PD-${i}`, name: d.name, type: d.type, residentName: "Property", unit: "—",
    size: null, uploadedAt: d.uploaded + "T00:00:00Z", uploadedBy: "Admin",
  }));
  const combined = [...allDocs, ...propertyDocs].sort((a, b) => new Date(b.uploadedAt) - new Date(a.uploadedAt));

  const refreshDocs = async () => {
    try { const fresh = await fetchLeaseDocsByResident(); setLeaseDocs(fresh || {}); } catch (e) { console.warn(e); }
  };
  const handleUpload = async (doc) => {
    // Find the resident UUID from slug
    const res = LIVE_RESIDENTS.find(r => r.id === selectedResident);
    if (res?._uuid) {
      try {
        await insertLeaseDocument({ name: doc.name, type: doc.type, size: doc.size, uploadedBy: doc.uploadedBy, storagePath: doc.storagePath }, res._uuid);
      } catch (e) { console.warn("DB insert failed:", e); }
    }
    await refreshDocs();
    showSuccess("Document uploaded");
  };
  const handleDelete = async (docId) => {
    try {
      await deleteLeaseDocument(docId);
      await refreshDocs();
      showSuccess("Document removed");
    } catch (err) {
      showSuccess("Error deleting: " + err.message);
    }
  };

  const compDocsF = filterByProperty(LIVE_COMPLIANCE_DOCS, selectedProperty);
  const compCurrent = compDocsF.filter(d => d.status === "current").length;
  const compExpired = compDocsF.filter(d => d.status === "expired").length;
  const compMissing = compDocsF.filter(d => d.status === "missing").length;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10, marginBottom: 8 }}>
        <div>
          <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>Document Center</h1>
          <p style={s.sectionSub}>Manage all property and resident documents</p>
        </div>
      </div>
      <SuccessMessage message={success} />
      <TabBar tabs={tabs} active={tab} onChange={setTab} mobile={mobile} />

      {tab === "All Documents" && (
        <div>
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 14 }}>
            <ExportButton mobile={mobile} onClick={() => generateCSV(
              [{ label: "Name", key: "name" }, { label: "Type", key: "type" }, { label: "Owner", key: "residentName" }, { label: "Date", key: "uploadedAt", exportValue: r => new Date(r.uploadedAt).toLocaleDateString() }, { label: "Size", key: "size", exportValue: r => r.size ? formatFileSize(r.size) : "—" }],
              combined, "all_documents"
            )} />
          </div>
          <SortableTable mobile={mobile} keyField="id" columns={[
            { key: "name", label: "Name", render: v => <span style={{ fontWeight: 600 }}>{v}</span> },
            { key: "type", label: "Type", render: v => <span style={s.badge(T.infoDim, T.info)}>{LEASE_DOC_TYPES[v] || v}</span>, filterOptions: [...new Set(combined.map(d => d.type))] },
            { key: "residentName", label: "Owner", filterOptions: [...new Set(combined.map(d => d.residentName))] },
            { key: "uploadedAt", label: "Date", render: v => new Date(v).toLocaleDateString(), sortValue: r => new Date(r.uploadedAt).getTime() },
            { key: "size", label: "Size", render: v => v ? formatFileSize(v) : "—", sortable: false, filterable: false },
            { key: "_actions", label: "", sortable: false, filterable: false, render: (_, row) => <button style={s.btn("ghost")} onClick={async () => {
              if (row.storagePath) { try { const url = await getLeaseFileUrl(row.storagePath); if (url) window.open(url, "_blank"); } catch {} } else { alert("No file stored"); }
            }}>View</button> },
          ]} data={combined} />
        </div>
      )}

      {tab === "By Resident" && (
        <div>
          <div style={{ marginBottom: 16 }}>
            <label style={s.label}>Select Resident</label>
            <select style={{ ...s.mSelect(mobile), width: mobile ? "100%" : 300 }} value={selectedResident} onChange={e => setSelectedResident(e.target.value)}>
              {filteredResidents.map(r => <option key={r.id} value={r.id}>{r.name} — {r.unit}</option>)}
            </select>
          </div>
          <LeaseDocumentsPanel docs={leaseDocs[selectedResident] || []} onUpload={handleUpload} onDelete={handleDelete} canUpload={true} canDelete={true} residentSlug={selectedResident} />
        </div>
      )}

      {tab === "Property" && (
        <div style={s.card}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Property Documents & Plans</div>
          <table style={s.table}>
            <thead><tr>{["Document", "Type", "Uploaded", ""].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
            <tbody>
              {(propObj.documents || []).map((d, i) => (
                <tr key={i}>
                  <td style={s.td}><span style={{ fontWeight: 600 }}>{d.name}</span></td>
                  <td style={s.td}><span style={s.badge(T.infoDim, T.info)}>{d.type}</span></td>
                  <td style={s.td}>{d.uploaded}</td>
                  <td style={s.td}><button style={s.btn("ghost")}>View</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

    </div>
  );
};

// --- ADMIN REPORTS (Analytics Dashboard) ---
const AdminReports = ({ mobile, maintenance, vendors, unitInspections, selectedProperty }) => {
  const tabs = ["Maintenance", "Financial"];
  const [tab, setTab] = useState(tabs[0]);
  const [dateRange, setDateRange] = useState({ preset: "all", from: null, to: null });

  // Apply date filter to maintenance
  const dMaint = filterByDateRange(maintenance, "submitted", dateRange);
  // Maintenance aggregations
  const total = dMaint.length;
  const completed = dMaint.filter(m => MAINT_DONE(m)).length;
  const open = total - completed;
  const avgResolution = (() => {
    const resolved = dMaint.filter(m => m.completedDate && m.submitted);
    if (!resolved.length) return "—";
    const avg = resolved.reduce((sum, m) => sum + (new Date(m.completedDate) - new Date(m.submitted)) / 86400000, 0) / resolved.length;
    return avg.toFixed(1) + "d";
  })();
  const cats = dMaint.reduce((acc, m) => { acc[m.category] = (acc[m.category] || 0) + 1; return acc; }, {});
  const topCategory = Object.entries(cats).sort((a, b) => b[1] - a[1])[0]?.[0] || "—";
  const statusCounts = { submitted: dMaint.filter(m => MAINT_AWAITING(m)).length, "in-progress": dMaint.filter(m => m.status === "in-progress").length, completed };
  const priCounts = { critical: dMaint.filter(m => m.priority === "critical" && MAINT_OPEN(m)).length, urgent: dMaint.filter(m => m.priority === "urgent" && MAINT_OPEN(m)).length, routine: dMaint.filter(m => m.priority === "routine" && MAINT_OPEN(m)).length };

  // Financial aggregations
  const residents = filterByProperty(LIVE_RESIDENTS, selectedProperty).map(r => ({ ...r, ...(LIVE_RESIDENTS_EXTENDED[r.id] || {}) }));
  const monthlyRentRoll = residents.reduce((sum, r) => sum + (r.rentAmount || 0), 0);
  const totalHAP = residents.reduce((sum, r) => sum + (r.hapPayment || 0), 0);
  const totalTenant = residents.reduce((sum, r) => sum + (r.tenantPortion || 0), 0);

  // Compliance aggregations
  const regInsp = filterByProperty(LIVE_REG_INSPECTIONS, selectedProperty);
  const uniqueUnitsInspected = [...new Set(unitInspections.filter(i => !isSkipped(i)).map(i => i.unit))].length;
  // Of inspections that have an outcome (move-ins and unfinished ones have none).
  const judged = unitInspections.filter(i => i.result === "Pass" || i.result === "Fail");
  const passRate = judged.length ? Math.round(judged.filter(i => i.result === "Pass").length / judged.length * 100) : 0;
  const overdueInsp = regInsp.filter(i => new Date(i.nextDue) < new Date()).length;
  const activeVendors = vendors.filter(v => v.active).length;
  const propLabel = selectedProperty === "all" ? "All Properties" : getProperty(selectedProperty).name;
  const revenueData = filterByProperty(getAdjustedLedger(), selectedProperty).filter(l => (l.month || "") >= trendStart()).map(l => ({ ...l, collected: l.tenantPaid + l.hapReceived }));
  const monthLabels = [...new Set(revenueData.map(r => r.month))].sort();
  const trendPoints = monthLabels.map(m => revenueData.filter(r => r.month === m).reduce((s, r) => s + r.collected, 0));

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
        <div><h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>Reports & Analytics</h1><p style={s.sectionSub}>{propLabel} — reporting and data exports</p></div>
        <PrintButton mobile={mobile} />
      </div>
      <div style={{ marginBottom: 14 }}><DateRangeFilter value={dateRange} onChange={setDateRange} mobile={mobile} /></div>
      <TabBar tabs={tabs} active={tab} onChange={setTab} mobile={mobile} />

      {tab === "Maintenance" && (
        <div>
          <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: 20 }}>
            <StatCard label="Total Requests" value={total} mobile={mobile} />
            <StatCard label="Avg Resolution" value={avgResolution} accent={T.success} mobile={mobile} />
            <StatCard label="Open / Closed" value={`${open} / ${completed}`} accent={T.warn} mobile={mobile} />
            <StatCard label="Top Category" value={topCategory} accent={T.info} mobile={mobile} />
          </div>
          <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 20 }}>
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14 }}>Status Breakdown</div>
              <DonutChart segments={[
                { label: "Submitted", value: statusCounts.submitted, color: THEMES.light.info },
                { label: "In Progress", value: statusCounts["in-progress"], color: THEMES.light.warn },
                { label: "Completed", value: statusCounts.completed, color: THEMES.light.success },
              ]} centerValue={total} centerLabel="Total" size={mobile ? 100 : 120} mobile={mobile} />
            </div>
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14 }}>By Category</div>
              <MiniBarChart bars={Object.entries(cats).map(([label, value]) => ({ label, value, color: T.accent }))} mobile={mobile} />
            </div>
          </div>
          <div style={s.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>By Priority (Open)</div>
              <ExportButton mobile={mobile} onClick={() => generateCSV(
                [{ label: "ID", key: "id" }, { label: "Unit", key: "unit" }, { label: "Category", key: "category" }, { label: "Priority", key: "priority" }, { label: "Status", key: "status" }, { label: "Submitted", key: "submitted" }, { label: "Assigned To", key: "assignedTo", exportValue: r => r.assignedTo || "Unassigned" }, { label: "Description", key: "description" }],
                dMaint, "maintenance_report"
              )} />
            </div>
            <MiniBarChart bars={[
              { label: "Critical", value: priCounts.critical, color: T.danger },
              { label: "Urgent", value: priCounts.urgent, color: T.warn },
              { label: "Routine", value: priCounts.routine, color: T.accent },
            ]} mobile={mobile} />
          </div>
        </div>
      )}

      {tab === "Financial" && (
        <div>
          <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: 20 }}>
            <StatCard label="Monthly Rent Roll" value={`$${monthlyRentRoll.toLocaleString()}`} mobile={mobile} />
            <StatCard label="Total HAP" value={`$${totalHAP.toLocaleString()}`} accent={T.info} mobile={mobile} />
            <StatCard label="Tenant Portions" value={`$${totalTenant.toLocaleString()}`} accent={T.success} mobile={mobile} />
            <StatCard label="Collection Rate" value={`${monthlyRentRoll ? Math.round(((totalHAP + totalTenant) / monthlyRentRoll) * 100) : 0}%`} accent={T.success} mobile={mobile} />
          </div>

          {/* Per-property financial comparison */}
          {selectedProperty === "all" && (
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Financial by Property</div>
              <MiniBarChart bars={LIVE_PROPERTIES.map((p, i) => {
                const pRent = LIVE_RESIDENTS.filter(r => r.propertyId === p.id).map(r => ({ ...r, ...(LIVE_RESIDENTS_EXTENDED[r.id] || {}) })).reduce((s, r) => s + (r.rentAmount || 0), 0);
                return { label: p.name.split(" ")[0], value: pRent, color: [T.accent, T.success, T.warn][i] };
              })} mobile={mobile} />
            </div>
          )}

          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14 }}>Monthly Trend</div>
            <SparkLine points={trendPoints.length ? trendPoints : [0]} color={T.success} width={mobile ? 280 : 500} height={48} mobile={mobile} />
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: T.muted, marginTop: 6, maxWidth: mobile ? 280 : 500 }}>
              {monthLabels.map(m => <span key={m} style={{ whiteSpace: "nowrap" }}>{new Date(m + "-15").toLocaleDateString("en", { month: "short" })}{m.slice(5) === "01" ? ` '${m.slice(2, 4)}` : ""}</span>)}
            </div>
          </div>
          <div style={s.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Rent Roll by Unit</div>
              <ExportButton mobile={mobile} onClick={() => generateCSV(
                [{ label: "Resident", key: "name" }, { label: "Unit", key: "unit" }, ...(selectedProperty === "all" ? [{ label: "Property", key: "_prop" }] : []), { label: "Rent", key: "rentAmount", exportValue: r => r.rentAmount || 0 }, { label: "Tenant Portion", key: "tenantPortion", exportValue: r => r.tenantPortion || 0 }, { label: "HAP", key: "hapPayment", exportValue: r => r.hapPayment || 0 }],
                residents.map(r => ({ ...r, _prop: getProperty(r.propertyId)?.name || "" })), "rent_roll"
              )} />
            </div>
            <SortableTable mobile={mobile} columns={[
              { key: "name", label: "Resident", render: v => <span style={{ fontWeight: 600 }}>{v}</span> },
              { key: "unit", label: "Unit" },
              ...(selectedProperty === "all" ? [{ key: "propertyId", label: "Property", render: v => getProperty(v)?.name?.split(" ")[0] || v }] : []),
              { key: "rentAmount", label: "Rent", render: v => v ? `$${v.toLocaleString()}` : "—" },
              { key: "tenantPortion", label: "Tenant", render: v => v ? `$${v}` : "—" },
              { key: "hapPayment", label: "HAP", render: v => v ? `$${v}` : "—" },
            ]} data={residents} keyField="id" />
          </div>
        </div>
      )}

    </div>
  );
};

// --- INSPECTIONS ---
// One flow for every kind: schedule → carry out (on a phone) → report.
// Forms and rules live in lib/inspectionForms.js. Each inspection is one row
// in unit_inspections holding the form, answers, photos and sign-off
// (supabase/inspections-rework.sql). The row is readable by the resident it
// belongs to, so nothing staff-only may be written into it.

const inspTone = (tone) =>
  tone === "good" ? [T.successDim, T.success] :
  tone === "warn" ? [T.warnDim, T.warn] :
  tone === "bad" ? [T.dangerDim, T.danger] :
  tone === "info" ? [T.infoDim, T.info] : [T.dimLight, T.muted];
const inspEsc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const InspResultBadge = ({ result, lang }) => {
  const [bg, fg] = inspTone(resultTone(result));
  return <span style={s.badge(bg, fg)}>{resultLabel(result, lang)}</span>;
};
const inspWhen = (row) => `${row.date || ""}${row.timeWindow ? ` · ${row.timeWindow}` : ""}`;

// Portal message + email to the resident. Returns what actually went out.
const sendInspectionNotice = async (resident, subject, plainBody, htmlBody) => {
  const threadCode = `THR-INSP-${Date.now()}`;
  let portalOk = false, emailOk = false;
  try {
    await insertThread({ id: threadCode, participants: [resident.id], subject, lastMessage: plainBody.slice(0, 200), lastDate: new Date().toISOString(), unread: 1, channel: "email", type: "direct" });
    await insertMessage({ id: `MSG-${Date.now()}`, threadId: threadCode, from: "admin", body: plainBody, date: new Date().toISOString() });
    portalOk = true;
  } catch (err) { console.warn("Inspection portal message failed:", err?.message); }
  if (resident.email) {
    try { await sendNotification("custom", { to: resident.email, subject, body: htmlBody, threadCode }); emailOk = true; }
    catch (err) { console.warn("Inspection email failed:", err?.message); }
  }
  return { portalOk, emailOk };
};
const noticeOutcome = (r, resident) =>
  r.portalOk && r.emailOk ? "the resident was told by email and portal message" :
  r.emailOk ? "the resident was emailed (the portal message failed)" :
  r.portalOk ? `a portal message was posted (${resident.email ? "the email failed" : "no email address on file"})` :
  "the notice to the resident did NOT go out";

// A printable copy of a finished inspection, opened in a new tab.
const printInspection = ({ insp, form, answers, title, where, residentName, lang }) => {
  const es = lang === "es";
  const sum = summarize(form, answers, typeOf(insp));
  const so = insp.signoff || {};
  const rows = (form?.sections || []).map(sec => `
    <h3>${inspEsc(es && sec.es ? sec.es : sec.name)}</h3>
    <table>${sec.items.map(item => {
      const a = answers[item.key] || {};
      const photos = (a.attachments || []).length;
      return `<tr><td>${inspEsc(es && item.es ? item.es : item.text)}</td><td class="v">${inspEsc(optionLabel(a.value || "—", lang))}</td><td>${inspEsc(a.notes || "")}${photos ? ` <em>(${photos} photo${photos === 1 ? "" : "s"} on file)</em>` : ""}</td></tr>`;
    }).join("")}</table>`).join("");
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${inspEsc(title)}</title><style>
    body{font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#111;margin:32px;font-size:13px;line-height:1.45}
    h1{font-size:20px;margin:0 0 4px} h3{font-size:14px;margin:18px 0 6px;border-bottom:1px solid #999;padding-bottom:3px}
    .meta{color:#444;margin-bottom:12px} table{width:100%;border-collapse:collapse}
    td{padding:4px 6px;border-bottom:1px solid #ddd;vertical-align:top} td.v{width:90px;font-weight:600;white-space:nowrap}
    .sig{margin-top:26px;display:flex;gap:40px} .sig div{flex:1;border-top:1px solid #111;padding-top:4px}
    .name{font-family:Georgia,serif;font-style:italic;font-size:18px}
  </style></head><body>
    <h1>${inspEsc(title)}</h1>
    <div class="meta">${inspEsc(where)}${residentName ? ` · ${inspEsc(residentName)}` : ""}<br>
      ${inspEsc(insp.date || "")} · ${es ? "Inspector" : "Inspector"}: ${inspEsc(so.inspector || insp.inspector || "")} · ${inspEsc(resultLabel(insp.result, lang))}
      ${sum.flagged.length ? ` · ${sum.flagged.length} ${es ? "hallazgos" : "finding" + (sum.flagged.length === 1 ? "" : "s")}` : ""}</div>
    ${so.comments ? `<p><strong>${es ? "Comentarios" : "Comments"}:</strong> ${inspEsc(so.comments)}</p>` : ""}
    ${rows}
    <div class="sig">
      <div><span class="name">${inspEsc(so.residentPresent === "Yes" ? (so.residentName || "") : "")}</span><br>${es ? "Residente" : "Resident"}${so.residentPresent === "No" ? ` — ${es ? "no estuvo presente" : "not present"}` : ""}</div>
      <div><span class="name">${inspEsc(so.inspector || insp.inspector || "")}</span><br>${es ? "Inspector" : "Inspector"}</div>
    </div>
    <script>window.onload=function(){window.print()}<\/script>
  </body></html>`);
  w.document.close();
  return true;
};

// ── Report: a finished (or older) inspection, read-only ──
const InspectionReport = ({ insp, unit, resident, legacyChecklist, mobile, lang = "en", staff, isAdmin, onBack, onEdit, onDelete }) => {
  const es = lang === "es";
  const L = (en, sp) => (es ? sp : en);
  const type = typeOf(insp);
  const form = formFor(insp, unit, legacyChecklist);
  const answers = answersFor(insp, legacyChecklist);
  const hasForm = !!form && Object.keys(answers).length > 0;
  const sum = hasForm ? summarize(form, answers, type) : null;
  const so = insp.signoff || {};
  const where = `${unit?.propertyName ? `${unit.propertyName} · ` : ""}${L("Unit", "Unidad")} ${insp.unit || unit?.number || ""}`;
  const title = es ? `Inspección: ${typeLabel(insp, lang)}` : `${typeLabel(insp, lang)} inspection`;
  const [msg, showMsg] = useSuccess();
  const openPhoto = async (att) => {
    try { const url = await getInspectionAttachmentUrl(att.path); if (url) window.open(url, "_blank"); else showMsg("Error: " + L("Could not open the photo", "No se pudo abrir la foto")); }
    catch { showMsg("Error: " + L("Could not open the photo", "No se pudo abrir la foto")); }
  };
  const itemText = (item) => (es && item.es ? item.es : item.text);
  const findingList = (items, heading, tone) => items.length > 0 && (
    <div style={{ ...s.card, borderLeft: `3px solid ${inspTone(tone)[1]}` }}>
      <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 8 }}>{heading}</div>
      {items.map(i => (
        <div key={i.key} style={{ padding: "8px 0", borderBottom: `1px solid ${T.borderLight}`, fontSize: 14 }}>
          <div><span style={{ color: T.muted }}>{es && i.sectionEs ? i.sectionEs : i.section}:</span> <strong>{itemText(i)}</strong></div>
          {i.notes && <div style={{ color: T.muted, marginTop: 2 }}>{i.notes}</div>}
        </div>
      ))}
    </div>
  );
  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 14 }}>
        <button style={s.btn("ghost")} onClick={onBack}>← {L("Back", "Volver")}</button>
        {hasForm && <button style={s.btn("ghost")} onClick={() => { if (!printInspection({ insp, form, answers, title, where, residentName: resident?.name, lang })) showMsg("Error: " + L("Allow pop-ups to print", "Permita ventanas emergentes para imprimir")); }}>{L("Print", "Imprimir")}</button>}
        {staff && isAdmin && hasForm && insp.responses?.form && onEdit && <button style={s.btn("ghost")} onClick={onEdit}>Correct answers</button>}
        {staff && isAdmin && onDelete && <button style={{ ...s.btn("ghost"), color: T.danger, marginLeft: "auto" }} onClick={onDelete}>Delete</button>}
      </div>
      <SuccessMessage message={msg} />
      <div style={s.card}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 18 }}>{title}</div>
            <div style={{ color: T.muted, fontSize: 14, marginTop: 2 }}>{where}{staff && resident ? ` · ${resident.name}` : ""}</div>
            <div style={{ color: T.muted, fontSize: 14 }}>{inspWhen(insp)}{(so.inspector || insp.inspector) ? ` · ${L("Inspector", "Inspector")}: ${so.inspector || insp.inspector}` : ""}</div>
          </div>
          <InspResultBadge result={insp.result} lang={lang} />
        </div>
        {so.residentPresent === "Yes" && so.residentName && (
          <div style={{ marginTop: 14, padding: "10px 14px", background: T.bg, borderRadius: T.radiusSm, fontSize: 14 }}>
            {L("Reviewed and signed by", "Revisado y firmado por")} <span style={{ fontFamily: "Georgia, 'Times New Roman', serif", fontStyle: "italic", fontSize: 17 }}>{so.residentName}</span>
            {so.signedAt ? <span style={{ color: T.muted }}> · {ymd(new Date(so.signedAt))}</span> : null}
          </div>
        )}
        {so.residentPresent === "No" && <div style={{ marginTop: 14, fontSize: 14, color: T.muted }}>{L("The resident was not present for this inspection.", "El residente no estuvo presente en esta inspección.")}</div>}
        {(so.comments || (!hasForm && insp.notes)) && <div style={{ marginTop: 12, fontSize: 14 }}><strong>{L("Comments", "Comentarios")}:</strong> {so.comments || insp.notes}</div>}
      </div>

      {sum && type !== "move_in" && sum.flagged.length === 0 && (
        <div style={{ ...s.card, borderLeft: `3px solid ${T.success}`, fontSize: 14 }}>{L("No problems were found.", "No se encontraron problemas.")}</div>
      )}
      {sum && findingList(sum.resident, L("For the resident to take care of", "A cargo del residente"), "warn")}
      {sum && findingList(sum.repair, type === "move_in" ? L("In poor condition at move-in", "En mal estado al momento de la entrada") : L("BCLT will repair", "BCLT reparará"), type === "move_in" ? "warn" : "info")}
      {!hasForm && Array.isArray(insp.failedItems) && insp.failedItems.length > 0 && (
        <div style={s.card}>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 8 }}>{L("Items noted", "Puntos señalados")}</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14 }}>{insp.failedItems.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </div>
      )}

      {hasForm && form.sections.map((sec, si) => (
        <div key={si} style={{ ...s.card, padding: mobile ? 16 : 20 }}>
          <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>{es && sec.es ? sec.es : sec.name}</div>
          {sec.items.map(item => {
            const a = answers[item.key] || {};
            const [bg, fg] = inspTone(answerTone(a.value) === "none" ? "muted" : answerTone(a.value));
            return (
              <div key={item.key} style={{ padding: "8px 0", borderBottom: `1px solid ${T.borderLight}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
                  <div style={{ fontSize: 14, flex: 1 }}>{itemText(item)}</div>
                  {a.value ? (isChoice(item.kind) || item.kind === "photo" ? <span style={s.badge(bg, fg)}>{optionLabel(a.value, lang)}</span> : <span style={{ fontSize: 14, fontWeight: 600, textAlign: "right", maxWidth: "50%" }}>{a.value}</span>) : <span style={{ color: T.dim, fontSize: 13 }}>—</span>}
                </div>
                {a.notes && <div style={{ fontSize: 13, color: T.muted, marginTop: 3 }}>{a.notes}</div>}
                {(a.attachments || []).length > 0 && (
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 4 }}>
                    {a.attachments.map((att, ai) => <button key={ai} onClick={() => openPhoto(att)} style={{ background: "none", border: "none", padding: 0, color: T.accent, textDecoration: "underline", cursor: "pointer", fontSize: 13 }}>{L("Photo", "Foto")} {ai + 1}</button>)}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
      {isSkipped(insp) && <div style={{ fontSize: 13, color: T.muted }}>This inspection was skipped, so it left the Due list until the next one falls due.{isAdmin ? " Delete this record to put it back on the Due list." : ""}</div>}
      {!hasForm && !isSkipped(insp) && <div style={{ fontSize: 13, color: T.muted }}>{L("This is an older record. It was saved without an item-by-item form.", "Este es un registro anterior, guardado sin el formulario detallado.")}</div>}
    </div>
  );
};

// ── Carrying out an inspection ──
const InspectionRunner = ({ insp, unit, resident, mobile, inspectorOptions, onSave, onComplete, onClose }) => {
  const type = typeOf(insp);
  const editing = isDone(insp); // correcting a finished report: nothing is saved until "Save corrections"
  const form = useMemo(() => insp.responses?.form || buildForm(type, unit), [insp.id]);
  const [answers, setAnswers] = useState(() => insp.responses?.answers || {});
  const [openSec, setOpenSec] = useState(0);
  const [step, setStep] = useState("fill");
  const [saveState, setSaveState] = useState("saved"); // saved | unsaved | saving | error
  const [signoff, setSignoff] = useState(() => ({ inspector: insp.inspector || inspectorOptions[0] || "", residentPresent: "", residentName: "", comments: "", ...(insp.signoff || {}) }));
  const [skipRequest, setSkipRequest] = useState({});
  const [tellResident, setTellResident] = useState(true);
  const [allowBlank, setAllowBlank] = useState(false);
  const [extraOpen, setExtraOpen] = useState({});
  const [uploading, setUploading] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, showMsg] = useSuccess();
  const dirty = useRef(false);
  const stepTop = useRef(null);
  const firstStep = useRef(true);
  useEffect(() => { if (firstStep.current) { firstStep.current = false; return; } stepTop.current?.scrollIntoView?.({ block: "start" }); }, [step]);
  const latest = useRef({ answers, signoff });
  latest.current = { answers, signoff };

  const saveNow = async () => {
    if (editing || !dirty.current) return true;
    dirty.current = false;
    setSaveState("saving");
    try {
      await onSave({ result: "In progress", responses: { form, answers: latest.current.answers }, signoff: latest.current.signoff, inspector: latest.current.signoff.inspector || insp.inspector, startedAt: insp.startedAt || new Date().toISOString() });
      setSaveState(dirty.current ? "unsaved" : "saved");
      return true;
    } catch (err) {
      dirty.current = true;
      setSaveState("error");
      showMsg("Error: " + (err.message || "Could not save"));
      return false;
    }
  };
  // Save a couple of seconds after the last change, so a dropped connection or a closed tab loses little.
  useEffect(() => {
    if (editing || !dirty.current) return;
    setSaveState("unsaved");
    const timer = setTimeout(saveNow, 2000);
    return () => clearTimeout(timer);
  }, [answers, signoff]);

  const setAns = (key, field, val) => { dirty.current = true; setAnswers(prev => ({ ...prev, [key]: { ...(prev[key] || {}), [field]: val } })); };
  const setSign = (field, val) => { dirty.current = true; setSignoff(prev => ({ ...prev, [field]: val })); };
  const sum = summarize(form, answers, type);
  const pct = sum.total ? Math.round((sum.answered / sum.total) * 100) : 100;
  const goodValue = (kind) => ({ condition: "Good", check: "OK", yesNoNa: "Yes", passFlagFail: "Pass" }[kind]);
  const fillSection = (sec) => {
    dirty.current = true;
    setAnswers(prev => {
      const next = { ...prev };
      for (const item of sec.items) if (isChoice(item.kind) && !next[item.key]?.value) next[item.key] = { ...(next[item.key] || {}), value: goodValue(item.kind) };
      return next;
    });
  };
  const fillRestNA = () => {
    dirty.current = true;
    setAnswers(prev => {
      const next = { ...prev };
      for (const item of sum.unanswered) if (OPTIONS[item.kind].includes("N/A")) next[item.key] = { ...(next[item.key] || {}), value: "N/A" };
      return next;
    });
  };
  const addPhotos = async (key, files) => {
    setUploading(key);
    try {
      let current = latest.current.answers[key]?.attachments || [];
      for (const file of files) {
        const att = await uploadInspectionAttachment(file, insp.id, key);
        current = [...current, att];
        setAns(key, "attachments", current);
      }
    } catch (err) { showMsg("Error: photo not saved (" + (err.message || "upload failed") + ")"); }
    setUploading(null);
  };
  const removePhoto = async (key, idx) => {
    const current = answers[key]?.attachments || [];
    try { await deleteInspectionAttachment(current[idx].path); } catch { /* the file may already be gone */ }
    setAns(key, "attachments", current.filter((_, i) => i !== idx));
  };

  const where = `${unit?.propertyName ? `${unit.propertyName} · ` : ""}Unit ${insp.unit || unit?.number || ""}`;
  const saveLabel = editing ? "Not saved until you finish" : saveState === "saved" ? "All changes saved" : saveState === "saving" ? "Saving…" : saveState === "error" ? "Not saved — check your connection" : "Saving…";
  const blanks = sum.unanswered.length;
  const canNA = sum.unanswered.some(i => OPTIONS[i.kind].includes("N/A"));
  const signProblem =
    !signoff.inspector ? "Choose who carried out the inspection." :
    !signoff.residentPresent ? "Say whether the resident was present." :
    type === "move_in" && signoff.residentPresent === "Yes" && !String(signoff.residentName || "").trim() ? "Ask the resident to type their name to sign." : "";
  const blocked = (blanks > 0 && !allowBlank) || sum.missingNotes.length > 0 || !!signProblem;

  const finish = async () => {
    if (blocked || busy) return;
    setBusy(true);
    const now = new Date().toISOString();
    try {
      await onComplete({
        result: sum.result,
        responses: { form, answers },
        signoff: { ...signoff, signedAt: signoff.signedAt || now },
        inspector: signoff.inspector,
        startedAt: insp.startedAt || now,
        completedAt: insp.completedAt || now,
        date: editing ? insp.date : todayPT(),
        score: `${sum.answered}/${sum.total}`,
        failedItems: sum.flagged.map(i => `${i.section}: ${i.text}`),
        notes: signoff.comments || "",
      }, { requests: editing ? [] : sum.repair.filter(i => !skipRequest[i.key]), tellResident: !editing && tellResident && !!resident });
    } catch (err) {
      showMsg("Error: " + (err.message || "Could not save the inspection"));
      setBusy(false);
    }
  };

  const optBtn = (item, opt, a) => {
    const on = a.value === opt;
    const fg = inspTone(answerTone(opt) === "none" ? "muted" : answerTone(opt))[1];
    return (
      <button key={opt} onClick={() => setAns(item.key, "value", on ? "" : opt)} style={{
        flex: 1, minHeight: mobile ? 44 : 36, padding: "6px 4px", fontSize: 14, fontWeight: 600, borderRadius: T.radiusSm, cursor: "pointer", fontFamily: "inherit",
        border: `1px solid ${on ? fg : T.border}`, background: on ? fg : T.surface, color: on ? T.white : T.text,
      }}>{opt}</button>
    );
  };
  const renderItem = (item) => {
    const a = answers[item.key] || {};
    const opts = OPTIONS[item.kind];
    const photos = a.attachments || [];
    const showExtra = !opts || extraOpen[item.key] || !!a.notes || photos.length > 0 || isFlagged(a.value) || a.value === "Fair";
    const noteMissing = needsNote(a.value) && !String(a.notes || "").trim();
    return (
      <div key={item.key} style={{ padding: "12px 0", borderBottom: `1px solid ${T.borderLight}` }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "baseline", marginBottom: 8 }}>
          <div style={{ fontSize: 15, fontWeight: 500 }}>{item.text}</div>
          {!showExtra && <button onClick={() => setExtraOpen(p => ({ ...p, [item.key]: true }))} style={{ background: "none", border: "none", color: T.accent, cursor: "pointer", fontSize: 13, fontWeight: 600, whiteSpace: "nowrap", padding: 0 }}>+ Note / photo</button>}
        </div>
        {opts && <div style={{ display: "flex", gap: 6 }}>{opts.map(opt => optBtn(item, opt, a))}</div>}
        {item.kind === "text" && <input style={{ ...s.mInput(mobile), width: "100%" }} value={a.value || ""} onChange={e => setAns(item.key, "value", e.target.value)} placeholder="Enter details" />}
        {item.kind === "photo" && (
          <select style={{ ...s.mSelect(mobile), width: "100%" }} value={a.value || ""} onChange={e => setAns(item.key, "value", e.target.value)}>
            <option value="">Photo status…</option><option value="Ok">Photo taken — OK</option><option value="Issues noted">Photo taken — issues noted</option><option value="N/A">N/A</option>
          </select>
        )}
        {showExtra && (
          <div style={{ marginTop: 8 }}>
            <input style={{ ...s.mInput(mobile), width: "100%", borderColor: noteMissing ? T.danger : undefined }} value={a.notes || ""} onChange={e => setAns(item.key, "notes", e.target.value)} placeholder={noteMissing ? "Describe the problem (required)" : "Note (the resident can read this)"} />
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center", marginTop: 8 }}>
              {photos.map((att, ai) => (
                <span key={ai} style={{ ...s.badge(T.dimLight, T.text), display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 8px" }}>
                  Photo {ai + 1}
                  <button aria-label={`Remove photo ${ai + 1}`} onClick={() => removePhoto(item.key, ai)} style={{ background: "none", border: "none", color: T.danger, cursor: "pointer", padding: 0, fontSize: 14 }}>✕</button>
                </span>
              ))}
              <label style={{ color: T.accent, fontWeight: 600, fontSize: 14, cursor: "pointer" }}>
                {uploading === item.key ? "Uploading…" : "+ Add photo"}
                <input type="file" accept="image/*" multiple style={{ display: "none" }} disabled={!!uploading} onChange={e => { const files = [...(e.target.files || [])]; e.target.value = ""; if (files.length) addPhotos(item.key, files); }} />
              </label>
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <div style={{ ...s.card, padding: mobile ? 16 : 20, position: "sticky", top: mobile ? 56 : 0, zIndex: 5 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 16 }}>{typeLabel(insp)} inspection{editing ? " — correcting" : ""}</div>
            <div style={{ fontSize: 13, color: T.muted }}>{where}{resident ? ` · ${resident.name}` : ""}</div>
          </div>
          <div style={{ textAlign: "right", whiteSpace: "nowrap" }}>
            <div style={{ fontWeight: 700, fontSize: 18, color: pct === 100 ? T.success : T.accent }}>{sum.answered}/{sum.total}</div>
            <div style={{ fontSize: 12, color: saveState === "error" ? T.danger : T.muted }}>{saveLabel}</div>
          </div>
        </div>
        <div style={{ background: T.border, borderRadius: 4, height: 6, overflow: "hidden", marginTop: 10 }}>
          <div style={{ background: pct === 100 ? T.success : T.accent, height: "100%", width: `${pct}%`, transition: "width 0.3s" }} />
        </div>
      </div>
      <SuccessMessage message={msg} />
      <div ref={stepTop} style={{ scrollMarginTop: mobile ? 190 : 130 }} />

      {step === "fill" && (
        <div>
          {type === "annual" && <div style={{ fontSize: 13, color: T.muted, margin: "0 2px 12px" }}><strong>Repair</strong> = BCLT fixes it (becomes a maintenance request). <strong>Resident</strong> = the resident needs to take care of it.</div>}
          {type === "move_in" && <div style={{ fontSize: 13, color: T.muted, margin: "0 2px 12px" }}>Walk through with the resident. Anything marked <strong>Fair</strong> or <strong>Poor</strong> should have a note, and a photo where it helps.</div>}
          {form.sections.map((sec, si) => {
            const choice = sec.items.filter(i => isChoice(i.kind));
            const done = choice.filter(i => answers[i.key]?.value).length;
            const flagged = sec.items.filter(i => isFlagged(answers[i.key]?.value)).length;
            const open = openSec === si;
            const complete = choice.length > 0 && done === choice.length;
            return (
              <div key={si} style={{ ...s.card, padding: 0, marginBottom: 10, overflow: "hidden", borderColor: open ? T.accent : T.border }}>
                <button onClick={() => setOpenSec(open ? -1 : si)} style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: mobile ? "14px 16px" : "14px 20px", background: "transparent", border: "none", cursor: "pointer", fontFamily: "inherit", color: T.text, textAlign: "left" }}>
                  <span style={{ fontWeight: 700, fontSize: 15 }}>{sec.name}</span>
                  <span style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
                    {flagged > 0 && <span style={s.badge(T.warnDim, T.warn)}>{flagged} noted</span>}
                    {choice.length > 0 && <span style={{ color: complete ? T.success : T.muted, fontWeight: complete ? 700 : 400 }}>{complete ? "✓ " : ""}{done}/{choice.length}</span>}
                    <span style={{ color: T.muted }}>{open ? "▾" : "▸"}</span>
                  </span>
                </button>
                {open && (
                  <div style={{ padding: mobile ? "0 16px 16px" : "0 20px 18px" }}>
                    {choice.length > 0 && done < choice.length && (
                      <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "6px 12px", marginBottom: 4 }} onClick={() => fillSection(sec)}>Mark the rest “{goodValue(choice[0].kind)}”</button>
                    )}
                    {sec.items.map(renderItem)}
                    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                      {si < form.sections.length - 1
                        ? <button style={s.btn()} onClick={() => { setOpenSec(si + 1); }}>Next: {form.sections[si + 1].name}</button>
                        : <button style={s.btn()} onClick={() => setStep("review")}>Review and finish</button>}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 16 }}>
            <button style={s.btn()} onClick={() => setStep("review")}>Review and finish</button>
            <button style={s.btn("ghost")} onClick={async () => { if (editing) { onClose(); return; } if (await saveNow()) onClose(); }}>{editing ? "Cancel" : "Save and close"}</button>
          </div>
        </div>
      )}

      {step === "review" && (
        <div>
          {blanks > 0 && (
            <div style={{ ...s.card, borderLeft: `3px solid ${T.warn}` }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>{blanks} item{blanks === 1 ? "" : "s"} not answered</div>
              <div style={{ fontSize: 13, color: T.muted, marginBottom: 10 }}>{sum.unanswered.slice(0, 6).map(i => `${i.section}: ${i.text}`).join(" · ")}{blanks > 6 ? ` · and ${blanks - 6} more` : ""}</div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                <button style={s.btn("ghost")} onClick={() => setStep("fill")}>Go back and answer</button>
                {canNA && <button style={s.btn("ghost")} onClick={fillRestNA}>Mark the rest N/A</button>}
                <label style={{ fontSize: 14, display: "flex", gap: 6, alignItems: "center", cursor: "pointer" }}><input type="checkbox" checked={allowBlank} onChange={e => setAllowBlank(e.target.checked)} /> Finish with these left blank</label>
              </div>
            </div>
          )}
          {sum.missingNotes.length > 0 && (
            <div style={{ ...s.card, borderLeft: `3px solid ${T.danger}` }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>{sum.missingNotes.length} finding{sum.missingNotes.length === 1 ? " needs" : "s need"} a note</div>
              <div style={{ fontSize: 13, color: T.muted, marginBottom: 10 }}>{sum.missingNotes.map(i => `${i.section}: ${i.text}`).join(" · ")}</div>
              <button style={s.btn("ghost")} onClick={() => { setOpenSec(form.sections.findIndex(sec => sec.items.some(i => i.key === sum.missingNotes[0].key))); setStep("fill"); }}>Go back and describe</button>
            </div>
          )}

          <div style={s.card}>
            <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 10 }}>{type === "move_in" ? "Summary" : "Findings"}</div>
            {sum.flagged.length === 0 && <div style={{ fontSize: 14, color: T.muted }}>{type === "move_in" ? "Nothing was marked Poor." : "No problems found."}</div>}
            {sum.resident.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: T.warn, marginBottom: 4 }}>For the resident to take care of ({sum.resident.length})</div>
                {sum.resident.map(i => <div key={i.key} style={{ fontSize: 14, padding: "4px 0" }}>{i.section}: <strong>{i.text}</strong>{i.notes ? <span style={{ color: T.muted }}> — {i.notes}</span> : null}</div>)}
              </div>
            )}
            {sum.repair.length > 0 && (
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, color: T.info, marginBottom: 4 }}>{editing ? "Repairs noted" : "Create a maintenance request for"} ({sum.repair.length})</div>
                {sum.repair.map(i => (
                  <label key={i.key} style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 14, padding: "6px 0", cursor: editing ? "default" : "pointer" }}>
                    {!editing && <input type="checkbox" style={{ marginTop: 3 }} checked={!skipRequest[i.key]} onChange={e => setSkipRequest(p => ({ ...p, [i.key]: !e.target.checked }))} />}
                    <span>{i.section}: <strong>{i.text}</strong>{i.notes ? <span style={{ color: T.muted }}> — {i.notes}</span> : null}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <div style={s.card}>
            <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 12 }}>Sign-off</div>
            <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 14 }}>
              <div>
                <label style={s.label}>Inspection carried out by</label>
                <select style={{ ...s.mSelect(mobile), width: "100%" }} value={signoff.inspector} onChange={e => setSign("inspector", e.target.value)}>
                  <option value="">Select…</option>
                  {[...new Set([...inspectorOptions, signoff.inspector].filter(Boolean))].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
              <div>
                <label style={s.label}>Was the resident present?</label>
                <div style={{ display: "flex", gap: 8 }}>
                  {["Yes", "No"].map(v => (
                    <button key={v} onClick={() => setSign("residentPresent", v)} style={{ flex: 1, minHeight: mobile ? 44 : 38, borderRadius: T.radiusSm, cursor: "pointer", fontFamily: "inherit", fontWeight: 600, fontSize: 14, border: `1px solid ${signoff.residentPresent === v ? T.accent : T.border}`, background: signoff.residentPresent === v ? T.accent : T.surface, color: signoff.residentPresent === v ? T.white : T.text }}>{v}</button>
                  ))}
                </div>
              </div>
            </div>
            {signoff.residentPresent === "Yes" && (type === "move_in" ? (
              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 13, color: T.muted, marginBottom: 8 }}>Hand the device to the resident. By typing their name they confirm they walked through the home and this report describes its condition at move-in.</div>
                <SignaturePad mobile={mobile} label={`Resident signature${resident ? ` (${resident.name})` : ""}`} value={signoff.residentName || ""} onChange={v => setSign("residentName", v)} />
              </div>
            ) : (
              <div style={{ marginBottom: 14 }}>
                <label style={s.label}>Resident’s name (optional)</label>
                <input style={{ ...s.mInput(mobile), width: "100%" }} value={signoff.residentName || ""} onChange={e => setSign("residentName", e.target.value)} placeholder={resident?.name || ""} />
              </div>
            ))}
            <label style={s.label}>Overall comments</label>
            <textarea style={{ ...s.mInput(mobile), width: "100%", minHeight: 70, fontFamily: "inherit", resize: "vertical" }} value={signoff.comments || ""} onChange={e => setSign("comments", e.target.value)} placeholder="Anything else worth recording. The resident can read this." />
            {resident && !editing && (
              <label style={{ fontSize: 14, display: "flex", gap: 8, alignItems: "center", cursor: "pointer", marginTop: 14 }}>
                <input type="checkbox" checked={tellResident} onChange={e => setTellResident(e.target.checked)} /> Tell the resident the report is ready in HomeBase
              </label>
            )}
          </div>

          {signProblem && blanks === 0 && sum.missingNotes.length === 0 && <div style={{ fontSize: 14, color: T.warn, marginBottom: 10 }}>{signProblem}</div>}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <button style={{ ...s.btn(), opacity: blocked || busy ? 0.5 : 1 }} disabled={blocked || busy} onClick={finish}>{busy ? "Saving…" : editing ? "Save corrections" : "Complete inspection"}</button>
            <button style={s.btn("ghost")} onClick={() => setStep("fill")}>Back to the checklist</button>
            {!editing && <button style={s.btn("ghost")} onClick={async () => { if (await saveNow()) onClose(); }}>Save and close</button>}
          </div>
        </div>
      )}
    </div>
  );
};

// ── Scheduling (or starting straight away) ──
const InspectionScheduleForm = ({ mobile, units, residents, prefill, inspectorOptions, defaultInspector, onCancel, onSubmit }) => {
  const [f, setF] = useState(() => ({ type: prefill?.type || "", unitId: prefill?.unitId || "", residentId: prefill?.residentId || "", date: addDays(todayPT(), 2), timeWindow: "", inspector: defaultInspector || inspectorOptions[0] || "", notify: true }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const unit = units.find(u => u._uuid === f.unitId) || null;
  const occupants = unit ? residents.filter(r => r.unitId === unit._uuid && (r.status || "active") === "active") : [];
  const resident = occupants.find(r => r._uuid === f.residentId) || (occupants.length === 1 ? occupants[0] : null);
  const isRv = !!unit && (unit.is_rv || unit.unit_type === "rv");
  const shortNotice = f.notify && resident && f.date && f.date < addDays(todayPT(), 1);
  const submit = async (startNow) => {
    if (!f.type) { setError("Choose the kind of inspection."); return; }
    if (!unit) { setError("Choose the unit."); return; }
    if (!startNow && !f.date) { setError("Choose a date."); return; }
    if (occupants.length > 1 && !resident) { setError("Choose which resident this inspection is for."); return; }
    if (f.type === "move_in" && !resident) { setError("A move-in inspection needs a resident. Add the resident to this unit first."); return; }
    setError(""); setBusy(true);
    try { await onSubmit({ ...f, residentId: resident?._uuid || "" }, startNow); }
    catch (err) { setError(err.message || "Could not save the inspection."); setBusy(false); }
  };
  return (
    <div style={s.card}>
      <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 14 }}>New inspection</div>
      <label style={s.label}>Kind of inspection</label>
      <div style={{ display: "grid", gridTemplateColumns: mobile ? "1fr" : "1fr 1fr", gap: 10, marginBottom: 16 }}>
        {INSPECTION_TYPES.map(t => {
          const on = f.type === t.id;
          return (
            <button key={t.id} onClick={() => setF(p => ({ ...p, type: t.id }))} style={{ textAlign: "left", padding: "12px 14px", borderRadius: T.radiusSm, cursor: "pointer", fontFamily: "inherit", color: T.text, border: `1px solid ${on ? T.accent : T.border}`, background: on ? T.accentDim : T.surface, boxShadow: on ? `inset 0 0 0 1px ${T.accent}` : "none" }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>{on ? "● " : "○ "}{t.label}</div>
              <div style={{ fontSize: 13, color: T.muted, marginTop: 2 }}>{t.blurb}</div>
            </button>
          );
        })}
      </div>
      <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 14 }}>
        <div>
          <label style={s.label}>Unit</label>
          <select style={{ ...s.mSelect(mobile), width: "100%" }} value={f.unitId} onChange={e => setF(p => ({ ...p, unitId: e.target.value, residentId: "" }))}>
            <option value="">Select unit…</option>
            {units.map(u => {
              const occ = residents.filter(r => r.unitId === u._uuid && (r.status || "active") === "active");
              return <option key={u._uuid} value={u._uuid}>{u.propertyName ? `${u.propertyName} — ` : ""}Unit {u.number} — {occ.length ? occ.map(r => r.name).join(", ") : "Vacant"}</option>;
            })}
          </select>
        </div>
        {occupants.length > 1 && (
          <div>
            <label style={s.label}>Resident</label>
            <select style={{ ...s.mSelect(mobile), width: "100%" }} value={f.residentId} onChange={e => setF(p => ({ ...p, residentId: e.target.value }))}>
              <option value="">Select resident…</option>
              {occupants.map(r => <option key={r._uuid} value={r._uuid}>{r.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label style={s.label}>Inspector</label>
          <select style={{ ...s.mSelect(mobile), width: "100%" }} value={f.inspector} onChange={e => setF(p => ({ ...p, inspector: e.target.value }))}>
            {[...new Set([...inspectorOptions, "External Vendor"])].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </div>
        <div><label style={s.label}>Date</label><input style={s.mInput(mobile)} type="date" value={f.date} onChange={e => setF(p => ({ ...p, date: e.target.value }))} /></div>
        <div><label style={s.label}>Time or window (optional)</label><input style={s.mInput(mobile)} placeholder="e.g. 9am–12pm" value={f.timeWindow} onChange={e => setF(p => ({ ...p, timeWindow: e.target.value }))} /></div>
      </div>
      {unit && (f.type === "rv_annual" || f.type === "rv_quarterly") && !isRv && <div style={{ fontSize: 13, color: T.warn, marginBottom: 10 }}>This unit is not marked as an RV. You can still use the RV form.</div>}
      {unit && f.type === "annual" && isRv && <div style={{ fontSize: 13, color: T.warn, marginBottom: 10 }}>This unit is an RV. The Annual RV form usually fits better.</div>}
      {resident && (
        <label style={{ fontSize: 14, display: "flex", gap: 8, alignItems: "center", cursor: "pointer", marginBottom: 6 }}>
          <input type="checkbox" checked={f.notify} onChange={e => setF(p => ({ ...p, notify: e.target.checked }))} /> Send {resident.firstName || "the resident"} a notice when scheduling (email and portal message)
        </label>
      )}
      {shortNotice && <div style={{ fontSize: 13, color: T.warn, marginBottom: 6 }}>That is less than 24 hours’ notice. Make sure the resident has agreed to the time.</div>}
      {error && <div style={{ color: T.danger, fontSize: 14, margin: "8px 0" }}>{error}</div>}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
        <button style={{ ...s.btn(), opacity: busy ? 0.6 : 1 }} disabled={busy} onClick={() => submit(false)}>{busy ? "Saving…" : "Schedule"}</button>
        <button style={s.btn("ghost")} disabled={busy} onClick={() => submit(true)}>Start it now</button>
        <button style={s.btn("ghost")} disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
};

// ── Government / lender inspections of a whole property (unchanged) ──
const RegulatoryInspections = ({ mobile, isAdmin, selectedProperty, onScheduleReg, onUpdateReg, onDeleteReg }) => {
  const [tab, setTab] = useState("Upcoming");
  const [success, showSuccess] = useSuccess();
  const [regSchedForm, setRegSchedForm] = useState({ type: "HQS", authority: "", propertyId: "", date: "", timeWindow: "", nextDue: "", units: "", notifyResidents: true });
  const [selectedReg, setSelectedReg] = useState(null);
  const [regUpdateForm, setRegUpdateForm] = useState({ result: "Pass", date: "", score: "", deficiencies: "0", nextDue: "" });
  const regInsp = selectedProperty && selectedProperty !== "all"
    ? LIVE_REG_INSPECTIONS.filter(i => i.propertyId === selectedProperty)
    : LIVE_REG_INSPECTIONS;
  return (
    <div>
      <TabBar tabs={isAdmin ? ["Upcoming", "Log", "Schedule"] : ["Upcoming", "Log"]} active={tab} onChange={setTab} mobile={mobile} />
      <SuccessMessage message={success} />
      {/* Regulatory — admin only */}
      {/* ────────────────────────── REGULATORY ────────────────────────── */}
      {tab === "Upcoming" && (() => {
        const today = new Date(todayPT());
        // Effective due date = nextDue if set, otherwise inspection date (for scheduled/future-dated ones)
        const effectiveDate = (i) => i.nextDue || (i.result === "Scheduled" ? i.date : null);
        const upcoming = regInsp
          .filter(i => { const d = effectiveDate(i); return d && new Date(d) >= today; })
          .sort((a, b) => new Date(effectiveDate(a)) - new Date(effectiveDate(b)));
        const overdue = regInsp
          .filter(i => { const d = effectiveDate(i); return d && new Date(d) < today && i.result !== "Pass"; })
          .sort((a, b) => new Date(effectiveDate(a)) - new Date(effectiveDate(b)));
        return (
          <div>
            {overdue.length > 0 && (
              <div style={{ ...s.card, borderLeft: `3px solid ${T.danger}`, marginBottom: 16 }}>
                <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15, color: T.danger }}>⚠ Overdue ({overdue.length})</div>
                <SortableTable mobile={mobile} columns={[
                  { key: "_when", label: "Was Due", render: (_, row) => <span style={{ color: T.danger, fontWeight: 600 }}>{effectiveDate(row)}{row.timeWindow ? ` · ${row.timeWindow}` : ""}</span>, sortValue: row => effectiveDate(row) || "" },
                  { key: "type", label: "Type", render: v => <span style={{ fontWeight: 600 }}>{v}</span> },
                  { key: "authority", label: "Authority" },
                  { key: "propertyId", label: "Property", render: v => LIVE_PROPERTIES.find(p => p.id === v)?.name || v || "—" },
                ]} data={overdue} onRowClick={row => { setSelectedReg(row); setRegUpdateForm({ result: "Pass", date: todayPT(), timeWindow: row.timeWindow || "", score: row.score || "", deficiencies: String(row.deficiencies || 0), nextDue: "" }); }} />
              </div>
            )}
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Upcoming Regulatory Inspections ({upcoming.length})</div>
              {upcoming.length === 0 ? (
                <EmptyState icon="📋" text="Nothing on the books. Use the Schedule tab to add one." />
              ) : (
                <SortableTable mobile={mobile} columns={[
                  { key: "_when", label: "Date / Time", render: (_, row) => <span style={{ fontWeight: 600 }}>{effectiveDate(row)}{row.timeWindow ? ` · ${row.timeWindow}` : ""}</span>, sortValue: row => effectiveDate(row) || "" },
                  { key: "type", label: "Type" },
                  { key: "authority", label: "Authority" },
                  { key: "propertyId", label: "Property", render: v => LIVE_PROPERTIES.find(p => p.id === v)?.name || v || "—", filterOptions: [...new Set(upcoming.map(i => LIVE_PROPERTIES.find(p => p.id === i.propertyId)?.name).filter(Boolean))] },
                  { key: "units", label: "Units", render: v => v || "—" },
                  { key: "result", label: "Status", render: v => <Badge status={v === "Scheduled" ? "todo" : v.toLowerCase()} /> },
                ]} data={upcoming} onRowClick={row => { setSelectedReg(row); setRegUpdateForm({ result: row.result === "Scheduled" ? "Pass" : row.result, date: row.date || todayPT(), timeWindow: row.timeWindow || "", score: row.score || "", deficiencies: String(row.deficiencies || 0), nextDue: row.nextDue || "" }); }} />
              )}
            </div>
          </div>
        );
      })()}

      {tab === "Log" && (
        <div style={s.card}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Regulatory Inspection Log</div>
            <ExportButton mobile={mobile} onClick={() => generateCSV(
              [{ label: "Type", key: "type" }, { label: "Authority", key: "authority" }, { label: "Property", key: "propertyId", exportValue: r => LIVE_PROPERTIES.find(p => p.id === r.propertyId)?.name || r.propertyId }, { label: "Last Date", key: "date" }, { label: "Result", key: "result" }, { label: "Score", key: "score" }, { label: "Next Due", key: "nextDue" }, { label: "Deficiencies", key: "deficiencies" }],
              regInsp, "regulatory_inspections"
            )} />
          </div>
          <SortableTable
            mobile={mobile}
            columns={[
              { key: "type", label: "Type", render: v => <span style={{ fontWeight: 600 }}>{v}</span>, filterOptions: [...new Set(regInsp.map(i => i.type))] },
              { key: "authority", label: "Authority" },
              { key: "propertyId", label: "Property", render: v => LIVE_PROPERTIES.find(p => p.id === v)?.name || v || "—", filterOptions: [...new Set(regInsp.map(i => LIVE_PROPERTIES.find(p => p.id === i.propertyId)?.name).filter(Boolean))] },
              { key: "date", label: "Date", render: (v, row) => v ? <span>{v}{row.timeWindow ? <span style={{ color: T.dim, fontSize: 13 }}> · {row.timeWindow}</span> : ""}</span> : "—" },
              { key: "result", label: "Result", render: v => <span style={s.badge(v === "Pass" ? T.successDim : v === "Scheduled" ? T.accentDim : T.dangerDim, v === "Pass" ? T.success : v === "Scheduled" ? T.accent : T.danger)}>{v}</span>, filterOptions: ["Pass", "Fail", "Scheduled"], filterValue: row => row.result },
              { key: "score", label: "Score", render: v => v || "—", filterable: false },
              { key: "nextDue", label: "Next Due", tdStyle: row => ({ color: row.nextDue && new Date(row.nextDue) < new Date() ? T.warn : T.text, fontWeight: row.nextDue && new Date(row.nextDue) < new Date() ? 600 : 400 }) },
              { key: "deficiencies", label: "Deficiencies", render: v => v > 0 ? <span style={s.badge(T.dangerDim, T.danger)}>{v}</span> : <span style={{ color: T.dim }}>0</span>, sortValue: row => row.deficiencies, filterable: false },
            ]}
            data={regInsp}
            onRowClick={row => { setSelectedReg(row); setRegUpdateForm({ result: row.result === "Scheduled" ? "Pass" : row.result, date: row.date || todayPT(), timeWindow: row.timeWindow || "", score: row.score || "", deficiencies: String(row.deficiencies || 0), nextDue: row.nextDue || "" }); }}
          />
        </div>
      )}

      {tab === "Schedule" && isAdmin && (
        <div style={s.card}>
          <div style={{ fontWeight: 700, marginBottom: 16, fontSize: 15 }}>Schedule a Regulatory Inspection</div>
          <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
            <div>
              <label style={s.label}>Type *</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={regSchedForm.type} onChange={e => setRegSchedForm(p => ({ ...p, type: e.target.value }))}>
                {["HQS", "REAC/NSPIRE", "Fire & Safety", "LIHTC Compliance", "Lead-Based Paint", "Marin County HHS", "EHS", "MHA", "Other"].map(t => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <label style={s.label}>Authority</label>
              <input style={{ ...s.mInput(mobile), width: "100%" }} placeholder="e.g. Marin County Housing Authority" value={regSchedForm.authority} onChange={e => setRegSchedForm(p => ({ ...p, authority: e.target.value }))} />
            </div>
            <div>
              <label style={s.label}>Property *</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={regSchedForm.propertyId} onChange={e => setRegSchedForm(p => ({ ...p, propertyId: e.target.value }))}>
                <option value="">Select property...</option>
                {LIVE_PROPERTIES.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label style={s.label}>Inspection Date *</label>
              <input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={regSchedForm.date} onChange={e => setRegSchedForm(p => ({ ...p, date: e.target.value }))} />
            </div>
            <div>
              <label style={s.label}>Time / Window</label>
              <input style={{ ...s.mInput(mobile), width: "100%" }} placeholder="e.g. 9am–12pm or 10:30 AM" value={regSchedForm.timeWindow} onChange={e => setRegSchedForm(p => ({ ...p, timeWindow: e.target.value }))} />
            </div>
            <div>
              <label style={s.label}>Next Due (after this one)</label>
              <input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={regSchedForm.nextDue} onChange={e => setRegSchedForm(p => ({ ...p, nextDue: e.target.value }))} />
            </div>
            <div>
              <label style={s.label}>Units to Inspect</label>
              <input type="number" min="0" style={{ ...s.mInput(mobile), width: "100%" }} placeholder="e.g. 42 or leave blank" value={regSchedForm.units} onChange={e => setRegSchedForm(p => ({ ...p, units: e.target.value }))} />
            </div>
          </div>
          <div style={{ marginBottom: 14, padding: 12, background: T.bg, borderRadius: T.radiusSm }}>
            <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", fontSize: 14 }}>
              <input type="checkbox" checked={regSchedForm.notifyResidents} onChange={e => setRegSchedForm(p => ({ ...p, notifyResidents: e.target.checked }))} />
              <span><strong>Notify residents of this property</strong> — emails (and texts, if phone on file) every resident with date, type, and authority</span>
            </label>
          </div>
          <button disabled={!regSchedForm.type || !regSchedForm.propertyId || !regSchedForm.date} style={s.btn()} onClick={async () => {
            try {
              const sched = {
                propertyId: regSchedForm.propertyId,
                type: regSchedForm.type,
                authority: regSchedForm.authority || regSchedForm.type,
                date: regSchedForm.date,
                timeWindow: regSchedForm.timeWindow || null,
                nextDue: regSchedForm.nextDue || null,
                units: regSchedForm.units ? parseInt(regSchedForm.units, 10) : null,
                result: "Scheduled",
                deficiencies: 0,
                notifyResidents: regSchedForm.notifyResidents,
              };
              await onScheduleReg(sched);
              showSuccess(regSchedForm.notifyResidents ? "Scheduled — residents notified" : "Scheduled");
              setRegSchedForm({ type: "HQS", authority: "", propertyId: "", date: "", timeWindow: "", nextDue: "", units: "", notifyResidents: true });
            } catch (err) { showSuccess("Error: " + (err.message || "Failed to schedule")); }
          }}>Schedule Inspection</button>
        </div>
      )}

      {/* Regulatory detail / record modal */}
      {selectedReg && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={() => setSelectedReg(null)}>
          <div style={{ ...s.card, maxWidth: 560, width: "100%", maxHeight: "90vh", overflowY: "auto" }} onClick={e => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h2 style={{ margin: 0, fontSize: 18 }}>{selectedReg.type} · {LIVE_PROPERTIES.find(p => p.id === selectedReg.propertyId)?.name || selectedReg.propertyId}</h2>
              <button style={{ background: "none", border: "none", fontSize: 20, cursor: "pointer", color: T.text }} onClick={() => setSelectedReg(null)}>×</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: mobile ? "1fr" : "1fr 1fr", gap: 10, padding: 12, background: T.bg, borderRadius: T.radiusSm, marginBottom: 16, fontSize: 13 }}>
              <div><span style={{ color: T.muted }}>Authority:</span> <strong>{selectedReg.authority || "—"}</strong></div>
              <div><span style={{ color: T.muted }}>Date:</span> <strong>{selectedReg.date || "—"}{selectedReg.timeWindow ? ` · ${selectedReg.timeWindow}` : ""}</strong></div>
              <div><span style={{ color: T.muted }}>Status:</span> <Badge status={selectedReg.result === "Scheduled" ? "todo" : (selectedReg.result || "").toLowerCase()} /></div>
              <div><span style={{ color: T.muted }}>Units:</span> <strong>{selectedReg.units || "—"}</strong></div>
              <div><span style={{ color: T.muted }}>Next Due:</span> <strong>{selectedReg.nextDue || "—"}</strong></div>
              <div><span style={{ color: T.muted }}>Deficiencies:</span> <strong>{selectedReg.deficiencies || 0}</strong></div>
            </div>
            {isAdmin && (
              <>
                <div style={{ fontWeight: 700, marginBottom: 12, fontSize: 15 }}>Record Results</div>
                <div style={{ ...s.grid("1fr 1fr", mobile), gap: 12, marginBottom: 14 }}>
                  <div>
                    <label style={s.label}>Result</label>
                    <select style={{ ...s.mSelect(mobile), width: "100%" }} value={regUpdateForm.result} onChange={e => setRegUpdateForm(p => ({ ...p, result: e.target.value }))}>
                      <option value="Pass">Pass</option>
                      <option value="Fail">Fail</option>
                      <option value="Scheduled">Scheduled</option>
                    </select>
                  </div>
                  <div>
                    <label style={s.label}>Inspection Date</label>
                    <input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={regUpdateForm.date} onChange={e => setRegUpdateForm(p => ({ ...p, date: e.target.value }))} />
                  </div>
                  <div>
                    <label style={s.label}>Time / Window</label>
                    <input style={{ ...s.mInput(mobile), width: "100%" }} placeholder="e.g. 9am–12pm" value={regUpdateForm.timeWindow || ""} onChange={e => setRegUpdateForm(p => ({ ...p, timeWindow: e.target.value }))} />
                  </div>
                  <div>
                    <label style={s.label}>Score (optional)</label>
                    <input style={{ ...s.mInput(mobile), width: "100%" }} placeholder="e.g. 88" value={regUpdateForm.score} onChange={e => setRegUpdateForm(p => ({ ...p, score: e.target.value }))} />
                  </div>
                  <div>
                    <label style={s.label}>Deficiencies</label>
                    <input type="number" min="0" style={{ ...s.mInput(mobile), width: "100%" }} value={regUpdateForm.deficiencies} onChange={e => setRegUpdateForm(p => ({ ...p, deficiencies: e.target.value }))} />
                  </div>
                  <div style={{ gridColumn: mobile ? "1" : "1 / -1" }}>
                    <label style={s.label}>Next Due Date</label>
                    <input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={regUpdateForm.nextDue} onChange={e => setRegUpdateForm(p => ({ ...p, nextDue: e.target.value }))} />
                  </div>
                </div>
                <div style={{ display: "flex", gap: 10, justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ display: "flex", gap: 10 }}>
                    <button style={s.btn()} onClick={async () => {
                      try {
                        await onUpdateReg(selectedReg.id, {
                          result: regUpdateForm.result,
                          date: regUpdateForm.date || null,
                          timeWindow: regUpdateForm.timeWindow || null,
                          score: regUpdateForm.score ? parseInt(regUpdateForm.score, 10) : null,
                          deficiencies: parseInt(regUpdateForm.deficiencies, 10) || 0,
                          nextDue: regUpdateForm.nextDue || null,
                        });
                        showSuccess("Inspection updated");
                        setSelectedReg(null);
                      } catch (err) { showSuccess("Error: " + err.message); }
                    }}>Save</button>
                    <button style={s.btn("ghost")} onClick={() => setSelectedReg(null)}>Cancel</button>
                  </div>
                  {onDeleteReg && (
                    <button style={{ ...s.btn("ghost"), color: T.danger }} onClick={async () => {
                      if (!confirm(`Delete this ${selectedReg.type} inspection?`)) return;
                      try {
                        await onDeleteReg(selectedReg.id);
                        showSuccess("Deleted");
                        setSelectedReg(null);
                      } catch (err) { showSuccess("Error: " + err.message); }
                    }}>Delete</button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// ── The resident's own inspections ──
const ResidentInspections = ({ mobile, rows, rc, units, savedChecklists }) => {
  const { t, lang } = useI18n();
  const [viewingId, setViewingId] = useState(null);
  const unitOf = (row) => units.find(u => u._uuid === row.unitId) || units.find(u => u.number === row.unit && u.propertyId === row.propertyId) || { number: row.unit };
  const upcoming = rows.filter(i => i.result === "Scheduled").sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const past = rows.filter(isDone).sort((a, b) => (b.date || "").localeCompare(a.date || ""));
  const viewing = viewingId && rows.find(i => i.id === viewingId);
  if (viewing) return <InspectionReport insp={viewing} unit={unitOf(viewing)} legacyChecklist={legacyChecklistFor(viewing, savedChecklists)} mobile={mobile} lang={lang} onBack={() => setViewingId(null)} />;
  return (
    <div>
      <h1 style={s.sectionTitle}>{t("insp_title")}</h1>
      <p style={s.sectionSub}>{t("insp_subtitle2")}</p>
      <div style={s.card}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 10 }}>{t("insp_upcoming")}</div>
        {upcoming.length === 0 && <div style={{ color: T.muted, fontSize: 14 }}>{t("insp_none_upcoming")}</div>}
        {upcoming.map(i => (
          <div key={i.id} style={{ padding: "12px 0", borderBottom: `1px solid ${T.borderLight}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
              <div style={{ fontWeight: 600 }}>{typeLabel(i, lang)}</div>
              <div style={{ fontWeight: 600, color: T.accent }}>{inspWhen(i)}</div>
            </div>
            {i.inspector && <div style={{ fontSize: 13, color: T.muted }}>{t("insp_col_inspector")}: {i.inspector}</div>}
            <div style={{ fontSize: 13, color: T.muted, marginTop: 4 }}>{t(typeOf(i) === "move_in" ? "insp_expect_move_in" : "insp_expect_annual")}</div>
          </div>
        ))}
      </div>
      <div style={s.card}>
        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 10 }}>{t("insp_past")}</div>
        {past.length === 0 && <div style={{ color: T.muted, fontSize: 14 }}>{t("insp_none_past")}</div>}
        {past.map(i => (
          <button key={i.id} onClick={() => setViewingId(i.id)} style={{ width: "100%", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, padding: "12px 0", background: "transparent", border: "none", borderBottom: `1px solid ${T.borderLight}`, cursor: "pointer", fontFamily: "inherit", color: T.text, textAlign: "left" }}>
            <span><span style={{ fontWeight: 600 }}>{typeLabel(i, lang)}</span><span style={{ color: T.muted, fontSize: 13, display: "block" }}>{i.date}</span></span>
            <span style={{ display: "flex", gap: 10, alignItems: "center" }}><InspResultBadge result={i.result} lang={lang} /><span style={{ color: T.accent, fontSize: 13, fontWeight: 600 }}>{t("insp_view_report")}</span></span>
          </button>
        ))}
      </div>
    </div>
  );
};

// Older RV checklists were saved in their own table; the schedule row only
// mentions the checklist's code in its notes.
const legacyChecklistFor = (row, savedChecklists = []) => {
  if (row?.responses?.answers) return null;
  const m = /Checklist (CL-\d+)/.exec(row?.notes || "");
  return (m && savedChecklists.find(c => c.id === m[1])) || null;
};

const Inspections = ({ role, mobile, unitInspections, onSchedule, onUpdate, onDelete, rc, selectedProperty, allUnits = [], savedChecklists = [], staffMembers = [], onScheduleReg, onUpdateReg, onDeleteReg, onCreateRequest, staffName = "" }) => {
  const isResident = role === "resident";
  const isAdmin = role === "admin";
  const [tab, setTab] = useState("To do");
  // These messages say whether a notice or a request actually went out, so
  // they stay up longer than the usual three seconds.
  const [success, setSuccess] = useState(null);
  const showSuccess = (text) => { setSuccess(text); setTimeout(() => setSuccess(cur => (cur === text ? null : cur)), 10000); };
  const [scheduling, setScheduling] = useState(null);   // null | prefill object
  const [activeId, setActiveId] = useState(null);       // being carried out or corrected
  const [viewingId, setViewingId] = useState(null);     // report open
  const [editRow, setEditRow] = useState(null);         // reschedule dialog
  const [showAllDue, setShowAllDue] = useState(false);
  const pageTop = useRef(null);
  useEffect(() => { pageTop.current?.scrollIntoView?.({ block: "start" }); }, [activeId, viewingId]);
  // The form opens at the top of the page; bring it into view when it is
  // opened from further down (the Due list). The page scrolls inside the app
  // frame, so window.scrollTo does nothing here.
  const formTop = useRef(null);
  useEffect(() => { if (scheduling) formTop.current?.scrollIntoView?.({ block: "start", behavior: "smooth" }); }, [scheduling]);

  const inspectorOptions = useMemo(() => {
    const list = (staffMembers || []).filter(m => m && m.active !== false && ["admin", "maintenance", "property_manager"].includes(m.role)).map(m => m.name).filter(Boolean);
    return Array.from(new Set(list));
  }, [staffMembers]);
  const units = useMemo(() => (selectedProperty && selectedProperty !== "all" ? allUnits.filter(u => u.propertyId === selectedProperty) : allUnits), [allUnits, selectedProperty]);
  const residents = useMemo(() => LIVE_RESIDENTS.map(r => ({ ...r, moveIn: LIVE_RESIDENTS_EXTENDED[r.id]?.moveIn || null })), [unitInspections, allUnits]);
  const unitOf = (row) => allUnits.find(u => u._uuid === row.unitId) || allUnits.find(u => u.number === row.unit && u.propertyId === row.propertyId) || { number: row.unit, propertyId: row.propertyId, propertyName: LIVE_PROPERTIES.find(p => p.id === row.propertyId)?.name || "" };
  const residentOf = (row) => (row.residentId && residents.find(r => r._uuid === row.residentId)) || null;

  if (isResident) {
    const me = LIVE_RESIDENTS.find(r => r.id === rc?.id);
    const mine = unitInspections.filter(i => i.residentId ? i.residentId === me?._uuid : false);
    return <ResidentInspections mobile={mobile} rows={mine} rc={rc} units={allUnits} savedChecklists={savedChecklists} />;
  }

  const today = todayPT();
  const open = unitInspections.filter(isOpen).sort((a, b) => (a.date || "").localeCompare(b.date || ""));
  const done = unitInspections.filter(isDone);
  const due = dueInspections({ units, residents, inspections: unitInspections, today });
  const active = activeId && unitInspections.find(i => i.id === activeId);
  const viewing = viewingId && unitInspections.find(i => i.id === viewingId);
  const whereOf = (row) => { const u = unitOf(row); return `${u.propertyName ? `${u.propertyName} · ` : ""}Unit ${row.unit || u.number || ""}`; };

  const submitSchedule = async (f, startNow) => {
    const unit = allUnits.find(u => u._uuid === f.unitId);
    const resident = residents.find(r => r._uuid === f.residentId) || null;
    const kind = inspectionType(f.type);
    const code = `UI-${Date.now().toString(36)}`;
    const saved = await onSchedule({
      id: code, code, type: f.type, category: kind.category,
      unitId: unit._uuid, unit: unit.number, propertyId: unit.propertyId, residentId: resident?._uuid || null,
      date: startNow ? today : f.date, timeWindow: startNow ? "" : (f.timeWindow || ""), inspector: f.inspector,
      result: "Scheduled", score: null, failedItems: [], notes: "",
    });
    setScheduling(null);
    if (startNow) { setActiveId(saved?.id || code); return; }
    let outcome = "";
    if (f.notify && resident) {
      const propName = unit.propertyName || "your building";
      const when = `${f.date}${f.timeWindow ? `, ${f.timeWindow}` : ""}`;
      const what = `${kind.label.toLowerCase()} inspection`;
      const subject = `Notice: ${what} of your home on ${f.date}`;
      const plain = `This is notice that BCLT will carry out a ${what} of your home (Unit ${unit.number}, ${propName}) on ${when}.${f.inspector ? `\n\nThe inspection will be done by ${f.inspector}.` : ""}\n\nYou are welcome to be there. If the time does not work, reply here or contact the BCLT office to change it.`;
      const html = `<p>Hi${resident.firstName ? ` ${inspEsc(resident.firstName)}` : ""},</p><p>This is notice that BCLT will carry out a <strong>${inspEsc(what)}</strong> of your home (Unit ${inspEsc(unit.number)}, ${inspEsc(propName)}) on <strong>${inspEsc(when)}</strong>.</p>${f.inspector ? `<p>The inspection will be done by ${inspEsc(f.inspector)}.</p>` : ""}<p>You are welcome to be there. If the time does not work, reply to this email or contact the BCLT office to change it.</p><p>Thanks,<br>The BCLT Team</p>`;
      const r = await sendInspectionNotice(resident, subject, plain, html);
      outcome = ` — ${noticeOutcome(r, resident)}`;
      if (r.portalOk || r.emailOk) onUpdate(saved?.id || code, { notifiedAt: new Date().toISOString() }).catch(() => {});
    }
    showSuccess(`${outcome.includes("did NOT") ? "Error: " : ""}Inspection scheduled${outcome}`);
  };

  const completeInspection = async (row, changes, { requests, tellResident }) => {
    const wasDone = isDone(row);
    await onUpdate(row.id, changes);
    const unit = unitOf(row);
    const resident = residentOf(row);
    let made = 0;
    for (const f of requests) {
      const ok = onCreateRequest && await onCreateRequest({
        unit: row.unit || unit.number, propertyId: row.propertyId || unit.propertyId,
        category: maintenanceCategory(`${f.section} ${f.text}`), priority: "routine",
        description: `${f.section}: ${f.text}${f.notes ? ` — ${f.notes}` : ""} (found at the ${typeLabel(row).toLowerCase()} inspection on ${changes.date})`,
        source: "staff", requesterName: changes.inspector || staffName, skipNotify: true,
      });
      if (ok !== false) made++;
    }
    const failedReq = requests.length - made;
    let outcome = "";
    if (tellResident && resident) {
      const what = `${typeLabel(row).toLowerCase()} inspection`;
      const subject = `Your ${what} report is ready`;
      const plain = `The report from the ${what} of your home on ${changes.date} is ready. You can read it in HomeBase under Inspections.\n\nIf anything in it looks wrong, reply here or contact the BCLT office.`;
      const html = `<p>Hi${resident.firstName ? ` ${inspEsc(resident.firstName)}` : ""},</p><p>The report from the <strong>${inspEsc(what)}</strong> of your home on ${inspEsc(changes.date)} is ready. You can read it in HomeBase under <strong>Inspections</strong>.</p><p>If anything in it looks wrong, reply to this email or contact the BCLT office.</p><p>Thanks,<br>The BCLT Team</p>`;
      const r = await sendInspectionNotice(resident, subject, plain, html);
      outcome = `; ${noticeOutcome(r, resident)}`;
    }
    setActiveId(null);
    setViewingId(row.id);
    showSuccess(wasDone ? "Corrections saved" : `${failedReq || outcome.includes("did NOT") ? "Error: " : ""}Inspection completed${made ? ` — ${made} maintenance request${made === 1 ? "" : "s"} created` : ""}${failedReq ? ` — ${failedReq} maintenance request${failedReq === 1 ? "" : "s"} could NOT be created; add ${failedReq === 1 ? "it" : "them"} by hand` : ""}${outcome}`);
  };

  // Take something off the Due list without carrying it out. Saved as a
  // "Skipped" record with no resident on it, so residents never see it.
  const skipDue = async (d) => {
    const kind = inspectionType(d.type);
    const every = kind.everyMonths;
    const reason = prompt(`Skip the ${kind.label.toLowerCase()} inspection for ${d.unit.propertyName ? `${d.unit.propertyName} · ` : ""}Unit ${d.unit.number}?\n\n${every ? `It will come due again in ${every} months.` : "It will not be asked for again for this move-in."}\n\nReason (optional):`, "");
    if (reason === null) return; // cancelled
    const code = `UI-${Date.now().toString(36)}`;
    try {
      await onSchedule({
        id: code, code, type: d.type, category: kind.category,
        unitId: d.unit._uuid, unit: d.unit.number, propertyId: d.unit.propertyId, residentId: null,
        date: today, timeWindow: "", inspector: staffName || "", result: "Skipped", score: null, failedItems: [],
        notes: reason.trim() ? `Skipped: ${reason.trim()}` : "Skipped",
      });
      showSuccess("Skipped. It is listed under History if you need to undo it.");
    } catch (err) { showSuccess("Error: " + (err.message || "Could not skip")); }
  };

  const removeInspection = async (row, word = "Delete") => {
    if (!confirm(`${word} this ${typeLabel(row).toLowerCase()} inspection for ${whereOf(row)}? This cannot be undone.`)) return;
    try { await onDelete(row.id); setViewingId(null); setEditRow(null); showSuccess(word === "Cancel" ? "Inspection cancelled" : "Inspection deleted"); }
    catch (err) { showSuccess("Error: " + (err.message || "Could not delete")); }
  };

  if (active) {
    return (
      <div><div ref={pageTop} />
      <InspectionRunner key={active.id} insp={active} unit={unitOf(active)} resident={residentOf(active)} mobile={mobile}
        inspectorOptions={inspectorOptions}
        onSave={(changes) => onUpdate(active.id, changes)}
        onComplete={(changes, extras) => completeInspection(active, changes, extras)}
        onClose={() => setActiveId(null)} />
      </div>
    );
  }
  if (viewing) {
    return (
      <div>
        <div ref={pageTop} />
        <SuccessMessage message={success} />
        <InspectionReport insp={viewing} unit={unitOf(viewing)} resident={residentOf(viewing)} legacyChecklist={legacyChecklistFor(viewing, savedChecklists)} mobile={mobile} staff isAdmin={isAdmin}
          onBack={() => setViewingId(null)}
          onEdit={() => { setViewingId(null); setActiveId(viewing.id); }}
          onDelete={onDelete ? () => removeInspection(viewing) : null} />
      </div>
    );
  }

  const dueShown = showAllDue ? due : due.slice(0, 6);
  return (
    <div>
      <h1 style={s.sectionTitle}>Inspections</h1>
      <p style={s.sectionSub}>Move-in and annual inspections, and RV maintenance checks</p>
      <TabBar tabs={["To do", "History", "Agency"]} active={tab} onChange={setTab} mobile={mobile} />
      <SuccessMessage message={success} />

      {tab === "To do" && (
        <div>
          <div ref={formTop} style={{ scrollMarginTop: mobile ? 72 : 16 }} />
          {scheduling
            ? <InspectionScheduleForm key={`${scheduling.unitId || ""}:${scheduling.type || ""}`} mobile={mobile} units={units} residents={residents} prefill={scheduling} inspectorOptions={inspectorOptions} defaultInspector={inspectorOptions.includes(staffName) ? staffName : ""} onCancel={() => setScheduling(null)} onSubmit={submitSchedule} />
            : <div style={{ marginBottom: 16 }}><button style={s.btn()} onClick={() => setScheduling({})}>+ New inspection</button></div>}

          <div style={s.card}>
            <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 10 }}>Scheduled and in progress ({open.length})</div>
            {open.length === 0 && <div style={{ color: T.muted, fontSize: 14 }}>Nothing scheduled.</div>}
            {open.map(row => {
              const resident = residentOf(row);
              const late = row.result === "Scheduled" && row.date && row.date < today;
              return (
                <div key={row.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "12px 0", borderBottom: `1px solid ${T.borderLight}` }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600 }}>{typeLabel(row)} <span style={{ fontWeight: 400, color: T.muted }}>· {whereOf(row)}</span></div>
                    <div style={{ fontSize: 13, color: T.muted }}>{resident ? `${resident.name} · ` : ""}{inspWhen(row)}{row.inspector ? ` · ${row.inspector}` : ""}</div>
                    <div style={{ marginTop: 4, display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <InspResultBadge result={row.result} />
                      {late && <span style={s.badge(T.dangerDim, T.danger)}>Date has passed</span>}
                      {row.result === "Scheduled" && resident && <span style={s.badge(T.dimLight, T.muted)}>{row.notifiedAt ? "Resident notified" : "No notice sent"}</span>}
                    </div>
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button style={s.btn()} onClick={() => setActiveId(row.id)}>{row.result === "In progress" ? "Continue" : "Start"}</button>
                    {isAdmin && <button style={s.btn("ghost")} onClick={() => setEditRow({ id: row.id, date: row.date || "", timeWindow: row.timeWindow || "", inspector: row.inspector || "" })}>Change</button>}
                  </div>
                </div>
              );
            })}
          </div>

          <div style={s.card}>
            <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 4 }}>Due ({due.length})</div>
            <div style={{ fontSize: 13, color: T.muted, marginBottom: 10 }}>Occupied homes with no annual inspection in the last 12 months, RVs due for their annual or quarterly check, and recent move-ins with no move-in inspection.</div>
            {due.length === 0 && <div style={{ color: T.muted, fontSize: 14 }}>Everything is up to date.</div>}
            {dueShown.map(d => (
              <div key={d.key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap", padding: "10px 0", borderBottom: `1px solid ${T.borderLight}` }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 600 }}>{inspectionType(d.type).label} <span style={{ fontWeight: 400, color: T.muted }}>· {d.unit.propertyName ? `${d.unit.propertyName} · ` : ""}Unit {d.unit.number}</span></div>
                  <div style={{ fontSize: 13, color: d.overdue ? T.warn : T.muted }}>
                    {d.resident ? `${d.resident.name} · ` : ""}
                    {d.type === "move_in" ? `Moved in ${d.dueOn}` : d.last ? `Last done ${d.last} · due ${d.dueOn}` : "No inspection on record"}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button style={s.btn("ghost")} onClick={() => setScheduling({ type: d.type, unitId: d.unit._uuid, residentId: d.resident?._uuid || "" })}>Schedule</button>
                  {isAdmin && <button style={{ ...s.btn("ghost"), color: T.muted }} onClick={() => skipDue(d)}>Skip</button>}
                </div>
              </div>
            ))}
            {due.length > 6 && <button style={{ ...s.btn("ghost"), marginTop: 10 }} onClick={() => setShowAllDue(v => !v)}>{showAllDue ? "Show fewer" : `Show all ${due.length}`}</button>}
          </div>
        </div>
      )}

      {tab === "History" && (
        <div style={s.card}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Past inspections ({done.length})</div>
            <ExportButton mobile={mobile} onClick={() => generateCSV(
              [{ label: "Date", key: "date" }, { label: "Property", key: "property" }, { label: "Unit", key: "unit" }, { label: "Kind", key: "kind" }, { label: "Resident", key: "resident" }, { label: "Inspector", key: "inspector" }, { label: "Result", key: "outcome" }, { label: "Findings", key: "findings" }],
              done.map(i => ({ ...i, property: unitOf(i).propertyName || "", kind: typeLabel(i), resident: residentOf(i)?.name || "", outcome: resultLabel(i.result), findings: (Array.isArray(i.failedItems) ? i.failedItems : []).join("; ") })), "inspections"
            )} />
          </div>
          {done.length === 0 ? <EmptyState icon="🔍" text="No completed inspections yet." /> : (
            <SortableTable mobile={mobile} data={done} onRowClick={row => setViewingId(row.id)} columns={[
              { key: "date", label: "Date" },
              { key: "propertyId", label: "Property", render: (v, row) => unitOf(row).propertyName || v || "—", filterOptions: [...new Set(done.map(i => unitOf(i).propertyName).filter(Boolean))], filterValue: row => unitOf(row).propertyName || "" },
              { key: "unit", label: "Unit", render: v => <span style={{ fontWeight: 600 }}>{v}</span> },
              { key: "category", label: "Kind", render: (v, row) => <span style={s.badge(T.infoDim, T.info)}>{typeLabel(row)}</span>, filterOptions: [...new Set(done.map(i => typeLabel(i)))], filterValue: row => typeLabel(row) },
              { key: "residentId", label: "Resident", render: (v, row) => residentOf(row)?.name || "—", sortable: false, filterable: false },
              { key: "inspector", label: "Inspector" },
              { key: "result", label: "Result", render: (v, row) => { const n = Array.isArray(row.failedItems) ? row.failedItems.length : 0; return <span><InspResultBadge result={v} />{n > 0 ? <span style={{ color: T.muted, fontSize: 13 }}> {n} noted</span> : null}</span>; }, filterOptions: [...new Set(done.map(i => resultLabel(i.result)))], filterValue: row => resultLabel(row.result) },
            ]} />
          )}
        </div>
      )}

      {tab === "Agency" && (
        <div>
          <div style={{ fontSize: 13, color: T.muted, marginBottom: 12 }}>Inspections of a whole property by an outside agency or lender.</div>
          <RegulatoryInspections mobile={mobile} isAdmin={isAdmin} selectedProperty={selectedProperty} onScheduleReg={onScheduleReg} onUpdateReg={onUpdateReg} onDeleteReg={onDeleteReg} />
        </div>
      )}

      {editRow && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={() => setEditRow(null)}>
          <div style={{ ...s.card, maxWidth: 440, width: "100%", marginBottom: 0 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 14 }}>Change the appointment</div>
            <div style={{ marginBottom: 12 }}><label style={s.label}>Date</label><input style={s.mInput(mobile)} type="date" value={editRow.date} onChange={e => setEditRow(p => ({ ...p, date: e.target.value }))} /></div>
            <div style={{ marginBottom: 12 }}><label style={s.label}>Time or window</label><input style={s.mInput(mobile)} value={editRow.timeWindow} onChange={e => setEditRow(p => ({ ...p, timeWindow: e.target.value }))} /></div>
            <div style={{ marginBottom: 12 }}><label style={s.label}>Inspector</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={editRow.inspector} onChange={e => setEditRow(p => ({ ...p, inspector: e.target.value }))}>
                {[...new Set([...inspectorOptions, "External Vendor", editRow.inspector].filter(Boolean))].map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>The resident is not told automatically about a change. Message them if the date moves.</div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button style={s.btn()} onClick={async () => {
                try { await onUpdate(editRow.id, { date: editRow.date, timeWindow: editRow.timeWindow, inspector: editRow.inspector }); setEditRow(null); showSuccess("Appointment updated"); }
                catch (err) { showSuccess("Error: " + (err.message || "Could not save")); setEditRow(null); }
              }}>Save</button>
              <button style={s.btn("ghost")} onClick={() => setEditRow(null)}>Close</button>
              {onDelete && <button style={{ ...s.btn("ghost"), color: T.danger, marginLeft: "auto" }} onClick={() => removeInspection(unitInspections.find(i => i.id === editRow.id), "Cancel")}>Cancel inspection</button>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// --- VENDORS (Admin & Maintenance) ---
const Vendors = ({ role, mobile, vendors: vendorData, onAddVendor, onUpdateVendor }) => {
  const [showAdd, setShowAdd] = useState(false);
  const [filter, setFilter] = useState("active");
  const [success, showSuccess] = useSuccess();
  const [vForm, setVForm] = useState({ company: "", contact: "", trade: "Plumbing", phone: "", email: "", license: "", licenseExp: "", insured: "Yes", coiExp: "", notes: "" });
  const [editingVendor, setEditingVendor] = useState(null);
  const [evForm, setEvForm] = useState({});
  const editPanelRef = useRef(null);
  const vendors = filter === "active" ? vendorData.filter(v => v.active) : filter === "inactive" ? vendorData.filter(v => !v.active) : vendorData;
  const openEdit = (row) => {
    setEditingVendor(row);
    setEvForm({ company: row.company, contact: row.contact, trade: row.trade, phone: row.phone, email: row.email, license: row.license, licenseExp: row.licenseExp, insured: row.insured ? "Yes" : "No", coiExp: row.coiExp, notes: row.notes || "", active: row.active });
    setTimeout(() => { editPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50);
  };
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 8, flexWrap: "wrap" }}>
        <h1 style={s.sectionTitle}>Vendor Directory</h1>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <ExportButton mobile={mobile} onClick={() => generateCSV(
            [{ label: "Company", key: "company" }, { label: "Contact", key: "contact" }, { label: "Trade", key: "trade" }, { label: "Phone", key: "phone" }, { label: "Email", key: "email" }, { label: "License #", key: "license" }, { label: "Active", key: "active", exportValue: r => r.active ? "Yes" : "No" }],
            vendorData, "vendors"
          )} />
          <button style={s.btn()} onClick={() => setShowAdd(!showAdd)}>{showAdd ? "Cancel" : "+ Add Vendor"}</button>
        </div>
      </div>
      <p style={s.sectionSub}>Manage external contractors and service providers</p>
      <SuccessMessage message={success} />
      {showAdd && (
        <div style={{ ...s.card, borderColor: T.accent }}>
          <div style={{ fontWeight: 700, marginBottom: 16, fontSize: 15 }}>Add New Vendor</div>
          <div style={{ ...s.grid("1fr 1fr 1fr", mobile), marginBottom: 14 }}>
            <div><label style={s.label}>Company Name</label><input style={s.mInput(mobile)} value={vForm.company} onChange={e => setVForm(p => ({ ...p, company: e.target.value }))} /></div>
            <div><label style={s.label}>Primary Contact</label><input style={s.mInput(mobile)} value={vForm.contact} onChange={e => setVForm(p => ({ ...p, contact: e.target.value }))} /></div>
            <div><label style={s.label}>Trade / Specialty</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={vForm.trade} onChange={e => setVForm(p => ({ ...p, trade: e.target.value }))}><option>Plumbing</option><option>HVAC</option><option>Electrical</option><option>Pest Control</option><option>Roofing</option><option>General Contractor</option><option>Fire Systems</option><option>Elevator</option><option>Other</option></select></div>
          </div>
          <div style={{ ...s.grid("1fr 1fr 1fr", mobile), marginBottom: 14 }}>
            <div><label style={s.label}>Phone</label><input style={s.mInput(mobile)} value={vForm.phone} onChange={e => setVForm(p => ({ ...p, phone: e.target.value }))} /></div>
            <div><label style={s.label}>Email</label><input style={s.mInput(mobile)} type="email" value={vForm.email} onChange={e => setVForm(p => ({ ...p, email: e.target.value }))} /></div>
            <div><label style={s.label}>License Number</label><input style={s.mInput(mobile)} value={vForm.license} onChange={e => setVForm(p => ({ ...p, license: e.target.value }))} /></div>
          </div>
          <div style={{ ...s.grid("1fr 1fr 1fr", mobile), marginBottom: 14 }}>
            <div><label style={s.label}>License Expiration</label><input style={s.mInput(mobile)} type="date" value={vForm.licenseExp} onChange={e => setVForm(p => ({ ...p, licenseExp: e.target.value }))} /></div>
            <div><label style={s.label}>Insurance on File</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={vForm.insured} onChange={e => setVForm(p => ({ ...p, insured: e.target.value }))}><option>Yes</option><option>No</option></select></div>
            <div><label style={s.label}>COI Expiration</label><input style={s.mInput(mobile)} type="date" value={vForm.coiExp} onChange={e => setVForm(p => ({ ...p, coiExp: e.target.value }))} /></div>
          </div>
          <div style={{ marginBottom: 14 }}><label style={s.label}>Notes</label><textarea style={{ ...s.input, minHeight: 60 }} value={vForm.notes} onChange={e => setVForm(p => ({ ...p, notes: e.target.value }))} /></div>
          <button style={s.btn()} onClick={() => {
            if (!vForm.company.trim()) return;
            onAddVendor({
              id: `V-${100 + vendorData.length}`,
              company: vForm.company.trim(),
              contact: vForm.contact.trim(),
              trade: vForm.trade,
              phone: vForm.phone.trim(),
              email: vForm.email.trim(),
              license: vForm.license.trim(),
              licenseExp: vForm.licenseExp || null,
              insured: vForm.insured === "Yes",
              coiExp: vForm.coiExp || null,
              active: true,
              notes: vForm.notes.trim(),
            });
            setVForm({ company: "", contact: "", trade: "Plumbing", phone: "", email: "", license: "", licenseExp: "", insured: "Yes", coiExp: "", notes: "" });
            setShowAdd(false);
            showSuccess("Vendor added!");
          }}>Save Vendor</button>
        </div>
      )}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {["active", "inactive", "all"].map(f => (
          <button key={f} onClick={() => setFilter(f)} style={{ ...s.btn(filter === f ? "primary" : "ghost"), textTransform: "capitalize" }}>{f}</button>
        ))}
      </div>
      <div style={s.card}>
        <SortableTable
          mobile={mobile}
          columns={[
            { key: "company", label: "Company", render: v => <span style={{ fontWeight: 600 }}>{v}</span> },
            { key: "contact", label: "Contact" },
            { key: "trade", label: "Trade", render: v => <span style={s.badge(T.infoDim, T.info)}>{v}</span>, filterOptions: [...new Set(vendorData.map(v => v.trade))], filterValue: row => row.trade },
            { key: "phone", label: "Phone", sortable: false, filterable: false },
            { key: "license", label: "License", render: v => <span style={{ fontSize: 13 }}>{v}</span>, filterable: false },
            { key: "licenseExp", label: "Lic. Exp", render: (v) => v ? `${v}${isPastDate(v) ? " ⚠" : ""}` : "—", tdStyle: row => ({ color: isPastDate(row.licenseExp) ? T.danger : T.text, fontWeight: isPastDate(row.licenseExp) ? 600 : 400 }), filterable: false },
            { key: "insured", label: "Insured", render: (_, row) => <span style={s.badge(row.insured ? T.successDim : T.dangerDim, row.insured ? T.success : T.danger)}>{row.insured ? "Yes" : "No"}</span>, filterOptions: ["Yes", "No"], filterValue: row => row.insured ? "Yes" : "No" },
            { key: "coiExp", label: "COI Exp", render: (v) => v ? `${v}${isPastDate(v) ? " ⚠" : ""}` : "—", tdStyle: row => ({ color: isPastDate(row.coiExp) ? T.danger : T.text, fontWeight: isPastDate(row.coiExp) ? 600 : 400 }), filterable: false },
          ]}
          data={vendors}
          rowStyle={row => ({ opacity: row.active ? 1 : 0.55 })}
          onRowClick={onUpdateVendor ? openEdit : undefined}
        />
      </div>
      {editingVendor && (
        <div ref={editPanelRef} style={{ ...s.card, marginTop: 16, position: "sticky", bottom: 16, boxShadow: "0 8px 24px rgba(0,0,0,0.12)", zIndex: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
            <div style={{ fontWeight: 700, fontSize: 15 }}>Edit Vendor: {editingVendor.company}</div>
            <button style={s.btn("ghost")} onClick={() => setEditingVendor(null)}>Cancel</button>
          </div>
          <div style={{ ...s.grid("1fr 1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
            <div><label style={s.label}>Company</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={evForm.company || ""} onChange={e => setEvForm(f => ({ ...f, company: e.target.value }))} /></div>
            <div><label style={s.label}>Contact</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={evForm.contact || ""} onChange={e => setEvForm(f => ({ ...f, contact: e.target.value }))} /></div>
            <div><label style={s.label}>Trade</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={evForm.trade} onChange={e => setEvForm(f => ({ ...f, trade: e.target.value }))}><option>Plumbing</option><option>HVAC</option><option>Electrical</option><option>Pest Control</option><option>Roofing</option><option>General Contractor</option><option>Other</option></select></div>
            <div><label style={s.label}>Phone</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={evForm.phone || ""} onChange={e => setEvForm(f => ({ ...f, phone: e.target.value }))} /></div>
            <div><label style={s.label}>Email</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={evForm.email || ""} onChange={e => setEvForm(f => ({ ...f, email: e.target.value }))} /></div>
            <div><label style={s.label}>License</label><input style={{ ...s.mInput(mobile), width: "100%" }} value={evForm.license || ""} onChange={e => setEvForm(f => ({ ...f, license: e.target.value }))} /></div>
            <div><label style={s.label}>License Exp</label><input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={evForm.licenseExp || ""} onChange={e => setEvForm(f => ({ ...f, licenseExp: e.target.value }))} /></div>
            <div><label style={s.label}>Insured</label><select style={{ ...s.mSelect(mobile), width: "100%" }} value={evForm.insured} onChange={e => setEvForm(f => ({ ...f, insured: e.target.value }))}><option>Yes</option><option>No</option></select></div>
            <div><label style={s.label}>COI Exp</label><input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={evForm.coiExp || ""} onChange={e => setEvForm(f => ({ ...f, coiExp: e.target.value }))} /></div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Toggle label="Active" checked={evForm.active !== false} onChange={() => setEvForm(f => ({ ...f, active: !f.active }))} />
          </div>
          <button style={{ ...s.mBtn("primary", mobile), marginTop: 14 }} onClick={() => {
            if (onUpdateVendor) onUpdateVendor(editingVendor.id, { ...evForm, insured: evForm.insured === "Yes" });
            setEditingVendor(null);
            showSuccess("Vendor updated!");
          }}>Save Changes</button>
        </div>
      )}
      {vendorData.some(v => !v.active || isPastDate(v.licenseExp)) && (
        <div style={{ ...s.card, borderLeft: `3px solid ${T.danger}`, background: T.dangerDim }}>
          <div style={{ fontWeight: 700, marginBottom: 8, color: T.danger }}>Vendor Alerts</div>
          {vendorData.filter(v => !v.active || isPastDate(v.licenseExp)).map(v => (
            <div key={v.id} style={{ fontSize: 13, marginBottom: 4 }}>
              <span style={{ fontWeight: 600 }}>{v.company}</span> — {v.notes || "License/insurance needs attention"}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// --- COMMUNICATIONS (Unified — All Roles) ---
const CHANNEL_BADGES = { sms: { bg: T.successDim, text: T.success, label: "SMS" }, email: { bg: T.infoDim, text: T.info, label: "Email" }, phone: { bg: T.warnDim, text: T.warn, label: "Phone" }, multi: { bg: T.accentDim, text: T.accent, label: "All" }, portal: { bg: T.dimLight, text: T.muted, label: "Portal" } };

const ThreadView = ({ thread, onBack, mobile, messages: allMessages, onAddMessage, onUpdateThread, role, rc }) => {
  const [reply, setReply] = useState("");
  const messages = allMessages.filter(m => m.threadId === thread.id);
  const resident = LIVE_RESIDENTS.find(r => thread.participants.includes(r.id));
  const isBroadcast = thread.type === "broadcast";
  const currentSender = role === "resident" ? (rc?.id || "resident") : "admin";

  const sendReply = async () => {
    const body = reply.trim();
    if (!body) return;
    const now = new Date().toISOString();
    await onAddMessage({ id: `MSG-${Date.now()}`, threadId: thread.id, from: currentSender, body, date: now });
    onUpdateThread(thread.id, { lastMessage: body, lastDate: now });
    setReply("");
    // Notify the other side via the original channel
    const isSmsChannel = thread.channel === "sms";
    try {
      if (role === "resident") {
        // Resident → staff: email the portal mailbox so admins see it in Gmail too
        await sendNotification("custom", {
          to: "residentportal@bolinaslandtrust.org",
          subject: `Re: ${thread.subject}`,
          body: `<p><strong>From: ${rc?.name || "Resident"} (Unit ${rc?.unit || "—"})</strong></p><p>${body.replace(/\n/g, "<br>")}</p>`,
          threadCode: thread.id,
        });
      } else {
        // Admin/staff → resident — use the thread's original channel
        if (isSmsChannel && resident?.phone) {
          await sendSMS(resident.phone, body);
        } else if (resident?.email) {
          await sendNotification("custom", {
            to: resident.email,
            subject: `Re: ${thread.subject}`,
            body: `<p>${body.replace(/\n/g, "<br>")}</p>`,
            threadCode: thread.id,
          });
        } else if (resident?.phone) {
          // No email on file — fall back to SMS regardless of channel
          await sendSMS(resident.phone, body);
        }
      }
    } catch (err) { console.warn("Reply delivery failed:", err); }
  };

  return (
    <div>
      <button onClick={onBack} style={{ ...s.btn("ghost"), marginBottom: 16, minHeight: mobile ? 44 : undefined }}>← Back</button>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: mobile ? "flex-start" : "center", marginBottom: 16, flexDirection: mobile ? "column" : "row", gap: mobile ? 8 : 0 }}>
        <div>
          <h2 style={{ fontSize: mobile ? 16 : 18, fontWeight: 700, marginBottom: 4 }}>{thread.subject}</h2>
          <div style={{ fontSize: 13, color: T.muted }}>
            {isBroadcast ? "Broadcast to all residents" : role === "resident" ? "BCLT Team" : `${resident?.name || "Unknown"} — Unit ${resident?.unit || "?"}`}
            <span style={{ ...s.badge(CHANNEL_BADGES[thread.channel].bg, CHANNEL_BADGES[thread.channel].text), marginLeft: 10 }}>{CHANNEL_BADGES[thread.channel].label}</span>
          </div>
        </div>
        {isBroadcast && <span style={s.badge(T.successDim, T.success)}>{LIVE_RESIDENTS.length} delivered</span>}
      </div>
      <div style={{ ...s.card, padding: 0, overflow: "hidden" }}>
        <div style={{ padding: mobile ? 12 : 20, maxHeight: mobile ? "60vh" : 400, overflowY: "auto" }}>
          {messages.map(msg => {
            const isMe = msg.from === currentSender;
            const isStaffMsg = msg.from === "admin";
            const sender = isStaffMsg ? "BCLT Team" : (LIVE_RESIDENTS.find(r => r.id === msg.from)?.name || msg.from);
            return (
              <div key={msg.id} style={{ display: "flex", justifyContent: isMe ? "flex-end" : "flex-start", marginBottom: 12 }}>
                <div style={{ maxWidth: mobile ? "85%" : "70%", padding: "10px 14px", borderRadius: 12, background: isMe ? T.accent : T.bg, color: isMe ? T.white : T.text, borderBottomRightRadius: isMe ? 4 : 12, borderBottomLeftRadius: isMe ? 12 : 4 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4, opacity: 0.7 }}>{sender}</div>
                  <div style={{ fontSize: 14, lineHeight: 1.5, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{
                    msg.body.split(/(https?:\/\/[^\s)]+)/g).map((part, i) =>
                      part.match(/^https?:\/\//)
                        ? <a key={i} href={part} target="_blank" rel="noreferrer" style={{ color: "inherit", textDecoration: "underline" }}>{part}</a>
                        : part
                    )
                  }</div>
                  <div style={{ fontSize: 13, marginTop: 6, opacity: 0.6, textAlign: "right" }}>{new Date(msg.date).toLocaleString()}</div>
                </div>
              </div>
            );
          })}
        </div>
        {!isBroadcast && (
          <div style={{ padding: mobile ? "10px 12px" : "12px 20px", borderTop: `1px solid ${T.border}`, display: "flex", flexDirection: mobile ? "column" : "row", gap: 10 }}>
            <input style={{ ...s.mInput(mobile), flex: 1 }} placeholder="Type a reply..." value={reply} onChange={e => setReply(e.target.value)} onKeyDown={e => { if (e.key === "Enter") sendReply(); }} />
            <button style={s.mBtn(undefined, mobile)} onClick={sendReply}>Send</button>
          </div>
        )}
      </div>
    </div>
  );
};

const Communications = ({ role, commPrefs, setCommPrefs, mobile, threads: threadData, messages: messageData, staffMembers = [], vendors = [], onAddThread, onAddMessage, onUpdateThread, onDeleteThread, onArchiveThreads, rc, pendingOpenId, onClearPendingOpen }) => {
  const { t } = useI18n();
  const isAdmin = role === "admin";
  const isMaint = role === "maintenance";
  const isStaff = isAdmin || isMaint;
  // Resident gets translated tab labels (kept English IDs for state matching).
  // Staff tabs stay English since admin/maint UI is English-only.
  const tabs = isStaff
    ? ["Inbox", "Compose", "Templates"]
    : [{ id: "Messages", label: t("msg_tab_messages") }, { id: "Compose", label: t("msg_tab_compose") }, { id: "Preferences", label: t("msg_tab_preferences") }];
  // Tabs may be strings (staff) or {id,label} objects (resident); store the id string either way
  const [tab, setTab] = useState(typeof tabs[0] === "string" ? tabs[0] : tabs[0].id);
  const [selectedThread, setSelectedThread] = useState(null);
  // Arriving from the phone home screen: open that conversation, or Compose.
  useEffect(() => {
    if (!pendingOpenId) return;
    if (pendingOpenId === "compose") { setSelectedThread(null); setTab("Compose"); }
    else { const th = threadData.find(x => x.id === pendingOpenId); if (th) setSelectedThread(th); }
    onClearPendingOpen && onClearPendingOpen();
  }, [pendingOpenId]);
  const [composeData, setComposeData] = useState({ to: "", broadcast: false, channel: "auto", subject: "", body: "", priority: "normal", audience: "people", recipients: [], staffIds: [], vendorIds: [], customEmails: [], propertyIds: [] });
  // Local-only buffer for the custom-email input
  const [customEmailDraft, setCustomEmailDraft] = useState("");
  const [residentAttachments, setResidentAttachments] = useState([]);
  const [sending, setSending] = useState(false);
  const [success, showSuccess] = useSuccess();
  // Inbox sort + filter (admin only — but keep in shared state for simplicity)
  const [inboxSort, setInboxSort] = useState("recent"); // recent | resident | building
  const [inboxPropertyFilter, setInboxPropertyFilter] = useState("");
  // Staff inbox shows live conversations; archived ones sit in their own view.
  const [inboxView, setInboxView] = useState("inbox"); // inbox | archived
  const [cleanupAge, setCleanupAge] = useState("90");
  // Collapsed-by-default state for the Buildings → Residents tree (admin Compose tab)
  const [collapsedBuildings, setCollapsedBuildings] = useState([]);
  // SMS consent local state (for resident view's Preferences tab) — checkbox needs
  // to react immediately on toggle, not wait for a re-render of LIVE_RESIDENTS.
  const myResForPrefs = !isStaff ? (LIVE_RESIDENTS.find(r => r.id === rc?.id) || {}) : {};
  const [smsConsent, setSmsConsent] = useState(!!myResForPrefs.smsConsent);
  useEffect(() => { setSmsConsent(!!myResForPrefs.smsConsent); }, [myResForPrefs._uuid, myResForPrefs.smsConsent]);
  useEffect(() => {
    if (role === "resident" && myResForPrefs._uuid && myResForPrefs.preferredChannel) setCommPrefs(p => p.preferredChannel === myResForPrefs.preferredChannel ? p : { ...p, preferredChannel: myResForPrefs.preferredChannel });
  }, [role, myResForPrefs._uuid, myResForPrefs.preferredChannel]);
  const [emailTemplates, setEmailTemplates] = useState([]);
  const [editingTemplate, setEditingTemplate] = useState(null);
  const [creatingTemplate, setCreatingTemplate] = useState(false);
  const [templateForm, setTemplateForm] = useState({ name: "", templateKey: "", subject: "", bodyText: "", description: "" });
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  useEffect(() => {
    if (tab === "Templates" && emailTemplates.length === 0) {
      setLoadingTemplates(true);
      fetchEmailTemplates().then(data => { setEmailTemplates(data || []); setLoadingTemplates(false); }).catch(() => setLoadingTemplates(false));
    }
  }, [tab]);

  const getInitials = (name) => name.split(" ").map(w => w[0]).join("").slice(0, 2);
  const formatTime = (dateStr) => {
    const d = new Date(dateStr);
    const now = new Date();
    const diffDays = Math.floor((now - d) / 86400000);
    if (diffDays === 0) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    if (diffDays < 7) return d.toLocaleDateString([], { weekday: "short" });
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  };

  // Filter threads by role
  const baseThreads = isStaff ? threadData
    : threadData.filter(t => threadVisibleToResident(t, rc?.id));

  // Helpers used for sort/filter and headers
  const threadResident = (t) => t.participants
    .map(pid => LIVE_RESIDENTS.find(r => r.id === pid))
    .find(Boolean) || null;
  const threadResidentName = (t) => t.type === "broadcast" ? "" : (threadResident(t)?.name || "");
  const threadPropertySlug = (t) => threadResident(t)?.propertyId || "";
  const threadBuildingName = (t) => {
    if (t.type === "broadcast") return "";
    const slug = threadPropertySlug(t);
    return LIVE_PROPERTIES.find(p => p.id === slug)?.name || slug || "";
  };

  // Staff only: archived conversations are out of the inbox. Residents always
  // see their own history, archived by staff or not.
  const archivedCount = isStaff ? baseThreads.filter(t => t.archivedAt).length : 0;
  const viewThreads = !isStaff ? baseThreads
    : baseThreads.filter(t => inboxView === "archived" ? !!t.archivedAt : !t.archivedAt);
  // Apply staff-only filters
  const filteredThreads = isStaff && inboxPropertyFilter
    ? viewThreads.filter(t => threadPropertySlug(t) === inboxPropertyFilter)
    : viewThreads;
  // Clean-up: read conversations in the inbox with nothing new for N days.
  const staleThreads = isStaff
    ? baseThreads.filter(t => !t.archivedAt && !(t.unread > 0) && t.lastDate && (Date.now() - new Date(t.lastDate).getTime()) > Number(cleanupAge) * 86400000)
    : [];
  const archive = async (ids, archived) => {
    if (!onArchiveThreads || !ids.length) return;
    const ok = await onArchiveThreads(ids, archived);
    if (ok) showSuccess(archived
      ? `${ids.length === 1 ? "Conversation" : `${ids.length} conversations`} archived. Find ${ids.length === 1 ? "it" : "them"} under Archived.`
      : `${ids.length === 1 ? "Conversation" : `${ids.length} conversations`} moved back to the inbox.`);
  };

  // Sort
  const sortedThreads = [...filteredThreads].sort((a, b) => {
    if (isStaff && inboxSort === "resident") {
      const cmp = threadResidentName(a).localeCompare(threadResidentName(b));
      if (cmp !== 0) return cmp;
    } else if (isStaff && inboxSort === "building") {
      const cmp = threadBuildingName(a).localeCompare(threadBuildingName(b));
      if (cmp !== 0) return cmp;
    }
    return new Date(b.lastDate) - new Date(a.lastDate);
  });
  const unreadCount = sortedThreads.filter(t => t.unread > 0).length;

  // If viewing a thread
  if (selectedThread) {
    return (
      <div>
        <h1 style={s.sectionTitle}>{isStaff ? "Communications" : "Messages"}</h1>
        <p style={s.sectionSub}>{isStaff ? "Manage resident communications" : "Your messages"}</p>
        <ThreadView thread={selectedThread} onBack={() => setSelectedThread(null)} mobile={mobile} messages={messageData} onAddMessage={onAddMessage} onUpdateThread={onUpdateThread} role={role} rc={rc} />
      </div>
    );
  }

  // Thread list item renderer
  const ThreadItem = ({ thread: t }) => {
    const isBroadcast = t.type === "broadcast";
    const resident = !isBroadcast ? LIVE_RESIDENTS.find(r => t.participants.includes(r.id)) : null;
    // For resident view: every thread is between them and management, so
    // showing their own name is meaningless. Show "Management" (or
    // "Broadcast from Management") instead.
    // For admin/staff view: show which resident wrote in.
    let name;
    if (isBroadcast) {
      name = role === "resident" ? "Broadcast from BCLT Team" : "All Residents";
    } else if (role === "resident") {
      name = "BCLT Team";
    } else {
      name = resident?.name || "Unknown";
    }
    const chBadge = CHANNEL_BADGES[t.channel];
    return (
      <div onClick={() => setSelectedThread(t)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "12px 16px", cursor: "pointer", borderBottom: `1px solid ${T.borderLight}`, background: t.unread > 0 ? T.accentDim : "transparent", transition: "background 0.15s" }}
        onMouseEnter={e => { if (!t.unread) e.currentTarget.style.background = T.surfaceHover; }}
        onMouseLeave={e => { if (!t.unread) e.currentTarget.style.background = "transparent"; }}>
        <div style={{ width: 40, height: 40, borderRadius: "50%", background: isBroadcast ? T.warnDim : T.accentDim, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 14, color: isBroadcast ? T.warn : T.accent, flexShrink: 0 }}>
          {isBroadcast ? <Icon name="message" size={18} /> : getInitials(name)}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 2 }}>
            <span style={{ fontWeight: t.unread > 0 ? 700 : 600, fontSize: 14 }}>{name}</span>
            <span style={{ fontSize: 13, color: T.dim, flexShrink: 0, marginLeft: 8 }}>{formatTime(t.lastDate)}</span>
          </div>
          <div style={{ fontSize: 13, fontWeight: t.unread > 0 ? 600 : 400, color: t.unread > 0 ? T.text : T.muted, marginBottom: 3 }}>{t.subject}</div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 13, color: T.dim, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "70%" }}>{t.lastMessage}</span>
            <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
              <span style={s.badge(chBadge.bg, chBadge.text)}>{chBadge.label}</span>
              {t.priority === "high" && <span style={s.badge(T.warnDim, T.warn)} title="High priority">High</span>}
              {t.priority === "urgent" && <span style={s.badge(T.dangerDim, T.danger)} title="Urgent">Urgent</span>}
              {t.unread > 0 && <span style={{ width: 8, height: 8, borderRadius: "50%", background: T.accent }} />}
              {isStaff && onArchiveThreads && (() => {
                const iconBtn = { display: "inline-flex", alignItems: "center", gap: 4, background: "none", border: `1px solid ${T.border}`, borderRadius: 6, cursor: "pointer", color: T.muted, fontSize: 13, fontFamily: "inherit", padding: mobile ? "6px 8px" : "3px 8px", marginLeft: 4 };
                return t.archivedAt ? (<>
                  <button type="button" onClick={(e) => { e.stopPropagation(); archive([t.id], false); }} style={iconBtn} title="Move back to the inbox"><Icon name="restore" size={14} />{!mobile && "Restore"}</button>
                  {isAdmin && onDeleteThread && (
                    <button type="button" onClick={(e) => { e.stopPropagation(); if (confirm("Permanently delete this conversation and all its messages?\n\nThe resident will lose it too. This cannot be undone.")) onDeleteThread(t.id); }} style={{ ...iconBtn, color: T.danger }} title="Delete permanently" aria-label="Delete permanently"><Icon name="trash" size={14} /></button>
                  )}
                </>) : (
                  <button type="button" onClick={(e) => { e.stopPropagation(); archive([t.id], true); }} style={iconBtn} title="Archive: remove from the inbox, keep the record" aria-label="Archive"><Icon name="archive" size={14} />{!mobile && "Archive"}</button>
                );
              })()}
            </div>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
        <h1 style={s.sectionTitle}>{isStaff ? "Communications" : t("msg_title")}</h1>
        {unreadCount > 0 && <span style={s.badge(T.accentDim, T.accent)}>{unreadCount} {t("msg_unread")}</span>}
      </div>
      <p style={s.sectionSub}>{isStaff ? "Send, receive, and manage all resident communications" : t("msg_subtitle")}</p>
      <SuccessMessage message={success} />

      <TabBar tabs={tabs} active={tab} onChange={setTab} mobile={mobile} />

      {/* INBOX / MESSAGES TAB */}
      {(tab === "Inbox" || tab === "Messages") && (
        <div>
          {isStaff && (
            <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 13, color: T.muted, fontWeight: 600 }}>Sort by</span>
                <select style={{ ...s.select, fontSize: 13, padding: "6px 8px" }} value={inboxSort} onChange={e => setInboxSort(e.target.value)}>
                  <option value="recent">Most recent</option>
                  <option value="resident">Resident (A–Z)</option>
                  <option value="building">Building (A–Z)</option>
                </select>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <span style={{ fontSize: 13, color: T.muted, fontWeight: 600 }}>Building</span>
                <select style={{ ...s.select, fontSize: 13, padding: "6px 8px" }} value={inboxPropertyFilter} onChange={e => setInboxPropertyFilter(e.target.value)}>
                  <option value="">All buildings</option>
                  {LIVE_PROPERTIES.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </div>
              <span style={{ fontSize: 13, color: T.dim, marginLeft: "auto" }}>{sortedThreads.length} thread{sortedThreads.length === 1 ? "" : "s"}</span>
            </div>
          )}
          {isStaff && onArchiveThreads && (
            <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 12, flexWrap: "wrap" }}>
              <div role="tablist" aria-label="Conversations shown" style={{ display: "inline-flex", border: `1px solid ${T.border}`, borderRadius: T.radiusSm, overflow: "hidden" }}>
                {[["inbox", "Inbox"], ["archived", `Archived (${archivedCount})`]].map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={inboxView === k} onClick={() => setInboxView(k)}
                    style={{ border: "none", cursor: "pointer", fontFamily: "inherit", fontSize: 13, fontWeight: 600, padding: "7px 12px", background: inboxView === k ? T.accent : "transparent", color: inboxView === k ? "#fff" : T.muted }}>{label}</button>
                ))}
              </div>
              {inboxView === "inbox" ? (
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: mobile ? 0 : "auto", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 13, color: T.muted, fontWeight: 600 }}>Clean up: quiet for</span>
                  <select aria-label="Archive conversations with no activity for" style={{ ...s.select, fontSize: 13, padding: "6px 8px" }} value={cleanupAge} onChange={e => setCleanupAge(e.target.value)}>
                    <option value="30">30 days</option>
                    <option value="90">90 days</option>
                    <option value="180">6 months</option>
                    <option value="365">1 year</option>
                  </select>
                  <button type="button" disabled={staleThreads.length === 0} style={{ ...s.btn("ghost"), fontSize: 13, padding: "6px 10px", opacity: staleThreads.length === 0 ? 0.5 : 1 }}
                    onClick={() => { if (confirm(`Archive ${staleThreads.length} conversation${staleThreads.length === 1 ? "" : "s"} with no activity in that time?\n\nNothing is deleted. Unread conversations are left alone, and you can restore any of them from Archived.`)) archive(staleThreads.map(x => x.id), true); }}>
                    Archive {staleThreads.length}
                  </button>
                </div>
              ) : (
                <span style={{ fontSize: 13, color: T.muted, marginLeft: mobile ? 0 : "auto" }}>Archived conversations are kept. A new reply moves one back to the inbox.</span>
              )}
            </div>
          )}
          <div style={{ ...s.card, padding: 0, overflow: "hidden" }}>
            {sortedThreads.length === 0 ? (
              <EmptyState icon="💬" text="No messages yet" />
            ) : (() => {
              // Group with header rows when grouping by resident or building
              const groupKey = (t) => {
                if (!isStaff) return null;
                if (inboxSort === "resident") return threadResidentName(t) || (t.type === "broadcast" ? "Broadcasts" : "—");
                if (inboxSort === "building") return threadBuildingName(t) || (t.type === "broadcast" ? "Broadcasts" : "—");
                return null;
              };
              const items = [];
              let lastGroup = null;
              for (const t of sortedThreads) {
                const g = groupKey(t);
                if (g !== null && g !== lastGroup) {
                  items.push(
                    <div key={`hdr-${g}`} style={{ padding: "10px 16px", background: T.bg, borderBottom: `1px solid ${T.border}`, fontSize: 13, fontWeight: 700, color: T.muted }}>{g}</div>
                  );
                  lastGroup = g;
                }
                items.push(<ThreadItem key={t.id} thread={t} />);
              }
              return items;
            })()}
          </div>
        </div>
      )}

      {/* COMPOSE TAB (Staff: admin + maintenance) */}
      {tab === "Compose" && isStaff && (() => {
        const propertyList = LIVE_PROPERTIES || [];
        // Active staff with at least one contact method, deduped by name.
        const activeStaff = (staffMembers || [])
          .filter(st => st.active !== false && (st.email || st.phone))
          .filter((st, i, arr) => arr.findIndex(x => x.name === st.name) === i);
        // Active vendors with at least one contact method.
        const activeVendors = (vendors || []).filter(v => v.active !== false && (v.email || v.phone));
        const selectedResidents = LIVE_RESIDENTS.filter(r => r.status !== "inactive" && composeData.recipients.includes(r.id));
        const selectedStaff = activeStaff.filter(st => composeData.staffIds.includes(st.id));
        const selectedVendors = activeVendors.filter(v => composeData.vendorIds.includes(v.id));
        const selectedCustomEmails = (composeData.customEmails || []).filter(e => e && e.includes("@"));
        // Tag each recipient so the send pipeline knows whether to honor SMS choice.
        // Residents respect the channel picker; staff, vendors, and custom emails are email-only.
        const resolveRecipients = () => [
          ...selectedResidents.map(r => ({ ...r, _kind: "resident" })),
          ...selectedStaff.map(r => ({ ...r, _kind: "staff" })),
          ...selectedVendors.map(r => ({ ...r, _kind: "vendor", email: r.email, phone: r.phone, name: r.name || r.company })),
          ...selectedCustomEmails.map(em => ({ id: `custom-${em}`, name: em, email: em, _kind: "custom" })),
        ];
        const isValidEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((e || "").trim());
        const addCustomEmail = () => {
          // Allow comma/space separated entries for quick batch entry.
          const parts = customEmailDraft.split(/[,\s;]+/).map(p => p.trim().toLowerCase()).filter(Boolean);
          const fresh = parts.filter(p => isValidEmail(p) && !(composeData.customEmails || []).includes(p));
          if (fresh.length === 0) { setCustomEmailDraft(""); return; }
          setComposeData(prev => ({ ...prev, customEmails: [...(prev.customEmails || []), ...fresh] }));
          setCustomEmailDraft("");
        };
        const recipientCount = resolveRecipients().length;
        const isBroadcastLike = recipientCount > 1;
        return (
        <div style={s.card}>
          <div style={{ fontWeight: 700, marginBottom: 8, fontSize: 15 }}>New Message</div>
          <div style={{ fontSize: 13, color: T.muted, marginBottom: 16, lineHeight: 1.5 }}>
            Pick any combination of residents (by building), staff, vendors, and other emails — they'll all receive the same message.
            <br />
            Residents are sent messages via their delivery preference. All others are on email.
          </div>
          {/* Buildings → Residents tree */}
          <div style={{ marginBottom: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, gap: 10, flexWrap: "wrap" }}>
              <label style={{ ...s.label, marginBottom: 0 }}>Residents ({composeData.recipients.length} selected)</label>
              <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => setComposeData(prev => ({ ...prev, recipients: [] }))}>Clear all</button>
            </div>
            <div style={{ fontSize: 13, color: T.muted, marginBottom: 6 }}>Check a building to send to everyone in it, or expand and pick individual residents.</div>
            <div style={{ maxHeight: 320, overflowY: "auto", border: `1px solid ${T.border}`, borderRadius: T.radiusSm, padding: 6 }}>
              {propertyList.length === 0 && <div style={{ fontSize: 13, color: T.dim, padding: 8 }}>No properties on file.</div>}
              {propertyList.map(p => {
                // Inactive (moved-out) residents are not offered as recipients.
                const propResidents = LIVE_RESIDENTS.filter(r => r.propertyId === p.id && r.status !== "inactive");
                const propResidentIds = propResidents.map(r => r.id);
                const selectedCount = propResidentIds.filter(id => composeData.recipients.includes(id)).length;
                const allSelected = propResidents.length > 0 && selectedCount === propResidents.length;
                const partial = selectedCount > 0 && selectedCount < propResidents.length;
                const expanded = !collapsedBuildings.includes(p.id);
                return (
                  <div key={p.id} style={{ marginBottom: 4 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 6px", background: T.bg, borderRadius: T.radiusSm }}>
                      <button
                        type="button"
                        onClick={() => setCollapsedBuildings(prev => expanded ? [...prev, p.id] : prev.filter(id => id !== p.id))}
                        disabled={propResidents.length === 0}
                        title={expanded ? "Collapse" : "Expand"}
                        style={{ background: "none", border: "none", cursor: propResidents.length === 0 ? "default" : "pointer", padding: 0, width: 16, color: T.muted, fontSize: 13, fontFamily: "monospace" }}
                      >
                        {propResidents.length === 0 ? "•" : (expanded ? "▾" : "▸")}
                      </button>
                      <label style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, cursor: propResidents.length === 0 ? "not-allowed" : "pointer", fontSize: 13, fontWeight: 600, opacity: propResidents.length === 0 ? 0.5 : 1 }}>
                        <input type="checkbox" checked={allSelected} ref={el => { if (el) el.indeterminate = partial; }} disabled={propResidents.length === 0} onChange={e => {
                          setComposeData(prev => ({
                            ...prev,
                            recipients: e.target.checked
                              ? Array.from(new Set([...prev.recipients, ...propResidentIds]))
                              : prev.recipients.filter(id => !propResidentIds.includes(id)),
                          }));
                        }} />
                        <span>{p.name} <span style={{ color: T.dim, fontWeight: 400 }}>({propResidents.length} resident{propResidents.length === 1 ? "" : "s"}{partial ? ` · ${selectedCount} picked` : ""})</span></span>
                      </label>
                    </div>
                    {expanded && propResidents.length > 0 && (
                      <div style={{ paddingLeft: 28 }}>
                        {propResidents.map(r => {
                          const checked = composeData.recipients.includes(r.id);
                          return (
                            <label key={r.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "3px 6px", cursor: "pointer", fontSize: 13 }}>
                              <input type="checkbox" checked={checked} onChange={e => {
                                setComposeData(prev => ({
                                  ...prev,
                                  recipients: e.target.checked
                                    ? [...prev.recipients, r.id]
                                    : prev.recipients.filter(id => id !== r.id),
                                }));
                              }} />
                              <span>{r.name} <span style={{ color: T.dim }}>— Unit {r.unit}</span></span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
          {/* Staff picker */}
          <div style={{ marginBottom: 14 }}>
            <label style={s.label}>Staff ({composeData.staffIds.length} selected)</label>
            <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
              <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => setComposeData(prev => ({ ...prev, staffIds: activeStaff.map(st => st.id) }))}>Select all</button>
              <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => setComposeData(prev => ({ ...prev, staffIds: [] }))}>Clear</button>
            </div>
            <div style={{ maxHeight: 200, overflowY: "auto", border: `1px solid ${T.border}`, borderRadius: T.radiusSm, padding: 8 }}>
              {activeStaff.length === 0 && <div style={{ fontSize: 13, color: T.dim, padding: 8 }}>No active staff with contact info.</div>}
              {activeStaff.map(st => {
                const checked = composeData.staffIds.includes(st.id);
                const roleLabel = st.role === "property_manager" ? "Property Manager" : st.role === "admin" ? "Admin" : st.role === "maintenance" ? "Maintenance" : (st.role || "Staff");
                return (
                  <label key={st.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 6px", cursor: "pointer", fontSize: 13 }}>
                    <input type="checkbox" checked={checked} onChange={e => {
                      setComposeData(prev => ({
                        ...prev,
                        staffIds: e.target.checked
                          ? [...prev.staffIds, st.id]
                          : prev.staffIds.filter(id => id !== st.id),
                      }));
                    }} />
                    <span>{st.name} <span style={{ color: T.dim }}>({roleLabel}{st.email ? ` · ${st.email}` : ""})</span></span>
                  </label>
                );
              })}
            </div>
          </div>
          {/* Vendors picker */}
          <div style={{ marginBottom: 14 }}>
            <label style={s.label}>Vendors ({composeData.vendorIds.length} selected)</label>
            <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
              <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => setComposeData(prev => ({ ...prev, vendorIds: activeVendors.map(v => v.id) }))}>Select all</button>
              <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }} onClick={() => setComposeData(prev => ({ ...prev, vendorIds: [] }))}>Clear</button>
            </div>
            <div style={{ maxHeight: 200, overflowY: "auto", border: `1px solid ${T.border}`, borderRadius: T.radiusSm, padding: 8 }}>
              {activeVendors.length === 0 && <div style={{ fontSize: 13, color: T.dim, padding: 8 }}>No active vendors with contact info.</div>}
              {activeVendors.map(v => {
                const checked = composeData.vendorIds.includes(v.id);
                const subtitle = [v.trade, v.contact].filter(Boolean).join(" · ");
                return (
                  <label key={v.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 6px", cursor: "pointer", fontSize: 13 }}>
                    <input type="checkbox" checked={checked} onChange={e => {
                      setComposeData(prev => ({
                        ...prev,
                        vendorIds: e.target.checked
                          ? [...prev.vendorIds, v.id]
                          : prev.vendorIds.filter(id => id !== v.id),
                      }));
                    }} />
                    <span>{v.company || v.name} <span style={{ color: T.dim }}>({subtitle || v.email || "—"})</span></span>
                  </label>
                );
              })}
            </div>
          </div>
          {/* Custom typed-email recipients */}
          <div style={{ marginBottom: 14 }}>
            <label style={s.label}>Other emails ({(composeData.customEmails || []).length} added)</label>
            <div style={{ fontSize: 13, color: T.muted, marginBottom: 6 }}>Type any email address to add a one-off recipient. Separate multiple with commas.</div>
            <div style={{ display: "flex", gap: 8, marginBottom: 8, flexWrap: "wrap" }}>
              <input
                type="text"
                value={customEmailDraft}
                onChange={e => setCustomEmailDraft(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addCustomEmail(); } }}
                placeholder="name@example.com"
                style={{ ...s.input, flex: 1, minWidth: 220, fontSize: 13 }}
              />
              <button
                style={{ ...s.btn(isValidEmail(customEmailDraft.split(/[,\s;]+/)[0] || "") ? "primary" : "ghost"), fontSize: 13, padding: "8px 14px" }}
                disabled={!customEmailDraft.trim()}
                onClick={addCustomEmail}
              >+ Add</button>
            </div>
            {(composeData.customEmails || []).length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: 6, border: `1px solid ${T.border}`, borderRadius: T.radiusSm }}>
                {(composeData.customEmails || []).map(em => (
                  <span key={em} style={{ display: "inline-flex", alignItems: "center", gap: 6, padding: "4px 8px 4px 10px", background: T.accentDim, color: T.accent, borderRadius: 999, fontSize: 13, fontWeight: 600 }}>
                    {em}
                    <button
                      type="button"
                      title="Remove"
                      onClick={() => setComposeData(prev => ({ ...prev, customEmails: (prev.customEmails || []).filter(x => x !== em) }))}
                      style={{ background: "none", border: "none", cursor: "pointer", color: T.accent, fontSize: 14, padding: 0, lineHeight: 1 }}
                    >×</button>
                  </span>
                ))}
              </div>
            )}
          </div>
          <div style={{ ...s.grid("1fr 1fr 1fr", mobile), marginBottom: 14 }}>
            <div>
              <label style={s.label}>Channel</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={composeData.channel} onChange={e => setComposeData(prev => ({ ...prev, channel: e.target.value }))}>
                <option value="auto">Auto (resident preference)</option>
                <option value="sms">SMS</option>
                <option value="email">Email</option>
              </select>
              {(selectedStaff.length > 0 || selectedVendors.length > 0 || selectedCustomEmails.length > 0) && (
                <div style={{ fontSize: 13, color: T.muted, marginTop: 4 }}>Staff, vendors &amp; other emails always receive email.</div>
              )}
            </div>
            <div>
              <label style={s.label}>Priority</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={composeData.priority} onChange={e => setComposeData(prev => ({ ...prev, priority: e.target.value }))}>
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>
          <div style={{ marginBottom: 14 }}>
            <label style={s.label}>Subject</label>
            <input style={s.input} value={composeData.subject} onChange={e => setComposeData(prev => ({ ...prev, subject: e.target.value }))} placeholder="Message subject..." />
          </div>
          <div style={{ marginBottom: 14 }}>
            <label style={s.label}>Message</label>
            <textarea style={{ ...s.input, minHeight: 120, resize: "vertical" }} value={composeData.body} onChange={e => setComposeData(prev => ({ ...prev, body: e.target.value }))} placeholder="Type your message..." />
          </div>
          <div style={{ padding: 12, background: T.bg, borderRadius: T.radiusSm, marginBottom: 14, fontSize: 13, color: T.muted }}>
            {recipientCount === 0 ? "No recipients selected yet." : (() => {
              const parts = [];
              if (selectedResidents.length) parts.push(`${selectedResidents.length} resident${selectedResidents.length === 1 ? "" : "s"}`);
              if (selectedStaff.length) parts.push(`${selectedStaff.length} staff`);
              if (selectedVendors.length) parts.push(`${selectedVendors.length} vendor${selectedVendors.length === 1 ? "" : "s"}`);
              if (selectedCustomEmails.length) parts.push(`${selectedCustomEmails.length} other email${selectedCustomEmails.length === 1 ? "" : "s"}`);
              return `Will be sent to ${recipientCount} recipient${recipientCount === 1 ? "" : "s"} — ${parts.join(", ")}.`;
            })()}
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <button disabled={sending || recipientCount === 0 || !composeData.subject.trim() || !composeData.body.trim()} style={s.btn()} onClick={async () => {
              if (!composeData.subject.trim() || !composeData.body.trim() || sending) return;
              const recipients = resolveRecipients();
              if (recipients.length === 0) { showSuccess("No recipients selected."); return; }
              setSending(true);
              const threadId = `THR-${Date.now()}`;
              const isAuto = composeData.channel === "auto";
              // Channel recorded on the thread; per-recipient delivery is decided below.
              const ch = isAuto ? "email" : composeData.channel;
              const isBroadcast = isBroadcastLike;
              // Save thread + message to database
              await onAddThread({
                id: threadId,
                participants: recipients.map(r => r.id),
                subject: composeData.subject.trim(),
                lastMessage: composeData.body.trim().slice(0, 80),
                lastDate: new Date().toISOString(),
                unread: 0,
                channel: isBroadcast ? "multi" : ch,
                type: isBroadcast ? "broadcast" : "direct",
                priority: composeData.priority,
              });
              await onAddMessage({
                id: `MSG-${Date.now()}`,
                threadId,
                from: "admin",
                body: composeData.body.trim(),
                date: new Date().toISOString(),
              });
              // Deliver via SMS/email
              const deliveryReport = { emailSent: 0, emailFailed: 0, smsSent: 0, smsFailed: 0, errors: [], notes: [] };
              const trySend = async (label, fn) => {
                try { const res = await fn(); if (res && res.success === false) throw new Error(res.error || "send failed"); return true; }
                catch (err) { deliveryReport.errors.push(`${label}: ${err.message || err}`); return false; }
              };
              const emailData = { subject: composeData.subject.trim(), body: composeData.body.trim(), threadCode: threadId };
              const sendToRecipient = async (r) => {
                if (!r) return;
                // Staff & vendors have no preference field — always email-only.
                const externalContact = r._kind === "staff" || r._kind === "vendor";
                // Auto = each resident's own preference. An explicit choice applies to all residents.
                const auto = !externalContact && isAuto ? resolveAutoChannels(r) : null;
                const wantsEmail = externalContact || (auto ? auto.email : ch === "email");
                const wantsSms = !externalContact && (auto ? auto.sms : ch === "sms");
                if (auto?.textSkipped) deliveryReport.notes.push(`${r.name || r.id}: emailed instead of texted (${auto.textSkipped})`);
                if (wantsEmail) {
                  if (!r.email) { deliveryReport.emailFailed++; deliveryReport.errors.push(`${r.name || r.id}: no email on file`); }
                  else (await trySend(`email to ${r.email}`, () => sendNotification("custom", { ...emailData, to: r.email }))) ? deliveryReport.emailSent++ : deliveryReport.emailFailed++;
                }
                if (wantsSms) {
                  if (!r.phone) { deliveryReport.smsFailed++; deliveryReport.errors.push(`${r.name || r.id}: no phone on file`); }
                  else (await trySend(`sms to ${r.phone}`, () => sendSMS(r.phone, composeData.body.trim()))) ? deliveryReport.smsSent++ : deliveryReport.smsFailed++;
                }
              };
              for (const r of recipients) await sendToRecipient(r);
              setComposeData({ to: "", broadcast: false, channel: "auto", subject: "", body: "", priority: "normal", audience: "people", recipients: [], staffIds: [], vendorIds: [], customEmails: [], propertyIds: [] });
              setSending(false);
              setTab("Inbox");
              const totalSent = deliveryReport.emailSent + deliveryReport.smsSent;
              const totalFailed = deliveryReport.emailFailed + deliveryReport.smsFailed;
              if (totalFailed > 0) {
                console.warn("Send delivery report:", deliveryReport);
                showSuccess(`Saved, but ${totalFailed} delivery failure${totalFailed > 1 ? "s" : ""}: ${deliveryReport.errors.slice(0, 2).join("; ")}${deliveryReport.errors.length > 2 ? "…" : ""}`);
              } else if (totalSent === 0) {
                showSuccess("Saved to inbox, but no email/phone on file to deliver to.");
              } else {
                showSuccess(`Message sent to ${recipients.length} recipient${recipients.length > 1 ? "s" : ""}! ${deliveryReport.emailSent ? `${deliveryReport.emailSent} email${deliveryReport.emailSent > 1 ? "s" : ""}` : ""}${deliveryReport.emailSent && deliveryReport.smsSent ? " · " : ""}${deliveryReport.smsSent ? `${deliveryReport.smsSent} SMS` : ""}${deliveryReport.notes.length ? ` — ${deliveryReport.notes.slice(0, 2).join("; ")}${deliveryReport.notes.length > 2 ? "…" : ""}` : ""}`);
              }
            }}>{sending ? "Sending..." : `Send to ${recipientCount} recipient${recipientCount === 1 ? "" : "s"}`}</button>
            <button style={s.btn("ghost")} onClick={() => setComposeData({ to: "", broadcast: false, channel: "auto", subject: "", body: "", priority: "normal", audience: "people", recipients: [], staffIds: [], vendorIds: [], customEmails: [], propertyIds: [] })}>Clear</button>
          </div>
        </div>
        );
      })()}

      {/* COMPOSE TAB — Resident */}
      {tab === "Compose" && !isStaff && (
        <div style={s.card}>
          <div style={{ fontSize: 14, color: T.text, marginBottom: 6 }}>{t("msg_compose_intro")}</div>
          <div style={{ fontSize: 13, color: T.muted, marginBottom: 14 }} dangerouslySetInnerHTML={{ __html: t("msg_compose_not_maint").replace("{Maintenance}", `<strong>${t("nav_maintenance")}</strong>`) }} />
          <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
            <div>
              <label style={s.label}>{t("msg_send_to")}</label>
              <select style={{ ...s.select, width: "100%" }} value={composeData.to || "property_manager"} onChange={e => setComposeData(prev => ({ ...prev, to: e.target.value }))}>
                <option value="property_manager">{t("msg_send_to_pm")}</option>
                <option value="rent">{t("msg_send_to_rent")}</option>
              </select>
            </div>
            <div>
              <label style={s.label}>{t("msg_subject")}</label>
              <input style={s.input} value={composeData.subject} onChange={e => setComposeData(prev => ({ ...prev, subject: e.target.value }))} placeholder={t("msg_subject_placeholder")} />
            </div>
          </div>
          <div style={{ marginBottom: 14 }}>
            <label style={s.label}>{t("msg_message")}</label>
            <textarea style={{ ...s.input, minHeight: 140, resize: "vertical" }} value={composeData.body} onChange={e => setComposeData(prev => ({ ...prev, body: e.target.value }))} placeholder={t("msg_message_placeholder")} />
          </div>
          <div style={{ marginBottom: 14 }}>
            <label style={s.label}>{t("msg_attachments")}</label>
            <input type="file" multiple onChange={e => setResidentAttachments(Array.from(e.target.files || []))} style={{ display: "block", fontSize: 13, color: T.muted }} />
            {residentAttachments.length > 0 && (
              <div style={{ marginTop: 8, fontSize: 13, color: T.muted }}>
                {residentAttachments.map((f, i) => <div key={i}>{f.name} ({(f.size / 1024).toFixed(1)} KB)</div>)}
              </div>
            )}
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <button disabled={sending || !composeData.subject.trim() || !composeData.body.trim()} style={s.btn()} onClick={async () => {
              if (sending) return;
              setSending(true);
              const threadId = `THR-${Date.now()}`;
              const now = new Date().toISOString();
              const recipientKey = composeData.to || "property_manager";
              const recipientLabels = { property_manager: "Property Manager", rent: "Rent / Billing" };
              const recipientLabel = recipientLabels[recipientKey] || "Property Manager";
              const taggedSubject = `[${recipientLabel}] ${composeData.subject.trim()}`;
              // Upload attachments (if any). HEIC images get converted to JPEG first.
              const uploaded = [];
              for (const original of residentAttachments) {
                try {
                  const f = await convertHeicIfNeeded(original);
                  uploaded.push(await uploadMessageAttachment(f, threadId));
                } catch (err) { console.warn(`Attachment ${original.name} failed:`, err); }
              }
              const attachmentText = uploaded.length > 0
                ? "\n\n— Attachments —\n" + uploaded.map(a => `${a.name}: ${a.url}`).join("\n")
                : "";
              const bodyWithAttachments = composeData.body.trim() + attachmentText;
              await onAddThread({
                id: threadId,
                participants: [rc?.id || "resident"],
                subject: taggedSubject,
                lastMessage: composeData.body.trim().slice(0, 80),
                lastDate: now,
                unread: 1,
                channel: "email",
                type: "direct",
                priority: "normal",
              });
              await onAddMessage({
                id: `MSG-${Date.now()}`,
                threadId,
                from: rc?.id || "resident",
                body: bodyWithAttachments,
                date: now,
              });
              let emailStatus = "no email sent";
              try {
                const attachmentsHtml = uploaded.length > 0
                  ? `<p><strong>Attachments:</strong></p><ul>${uploaded.map(a => `<li><a href="${a.url}">${a.name}</a></li>`).join("")}</ul>`
                  : "";
                await sendNotification("custom", {
                  to: "residentportal@bolinaslandtrust.org",
                  subject: taggedSubject,
                  body: `<p><strong>From: ${rc?.name || "Resident"} (Unit ${rc?.unit || "—"})</strong></p><p><strong>To: ${recipientLabel}</strong></p><p>${composeData.body.trim().replace(/\n/g, "<br>")}</p>${attachmentsHtml}`,
                  threadCode: threadId,
                });
                emailStatus = `routed to ${recipientLabel}${uploaded.length > 0 ? ` with ${uploaded.length} attachment${uploaded.length > 1 ? "s" : ""}` : ""}`;
              } catch (err) { console.warn("Compose email failed:", err); }
              setComposeData({ to: "", broadcast: false, channel: "auto", subject: "", body: "", priority: "normal", template: "" });
              setResidentAttachments([]);
              setSending(false);
              setTab("Messages");
              showSuccess(`Message sent — ${emailStatus}`);
            }}>{sending ? t("msg_sending") : t("msg_send")}</button>
            <button style={s.btn("ghost")} onClick={() => { setComposeData({ to: "", broadcast: false, channel: "auto", subject: "", body: "", priority: "normal", template: "" }); setResidentAttachments([]); }}>{t("msg_clear")}</button>
          </div>
        </div>
      )}

      {/* TEMPLATES TAB (Staff) */}
      {tab === "Templates" && isStaff && (
        <div>
          <div style={s.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Email Templates</div>
              {!creatingTemplate && <button style={s.btn()} onClick={() => { setCreatingTemplate(true); setEditingTemplate(null); setTemplateForm({ name: "", templateKey: "", subject: "", bodyText: "", description: "" }); }}>+ New Template</button>}
            </div>
            <p style={{ fontSize: 13, color: T.muted, marginBottom: 16 }}>Manage the email templates used for portal invitations and notifications. Write in plain text — use **bold** for emphasis, blank lines for paragraphs, and "- " for bullet lists.</p>

            {/* CREATE NEW TEMPLATE FORM */}
            {creatingTemplate && (
              <div style={{ border: `2px solid ${T.accent}`, borderRadius: T.radiusSm, padding: 16, marginBottom: 16, background: T.bg }}>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 12 }}>New Template</div>
                <div style={{ display: "grid", gridTemplateColumns: mobile ? "1fr" : "1fr 1fr", gap: 12, marginBottom: 12 }}>
                  <div>
                    <label style={s.label}>Template Name</label>
                    <input style={{ ...s.mInput(mobile), width: "100%", boxSizing: "border-box" }} placeholder="e.g. Lease Renewal Reminder" value={templateForm.name} onChange={e => setTemplateForm(f => ({ ...f, name: e.target.value, templateKey: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") }))} />
                  </div>
                  <div>
                    <label style={s.label}>Template Key</label>
                    <input style={{ ...s.mInput(mobile), width: "100%", boxSizing: "border-box", color: T.muted }} value={templateForm.templateKey} readOnly />
                    <div style={{ fontSize: 13, color: T.dim, marginTop: 2 }}>Auto-generated from name — used in code to reference this template</div>
                  </div>
                </div>
                <div style={{ marginBottom: 12 }}>
                  <label style={s.label}>Description</label>
                  <input style={{ ...s.mInput(mobile), width: "100%", boxSizing: "border-box" }} placeholder="Brief description of when this template is used" value={templateForm.description} onChange={e => setTemplateForm(f => ({ ...f, description: e.target.value }))} />
                </div>
                <div style={{ marginBottom: 12 }}>
                  <label style={s.label}>Subject Line</label>
                  <input style={{ ...s.mInput(mobile), width: "100%", boxSizing: "border-box" }} placeholder="e.g. Your lease renewal is coming up, {{firstName}}" value={templateForm.subject} onChange={e => setTemplateForm(f => ({ ...f, subject: e.target.value }))} />
                </div>
                <div style={{ marginBottom: 12 }}>
                  <label style={s.label}>Email Body</label>
                  <textarea style={{ ...s.mInput(mobile), width: "100%", boxSizing: "border-box", minHeight: 200, fontSize: 13, resize: "vertical", lineHeight: 1.6 }} placeholder={"Write your email here...\n\nBlank lines create new paragraphs.\n- Lines starting with a dash become bullet points\n**Bold text** for emphasis"} value={templateForm.bodyText} onChange={e => setTemplateForm(f => ({ ...f, bodyText: e.target.value }))} />
                  <div style={{ fontSize: 13, color: T.dim, marginTop: 4 }}>{"{{firstName}}"} = recipient name · {"{{signInButton}}"} = portal link button · {"{{roleLabel}}"} = staff role</div>
                </div>
                {templateForm.bodyText.trim() && (
                  <div style={{ marginBottom: 12 }}>
                    <div style={{ fontSize: 13, color: T.dim, marginBottom: 4 }}>Live Preview:</div>
                    <div style={{ fontSize: 13, background: "#fff", border: `1px solid ${T.borderLight}`, borderRadius: 6, padding: 16, maxHeight: 300, overflowY: "auto" }} dangerouslySetInnerHTML={{ __html: plainTextToHtml(templateForm.bodyText).replace(/\{\{signInButton\}\}/g, '<p style="text-align:center;margin:20px 0;"><span style="display:inline-block;padding:12px 24px;background:#2E5090;color:#fff;border-radius:6px;font-weight:600;font-size:14px;">Go to BCLT HomeBase →</span></p>').replace(/\{\{firstName\}\}/g, 'Jane').replace(/\{\{roleLabel\}\}/g, 'maintenance') }} />
                  </div>
                )}
                <div style={{ display: "flex", gap: 10 }}>
                  <button disabled={!templateForm.name.trim() || !templateForm.subject.trim() || !templateForm.bodyText.trim()} style={s.btn()} onClick={async () => {
                    try {
                      const bodyHtml = plainTextToHtml(templateForm.bodyText);
                      const row = await insertEmailTemplate({ templateKey: templateForm.templateKey, name: templateForm.name.trim(), subject: templateForm.subject, bodyHtml, description: templateForm.description });
                      setEmailTemplates(prev => [...prev, row]);
                      setCreatingTemplate(false);
                      showSuccess("Template created!");
                    } catch (err) { showSuccess("Error: " + err.message); }
                  }}>Create Template</button>
                  <button style={s.btn("ghost")} onClick={() => setCreatingTemplate(false)}>Cancel</button>
                </div>
              </div>
            )}

            {loadingTemplates ? <div style={{ color: T.muted, fontSize: 13 }}>Loading...</div> : emailTemplates.length === 0 && !creatingTemplate ? (
              <div style={{ color: T.muted, fontSize: 13 }}>No templates found. Run the email-templates SQL migration or create one above.</div>
            ) : emailTemplates.map(tpl => (
              <div key={tpl.id} style={{ borderBottom: `1px solid ${T.borderLight}`, padding: "16px 0" }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{tpl.name}</div>
                    <div style={{ fontSize: 13, color: T.dim }}>{tpl.description}</div>
                  </div>
                  <div style={{ display: "flex", gap: 6 }}>
                    <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 12px" }} onClick={() => {
                      if (editingTemplate === tpl.id) { setEditingTemplate(null); } else { setCreatingTemplate(false); setEditingTemplate(tpl.id); setTemplateForm({ name: tpl.name, templateKey: tpl.template_key, subject: tpl.subject, bodyText: htmlToPlainText(tpl.body_html), description: tpl.description || "" }); }
                    }}>{editingTemplate === tpl.id ? "Cancel" : "Edit"}</button>
                    <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 12px", color: T.danger }} onClick={async () => {
                      if (!confirm(`Delete the "${tpl.name}" template? This cannot be undone.`)) return;
                      try { await deleteEmailTemplate(tpl.id); setEmailTemplates(prev => prev.filter(t => t.id !== tpl.id)); showSuccess("Template deleted"); } catch (err) { showSuccess("Error: " + err.message); }
                    }}>Delete</button>
                  </div>
                </div>
                {editingTemplate !== tpl.id && (
                  <div style={{ background: T.bg, border: `1px solid ${T.border}`, borderRadius: T.radiusSm, padding: 14 }}>
                    <div style={{ fontSize: 13, color: T.dim, marginBottom: 4 }}>Subject:</div>
                    <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>{tpl.subject}</div>
                    <div style={{ fontSize: 13, color: T.dim, marginBottom: 4 }}>Preview:</div>
                    <div style={{ fontSize: 13, background: "#fff", border: `1px solid ${T.borderLight}`, borderRadius: 6, padding: 16, maxHeight: 300, overflowY: "auto" }} dangerouslySetInnerHTML={{ __html: tpl.body_html.replace(/\{\{signInButton\}\}/g, '<p style="text-align:center;margin:20px 0;"><span style="display:inline-block;padding:12px 24px;background:#2E5090;color:#fff;border-radius:6px;font-weight:600;font-size:14px;">Go to BCLT HomeBase →</span></p>').replace(/\{\{firstName\}\}/g, 'Jane').replace(/\{\{roleLabel\}\}/g, 'maintenance') }} />
                  </div>
                )}
                {editingTemplate === tpl.id && (
                  <div>
                    <div style={{ display: "grid", gridTemplateColumns: mobile ? "1fr" : "1fr 1fr", gap: 12, marginBottom: 12 }}>
                      <div>
                        <label style={s.label}>Template Name</label>
                        <input style={{ ...s.mInput(mobile), width: "100%", boxSizing: "border-box" }} value={templateForm.name} onChange={e => setTemplateForm(f => ({ ...f, name: e.target.value }))} />
                      </div>
                      <div>
                        <label style={s.label}>Description</label>
                        <input style={{ ...s.mInput(mobile), width: "100%", boxSizing: "border-box" }} value={templateForm.description} onChange={e => setTemplateForm(f => ({ ...f, description: e.target.value }))} />
                      </div>
                    </div>
                    <div style={{ marginBottom: 12 }}>
                      <label style={s.label}>Subject Line</label>
                      <input style={{ ...s.mInput(mobile), width: "100%", boxSizing: "border-box" }} value={templateForm.subject} onChange={e => setTemplateForm(f => ({ ...f, subject: e.target.value }))} />
                      <div style={{ fontSize: 13, color: T.dim, marginTop: 4 }}>Use {"{{firstName}}"} for the recipient's first name</div>
                    </div>
                    <div style={{ marginBottom: 12 }}>
                      <label style={s.label}>Email Body</label>
                      <textarea style={{ ...s.mInput(mobile), width: "100%", boxSizing: "border-box", minHeight: 250, fontSize: 13, resize: "vertical", lineHeight: 1.6 }} value={templateForm.bodyText} onChange={e => setTemplateForm(f => ({ ...f, bodyText: e.target.value }))} />
                      <div style={{ fontSize: 13, color: T.dim, marginTop: 4 }}>Blank line = new paragraph · **bold** · Lines starting with "- " become bullet lists · {"{{firstName}}"} {"{{signInButton}}"} {"{{roleLabel}}"}</div>
                    </div>
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ fontSize: 13, color: T.dim, marginBottom: 4 }}>Live Preview:</div>
                      <div style={{ fontSize: 13, background: "#fff", border: `1px solid ${T.borderLight}`, borderRadius: 6, padding: 16, maxHeight: 300, overflowY: "auto" }} dangerouslySetInnerHTML={{ __html: plainTextToHtml(templateForm.bodyText).replace(/\{\{signInButton\}\}/g, '<p style="text-align:center;margin:20px 0;"><span style="display:inline-block;padding:12px 24px;background:#2E5090;color:#fff;border-radius:6px;font-weight:600;font-size:14px;">Go to BCLT HomeBase →</span></p>').replace(/\{\{firstName\}\}/g, 'Jane').replace(/\{\{roleLabel\}\}/g, 'maintenance') }} />
                    </div>
                    <div style={{ display: "flex", gap: 10 }}>
                      <button style={s.btn()} onClick={async () => {
                        try {
                          const bodyHtml = plainTextToHtml(templateForm.bodyText);
                          await updateEmailTemplate(tpl.id, { subject: templateForm.subject, bodyHtml, name: templateForm.name.trim(), description: templateForm.description });
                          setEmailTemplates(prev => prev.map(t => t.id === tpl.id ? { ...t, name: templateForm.name.trim(), subject: templateForm.subject, body_html: bodyHtml, description: templateForm.description, updated_at: new Date().toISOString() } : t));
                          setEditingTemplate(null);
                          showSuccess("Template saved!");
                        } catch (err) { showSuccess("Error: " + err.message); }
                      }}>Save Template</button>
                      <button style={s.btn("ghost")} onClick={() => setEditingTemplate(null)}>Cancel</button>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* PREFERENCES TAB (Resident) */}
      {tab === "Preferences" && !isStaff && (() => {
        const myRes = LIVE_RESIDENTS.find(r => r.id === rc?.id) || {};
        return (
        <div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("prefs_contact")}</div>
            <div style={{ marginBottom: 14 }}>
              <label style={s.label}>{t("prefs_preferred_channel")}</label>
              <ContactMethodPicker value={commPrefs.preferredChannel} disabled={!myRes._uuid} mobile={mobile}
                hasPhone={!!myRes.phone} hasConsent={smsConsent}
                onPick={ch => savePreferredChannel(myRes, ch, setCommPrefs, showSuccess)} />
            </div>
            {/* Read-only display of contact info pulled from My Profile → Contact */}
            <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 6, padding: 12, background: T.bg, borderRadius: T.radiusSm }}>
              <div>
                <div style={{ fontSize: 13, color: T.dim, marginBottom: 4 }}>{t("prefs_phone_on_file")}</div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{myRes.phone || t("prefs_not_set")}</div>
              </div>
              <div>
                <div style={{ fontSize: 13, color: T.dim, marginBottom: 4 }}>{t("prefs_email_on_file")}</div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{myRes.email || t("prefs_not_set")}</div>
              </div>
            </div>
            <div style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>
              {t("prefs_update_from_profile_1")}<strong>{t("prefs_update_from_profile_strong")}</strong>{t("prefs_update_from_profile_2")}
            </div>
            {/* SMS Consent — same as My Profile */}
            <div style={{ padding: "12px 14px", background: T.bg, borderRadius: T.radiusSm, border: `1px solid ${T.border}` }}>
              <div style={{ fontWeight: 600, marginBottom: 8, fontSize: 13 }}>{t("prefs_sms_consent")}</div>
              <label style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: myRes._uuid ? "pointer" : "not-allowed" }}>
                <input type="checkbox" checked={smsConsent} disabled={!myRes._uuid} onChange={async (e) => {
                  const consent = e.target.checked;
                  const prev = smsConsent;
                  setSmsConsent(consent); // optimistic
                  try {
                    await updateResidentContact(myRes._uuid, { smsConsent: consent });
                    myRes.smsConsent = consent;
                    showSuccess(consent ? t("prefs_sms_consent_recorded_short") : t("prefs_sms_consent_removed_short"));
                  } catch (err) {
                    setSmsConsent(prev); // roll back
                    showSuccess("Error: " + err.message);
                  }
                }} style={{ marginTop: 3, width: 18, height: 18 }} />
                <span style={{ fontSize: 13, lineHeight: 1.5, color: T.text }}>
                  {t("prefs_sms_consent_body")}
                </span>
              </label>
            </div>
          </div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>{t("prefs_delivery")}</div>
            <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 14 }}>
              <div><label style={s.label}>{t("prefs_quiet_start")}</label><input style={s.mInput(mobile)} type="time" value={commPrefs.quietHoursStart} onChange={e => setCommPrefs(prev => ({ ...prev, quietHoursStart: e.target.value }))} /></div>
              <div><label style={s.label}>{t("prefs_quiet_end")}</label><input style={s.mInput(mobile)} type="time" value={commPrefs.quietHoursEnd} onChange={e => setCommPrefs(prev => ({ ...prev, quietHoursEnd: e.target.value }))} /></div>
            </div>
            <div>
              <label style={s.label}>{t("prefs_language")}</label>
              <select style={{ ...s.select, width: "100%" }} value={commPrefs.language} onChange={e => setCommPrefs(prev => ({ ...prev, language: e.target.value }))}>
                <option value="en">{t("prefs_language_en")}</option>
                <option value="es">{t("prefs_language_es")}</option>
              </select>
            </div>
            <div style={{ marginTop: 14, padding: 12, background: T.bg, borderRadius: T.radiusSm, fontSize: 13, color: T.muted }}>
              {t("prefs_reply_stop_note")}
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
};

// ── ADMIN MAINTENANCE (with assignment) ────────────────────
// ── MAINTENANCE: Intake + Work Orders ──
const propertyDisplayName = (slug) => LIVE_PROPERTIES.find(p => p.id === slug)?.name || slug || "—";

const MaintenanceDetailModal = ({ row, onClose, onUpdate, staffMembers, vendors, isStaff, currentUserName, mobile }) => {
  const notes = Array.isArray(row.notes) ? row.notes : [];
  const isIntake = row.status === "new" || row.status === "needs-info";
  const ven = vendors.find(v => v.id === row.vendorId);
  // Only show active admin / maintenance / property managers as possible assignees.
  // Always include the current assignee even if their role/active state changed, so it remains visible.
  const assignableStaff = staffMembers.filter(s =>
    s.active && (s.role === "admin" || s.role === "maintenance" || s.role === "property_manager")
  );
  const currentAssignee = row.assignedTo && !assignableStaff.some(s => s.name === row.assignedTo)
    ? staffMembers.find(s => s.name === row.assignedTo)
    : null;
  const staffOptions = currentAssignee ? [...assignableStaff, currentAssignee] : assignableStaff;
  const [tab, setTab] = useState(isIntake ? "review" : "update");
  const [draft, setDraft] = useState({
    status: row.status,
    assignedTo: row.assignedTo || "",
    vendorId: row.vendorId || "",
    priority: row.priority,
    projectedComplete: row.projectedComplete || "",
    note: "",
    rejectionReason: "",
  });

  const addNote = (existing, text, by) => [...existing, { by: by || "Admin", date: todayPT(), text }];

  const handleConvert = () => {
    if (!draft.assignedTo && !draft.vendorId) {
      alert("Assign a staff member or vendor before converting to a work order.");
      return;
    }
    const changes = {
      status: "todo",
      assignedTo: draft.assignedTo || null,
      vendorId: draft.vendorId || null,
      priority: draft.priority,
      projectedComplete: draft.projectedComplete || null,
      convertedAt: new Date().toISOString(),
    };
    if (draft.note.trim()) changes.notes = addNote(notes, `Converted to work order. ${draft.note.trim()}`, currentUserName || "Admin");
    else changes.notes = addNote(notes, "Converted to work order.", currentUserName || "Admin");
    onUpdate(row.id, changes);
    onClose();
  };

  const handleNeedsInfo = () => {
    if (!draft.note.trim()) { alert("Add a note describing what info you need."); return; }
    onUpdate(row.id, { status: "needs-info", notes: addNote(notes, `Needs info: ${draft.note.trim()}`, currentUserName || "Admin") });
    onClose();
  };

  const handleReject = () => {
    if (!draft.rejectionReason.trim()) { alert("Add a rejection reason."); return; }
    onUpdate(row.id, { status: "rejected", rejectionReason: draft.rejectionReason.trim(), notes: addNote(notes, `Rejected: ${draft.rejectionReason.trim()}`, currentUserName || "Admin") });
    onClose();
  };

  const handleUpdate = () => {
    const changes = {
      status: draft.status,
      assignedTo: draft.assignedTo || null,
      vendorId: draft.vendorId || null,
      priority: draft.priority,
      projectedComplete: draft.projectedComplete || null,
    };
    if (draft.status === "done" && !row.completedDate) changes.completedDate = todayPT();
    if (draft.note.trim()) changes.notes = addNote(notes, draft.note.trim(), currentUserName || "Admin");
    onUpdate(row.id, changes);
    onClose();
  };

  return (
    <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.5)", zIndex: 9999, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={onClose}>
      <div onClick={e => e.stopPropagation()} style={{ background: T.surface, borderRadius: T.radius, maxWidth: 720, width: "100%", maxHeight: "90vh", overflowY: "auto", padding: 24 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 14, gap: 10 }}>
          <div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
              <Badge status={row.priority} type="priority" />
              <Badge status={row.status} />
              <span style={{ fontSize: 13, color: T.dim }}>{row.id} · {row.source === "resident" ? "Resident-submitted" : row.source === "qr_code" ? "QR code (not signed in)" : "Staff-created"}</span>
            </div>
            <h2 style={{ margin: 0, fontSize: 18 }}>{row.description}</h2>
          </div>
          <button style={s.btn("ghost")} onClick={onClose}>✕</button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: mobile ? "1fr" : "1fr 1fr", gap: 10, padding: 12, background: T.bg, borderRadius: T.radiusSm, marginBottom: 16, fontSize: 13 }}>
          <div><span style={{ color: T.muted }}>Requester: </span><span style={{ fontWeight: 600 }}>{row.residentName || row.requesterName || "—"}</span></div>
          <div><span style={{ color: T.muted }}>Property: </span><span style={{ fontWeight: 600 }}>{propertyDisplayName(row.propertyId)}</span></div>
          <div><span style={{ color: T.muted }}>Unit: </span><span style={{ fontWeight: 600 }}>{row.unit || "—"}</span></div>
          <div><span style={{ color: T.muted }}>Category: </span><span style={{ fontWeight: 600 }}>{row.category}</span></div>
          <div><span style={{ color: T.muted }}>Submitted: </span>{row.submitted || "—"}</div>
          <div><span style={{ color: T.muted }}>Assignee: </span>{row.assignedTo || "Unassigned"}{ven ? ` · ${ven.company}` : ""}</div>
          {row.projectedComplete && <div><span style={{ color: T.muted }}>Projected: </span>{row.projectedComplete}</div>}
          {row.completedDate && <div><span style={{ color: T.muted }}>Completed: </span>{row.completedDate}</div>}
          {row.rejectionReason && <div style={{ gridColumn: "1 / -1", color: T.danger }}><span style={{ color: T.muted }}>Rejection reason: </span>{row.rejectionReason}</div>}
        </div>

        {Array.isArray(row.photos) && row.photos.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: T.muted, marginBottom: 8 }}>Photos ({row.photos.length})</div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {row.photos.map((p, i) => {
                const url = typeof p === "string" ? p : p.url;
                const name = typeof p === "string" ? `photo-${i + 1}` : (p.name || `photo-${i + 1}`);
                if (!url) return null;
                return (
                  <a key={i} href={url} target="_blank" rel="noreferrer" title={name} style={{ display: "block", width: 96, height: 96, borderRadius: T.radiusSm, overflow: "hidden", border: `1px solid ${T.border}` }}>
                    <img src={url} alt={name} style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  </a>
                );
              })}
            </div>
          </div>
        )}

        {notes.length > 0 && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: T.muted, marginBottom: 8 }}>Notes History</div>
            <div style={{ padding: 12, background: T.bg, borderRadius: T.radiusSm }}>
              {notes.map((n, i) => (
                <div key={i} style={{ fontSize: 13, color: T.text, marginBottom: 6, paddingBottom: 6, borderBottom: i < notes.length - 1 ? `1px solid ${T.border}` : "none" }}>
                  <span style={{ fontWeight: 600 }}>{n.by}</span> <span style={{ color: T.dim }}>({n.date})</span>: {n.text}
                </div>
              ))}
            </div>
          </div>
        )}

        {isIntake ? (
          <div>
            <div style={{ display: "flex", gap: 6, marginBottom: 14, borderBottom: `1px solid ${T.border}` }}>
              {[["review", "Approve / Convert"], ["needsinfo", "Needs Info"], ["reject", "Reject"]].map(([k, label]) => (
                <button key={k} onClick={() => setTab(k)} style={{ ...s.btn("ghost"), background: "transparent", borderRadius: 0, borderBottom: tab === k ? `2px solid ${T.accent}` : "2px solid transparent", color: tab === k ? T.accent : T.text }}>{label}</button>
              ))}
            </div>

            {tab === "review" && (
              <div>
                <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
                  <div>
                    <label style={s.label}>Assign To Staff</label>
                    <select style={{ ...s.mSelect(mobile), width: "100%" }} value={draft.assignedTo} onChange={e => setDraft(d => ({ ...d, assignedTo: e.target.value }))}>
                      <option value="">—</option>
                      {staffOptions.map(m => <option key={m.id} value={m.name}>{m.name}{m.role === "property_manager" ? " (PM)" : m.role === "admin" ? " (Admin)" : " (Maint)"}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={s.label}>Or Assign Vendor</label>
                    <select style={{ ...s.mSelect(mobile), width: "100%" }} value={draft.vendorId} onChange={e => setDraft(d => ({ ...d, vendorId: e.target.value }))}>
                      <option value="">—</option>
                      {vendors.filter(v => v.active).map(v => <option key={v.id} value={v.id}>{v.company} ({v.trade})</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={s.label}>Priority</label>
                    <select style={{ ...s.mSelect(mobile), width: "100%" }} value={draft.priority} onChange={e => setDraft(d => ({ ...d, priority: e.target.value }))}>
                      {["routine", "urgent", "critical"].map(p => <option key={p} value={p}>{p}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={s.label}>Projected Complete</label>
                    <input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={draft.projectedComplete} onChange={e => setDraft(d => ({ ...d, projectedComplete: e.target.value }))} />
                  </div>
                </div>
                <div style={{ marginBottom: 14 }}>
                  <label style={s.label}>Note (optional)</label>
                  <textarea style={{ ...s.input, width: "100%", minHeight: 60, resize: "vertical" }} placeholder="Notes for the work order..." value={draft.note} onChange={e => setDraft(d => ({ ...d, note: e.target.value }))} />
                </div>
                <button style={s.btn("primary")} onClick={handleConvert}>✓ Convert to Work Order</button>
              </div>
            )}

            {tab === "needsinfo" && (
              <div>
                <div style={{ marginBottom: 14 }}>
                  <label style={s.label}>What info do you need from the requester?</label>
                  <textarea style={{ ...s.input, width: "100%", minHeight: 80, resize: "vertical" }} placeholder="e.g. Which bathroom? When does it happen?" value={draft.note} onChange={e => setDraft(d => ({ ...d, note: e.target.value }))} />
                </div>
                <button style={s.btn("primary")} onClick={handleNeedsInfo}>Request More Info</button>
              </div>
            )}

            {tab === "reject" && (
              <div>
                <div style={{ marginBottom: 14 }}>
                  <label style={s.label}>Rejection Reason</label>
                  <textarea style={{ ...s.input, width: "100%", minHeight: 80, resize: "vertical" }} placeholder="Reason for rejecting this request..." value={draft.rejectionReason} onChange={e => setDraft(d => ({ ...d, rejectionReason: e.target.value }))} />
                </div>
                <button style={{ ...s.btn("primary"), background: T.danger }} onClick={handleReject}>Reject Request</button>
              </div>
            )}
          </div>
        ) : (
          <div>
            <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
              <div>
                <label style={s.label}>Status</label>
                <select style={{ ...s.mSelect(mobile), width: "100%" }} value={draft.status} onChange={e => setDraft(d => ({ ...d, status: e.target.value }))}>
                  <option value="todo">To Do</option>
                  <option value="in-progress">In Progress</option>
                  <option value="done">Done</option>
                </select>
              </div>
              <div>
                <label style={s.label}>Priority</label>
                <select style={{ ...s.mSelect(mobile), width: "100%" }} value={draft.priority} onChange={e => setDraft(d => ({ ...d, priority: e.target.value }))}>
                  {["routine", "urgent", "critical"].map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </div>
              <div>
                <label style={s.label}>Assigned Staff</label>
                <select style={{ ...s.mSelect(mobile), width: "100%" }} value={draft.assignedTo} onChange={e => setDraft(d => ({ ...d, assignedTo: e.target.value }))}>
                  <option value="">Unassigned</option>
                  {staffOptions.map(m => <option key={m.id} value={m.name}>{m.name}{m.role === "property_manager" ? " (PM)" : m.role === "admin" ? " (Admin)" : " (Maint)"}</option>)}
                </select>
              </div>
              <div>
                <label style={s.label}>Vendor</label>
                <select style={{ ...s.mSelect(mobile), width: "100%" }} value={draft.vendorId} onChange={e => setDraft(d => ({ ...d, vendorId: e.target.value }))}>
                  <option value="">—</option>
                  {vendors.filter(v => v.active).map(v => <option key={v.id} value={v.id}>{v.company} ({v.trade})</option>)}
                </select>
              </div>
              <div>
                <label style={s.label}>Projected Complete</label>
                <input type="date" style={{ ...s.mInput(mobile), width: "100%" }} value={draft.projectedComplete} onChange={e => setDraft(d => ({ ...d, projectedComplete: e.target.value }))} />
              </div>
            </div>
            <div style={{ marginBottom: 14 }}>
              <label style={s.label}>Add Note</label>
              <textarea style={{ ...s.input, width: "100%", minHeight: 60, resize: "vertical" }} placeholder="Add a note..." value={draft.note} onChange={e => setDraft(d => ({ ...d, note: e.target.value }))} />
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <button style={s.btn("primary")} onClick={handleUpdate}>Save Changes</button>
              <button style={s.btn("ghost")} onClick={onClose}>Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const AdminMaintenance = ({ mobile, maintenance, onUpdate, onAdd, staffMembers = [], vendors = [], profile, pendingOpenId, onClearPendingOpen }) => {
  const maintStaff = staffMembers.filter(s => s.active && (s.role === "maintenance" || s.role === "admin" || s.role === "property_manager")).filter((s, i, arr) => arr.findIndex(x => x.name === s.name) === i);
  const staffName = profile?.displayName || profile?.email?.split("@")[0] || null;
  const isMaintStaff = !!(staffName && maintStaff.some(m => m.name === staffName));

  const [topTab, setTopTab] = useState("intake");
  const [selected, setSelected] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [assigneeFilter, setAssigneeFilter] = useState(isMaintStaff ? "mine" : "all");
  const [createForm, setCreateForm] = useState({ unit: "", category: "Plumbing", priority: "routine", description: "", requesterName: "", assignedTo: "", vendorId: "" });
  const [success, showSuccess] = useSuccess();

  // Re-sync selected row whenever maintenance updates so the modal reflects latest data
  useEffect(() => {
    if (!selected) return;
    const updated = maintenance.find(m => m.id === selected.id);
    if (updated && updated !== selected) setSelected(updated);
  }, [maintenance, selected]);

  // If we arrived here from a dashboard click, open the detail modal for that work order.
  useEffect(() => {
    if (!pendingOpenId) return;
    const row = maintenance.find(m => m.id === pendingOpenId);
    if (row) {
      // Switch to whichever top tab makes the row visible.
      // Status taxonomy: intake = new/needs-info/submitted (legacy),
      // archive = done/rejected/completed, workorders = everything else.
      const isIntake = row.status === "new" || row.status === "needs-info" || row.status === "submitted";
      const isArchive = row.status === "done" || row.status === "rejected" || row.status === "completed";
      setTopTab(isIntake ? "intake" : isArchive ? "archive" : "workorders");
      setSelected(row);
    }
    if (onClearPendingOpen) onClearPendingOpen();
  }, [pendingOpenId, maintenance]);

  // Intake covers new + needs-info, plus legacy "submitted" rows from before the
  // status pipeline expanded so nothing hides from the queue.
  const intakeRows = maintenance.filter(m => m.status === "new" || m.status === "needs-info" || m.status === "submitted");
  const todoRows = maintenance.filter(m => m.status === "todo" || m.status === "in-progress");
  const archiveRows = maintenance.filter(m => m.status === "done" || m.status === "rejected" || m.status === "completed");

  const applyAssignee = (rows) => assigneeFilter === "mine" && staffName ? rows.filter(r => r.assignedTo === staffName) : rows;

  const issueCol = {
    key: "description", label: "Issue",
    render: (v, row) => (
      <div>
        <div style={{ fontWeight: 600, color: T.accent }}>{v}</div>
        <div style={{ fontSize: 13, color: T.dim, marginTop: 2 }}>{row.id} · {row.source === "resident" ? "From resident" : row.source === "qr_code" ? "QR code" : "Staff"}</div>
      </div>
    ),
    sortValue: row => (row.description || "").toLowerCase(),
  };

  const propertyOptions = [...new Set(maintenance.map(m => propertyDisplayName(m.propertyId)))];

  const intakeCols = [
    issueCol,
    { key: "residentName", label: "Requester", render: (v, row) => v || row.requesterName || "—", sortValue: row => (row.residentName || row.requesterName || "").toLowerCase() },
    { key: "propertyId", label: "Property", render: v => propertyDisplayName(v), filterOptions: propertyOptions, filterValue: row => propertyDisplayName(row.propertyId) },
    { key: "unit", label: "Unit" },
    { key: "category", label: "Category", filterOptions: [...new Set(intakeRows.map(m => m.category))] },
    { key: "priority", label: "Priority", render: v => <Badge status={v} type="priority" />, filterOptions: ["critical", "urgent", "routine"], filterValue: row => row.priority },
    { key: "status", label: "Status", render: v => <Badge status={v} />, filterOptions: ["new", "needs-info", "submitted"], filterValue: row => row.status },
    { key: "submitted", label: "Submitted" },
  ];

  const workOrderCols = [
    issueCol,
    { key: "residentName", label: "Requester", render: (v, row) => v || row.requesterName || "—", sortValue: row => (row.residentName || row.requesterName || "").toLowerCase() },
    { key: "propertyId", label: "Property", render: v => propertyDisplayName(v), filterOptions: propertyOptions, filterValue: row => propertyDisplayName(row.propertyId) },
    { key: "unit", label: "Unit" },
    { key: "category", label: "Category", filterOptions: [...new Set(maintenance.map(m => m.category))] },
    { key: "priority", label: "Priority", render: v => <Badge status={v} type="priority" />, filterOptions: ["critical", "urgent", "routine"], filterValue: row => row.priority },
    { key: "status", label: "Status", render: v => <Badge status={v} />, filterOptions: ["todo", "in-progress"], filterValue: row => row.status },
    { key: "assignedTo", label: "Assignee", render: v => v || <span style={{ color: T.danger }}>Unassigned</span>, filterValue: row => row.assignedTo || "Unassigned" },
    { key: "vendorId", label: "Vendor", render: v => vendors.find(x => x.id === v)?.company || "—", filterOptions: [...new Set(vendors.map(v => v.company))], filterValue: row => vendors.find(x => x.id === row.vendorId)?.company || "" },
    { key: "projectedComplete", label: "Projected", render: v => v || "—" },
  ];

  const archiveCols = [
    issueCol,
    { key: "residentName", label: "Requester", render: (v, row) => v || row.requesterName || "—", sortValue: row => (row.residentName || row.requesterName || "").toLowerCase() },
    { key: "propertyId", label: "Property", render: v => propertyDisplayName(v), filterOptions: propertyOptions, filterValue: row => propertyDisplayName(row.propertyId) },
    { key: "unit", label: "Unit" },
    { key: "category", label: "Category", filterOptions: [...new Set(archiveRows.map(m => m.category))] },
    { key: "status", label: "Status", render: v => <Badge status={v} />, filterOptions: ["done", "rejected", "completed"], filterValue: row => row.status },
    { key: "assignedTo", label: "Worked By", render: v => v || <span style={{ color: T.dim }}>—</span> },
    { key: "completedDate", label: "Closed", render: (v, row) => v || row.convertedAt?.slice(0, 10) || "—" },
  ];

  const currentRows = topTab === "intake" ? intakeRows : topTab === "archive" ? applyAssignee(archiveRows) : applyAssignee(todoRows);
  const currentCols = topTab === "intake" ? intakeCols : topTab === "archive" ? archiveCols : workOrderCols;

  const csvExport = () => {
    if (topTab === "intake") {
      generateCSV([
        { label: "Issue", key: "description" }, { label: "Requester", key: "residentName", exportValue: r => r.residentName || r.requesterName || "" },
        { label: "Property", key: "propertyId", exportValue: r => propertyDisplayName(r.propertyId) }, { label: "Unit", key: "unit" },
        { label: "Category", key: "category" }, { label: "Priority", key: "priority" }, { label: "Status", key: "status" }, { label: "Submitted", key: "submitted" }, { label: "ID", key: "id" },
      ], currentRows, "maintenance_intake");
    } else if (topTab === "archive") {
      generateCSV([
        { label: "Issue", key: "description" }, { label: "Requester", key: "residentName", exportValue: r => r.residentName || r.requesterName || "" },
        { label: "Property", key: "propertyId", exportValue: r => propertyDisplayName(r.propertyId) }, { label: "Unit", key: "unit" },
        { label: "Category", key: "category" }, { label: "Status", key: "status" },
        { label: "Worked By", key: "assignedTo", exportValue: r => r.assignedTo || "" },
        { label: "Closed", key: "completedDate" }, { label: "ID", key: "id" },
      ], currentRows, "maintenance_archive");
    } else {
      generateCSV([
        { label: "Issue", key: "description" }, { label: "Requester", key: "residentName", exportValue: r => r.residentName || r.requesterName || "" },
        { label: "Property", key: "propertyId", exportValue: r => propertyDisplayName(r.propertyId) }, { label: "Unit", key: "unit" },
        { label: "Category", key: "category" }, { label: "Priority", key: "priority" }, { label: "Status", key: "status" },
        { label: "Assignee", key: "assignedTo", exportValue: r => r.assignedTo || "Unassigned" },
        { label: "Vendor", key: "vendorId", exportValue: r => vendors.find(v => v.id === r.vendorId)?.company || "" },
        { label: "Projected", key: "projectedComplete" }, { label: "Completed", key: "completedDate" }, { label: "ID", key: "id" },
      ], currentRows, "maintenance_workorders");
    }
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 10 }}>
        <div><h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>{mobile ? "Requests" : "Maintenance"}</h1>{!mobile && <p style={s.sectionSub}>Triage intake requests and manage work orders</p>}</div>
        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => setShowCreate(v => !v)} style={{ ...s.btn(showCreate ? "ghost" : "primary"), fontSize: 13 }}>{showCreate ? "Cancel" : "New Work Order"}</button>
          <ExportButton mobile={mobile} onClick={csvExport} />
        </div>
      </div>
      <SuccessMessage message={success} />

      {showCreate && (
        <div style={{ ...s.card, borderLeft: `3px solid ${T.warn}`, marginBottom: 16 }}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Create Work Order (staff-initiated)</div>
          <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
            <div><label style={s.label}>Unit *</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={createForm.unit} onChange={e => setCreateForm(f => ({ ...f, unit: e.target.value }))}>
                <option value="">Select unit...</option>
                {LIVE_RESIDENTS.map(r => <option key={r.id} value={r.unit}>{r.unit} — {r.name}</option>)}
              </select>
            </div>
            <div><label style={s.label}>Requester (optional)</label>
              <input style={{ ...s.mInput(mobile), width: "100%" }} value={createForm.requesterName} onChange={e => setCreateForm(f => ({ ...f, requesterName: e.target.value }))} placeholder="Who reported this?" />
            </div>
            <div><label style={s.label}>Category</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={createForm.category} onChange={e => setCreateForm(f => ({ ...f, category: e.target.value }))}>
                {["Plumbing", "Electrical", "HVAC", "Appliance", "Structural", "Pest", "Other"].map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div><label style={s.label}>Priority</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={createForm.priority} onChange={e => setCreateForm(f => ({ ...f, priority: e.target.value }))}>
                {["routine", "urgent", "critical"].map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div><label style={s.label}>Assign To Staff</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={createForm.assignedTo} onChange={e => setCreateForm(f => ({ ...f, assignedTo: e.target.value }))}>
                <option value="">Unassigned</option>
                {maintStaff.map(m => <option key={m.id} value={m.name}>{m.name}</option>)}
              </select>
            </div>
            <div><label style={s.label}>Vendor</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={createForm.vendorId} onChange={e => setCreateForm(f => ({ ...f, vendorId: e.target.value }))}>
                <option value="">—</option>
                {vendors.filter(v => v.active).map(v => <option key={v.id} value={v.id}>{v.company} ({v.trade})</option>)}
              </select>
            </div>
          </div>
          <div style={{ marginBottom: 14 }}><label style={s.label}>Description *</label><textarea style={{ ...s.mInput(mobile), width: "100%", minHeight: 60, resize: "vertical" }} value={createForm.description} onChange={e => setCreateForm(f => ({ ...f, description: e.target.value }))} placeholder="Describe the issue..." /></div>
          <button disabled={!createForm.unit || !createForm.description.trim()} onClick={() => {
            const res = LIVE_RESIDENTS.find(r => r.unit === createForm.unit);
            const req = {
              propertyId: res?.propertyId || "",
              unit: createForm.unit,
              category: createForm.category,
              priority: createForm.priority,
              description: createForm.description.trim(),
              source: "staff",
              status: "todo",
              requesterName: createForm.requesterName.trim() || null,
              assignedTo: createForm.assignedTo || null,
              vendorId: createForm.vendorId || null,
              notes: [],
            };
            if (onAdd) onAdd(req);
            showSuccess(`Work order created for unit ${createForm.unit}`);
            setCreateForm({ unit: "", category: "Plumbing", priority: "routine", description: "", requesterName: "", assignedTo: "", vendorId: "" });
            setShowCreate(false);
          }} style={{ ...s.mBtn("primary", mobile) }}>Create Work Order</button>
        </div>
      )}

      {/* Top tabs */}
      <div style={{ display: "flex", gap: 8, marginBottom: 14, borderBottom: `1px solid ${T.border}` }}>
        {[
          ["intake", `${mobile ? "To review" : "Intake"} (${intakeRows.length})`],
          ["workorders", `Work Orders (${todoRows.length})`],
          ["archive", `Archive (${archiveRows.length})`],
        ].map(([k, label]) => (
          <button key={k} onClick={() => setTopTab(k)} style={{ background: "transparent", border: "none", padding: "10px 14px", fontWeight: 600, cursor: "pointer", fontSize: 14, borderBottom: topTab === k ? `2px solid ${T.accent}` : "2px solid transparent", color: topTab === k ? T.accent : T.text }}>{label}</button>
        ))}
      </div>

      {/* Assignee filter for staff on the work orders + archive views */}
      {(topTab === "workorders" || topTab === "archive") && isMaintStaff && (
        <div style={{ display: "flex", gap: 6, marginBottom: 14, justifyContent: "flex-end" }}>
          <button style={s.btn(assigneeFilter === "mine" ? "primary" : "ghost")} onClick={() => setAssigneeFilter("mine")}>My Orders</button>
          <button style={s.btn(assigneeFilter === "all" ? "primary" : "ghost")} onClick={() => setAssigneeFilter("all")}>All</button>
        </div>
      )}

      {/* Stats — desktop only; on a phone the tab counts say the same thing */}
      <div style={{ display: mobile ? "none" : "flex", gap: 14, flexWrap: "wrap", marginBottom: 24 }}>
        {topTab === "intake" && (
          <>
            <StatCard label="New" value={maintenance.filter(m => m.status === "new").length} accent={T.warn} mobile={mobile} />
            <StatCard label="Needs Info" value={maintenance.filter(m => m.status === "needs-info").length} accent={T.info} mobile={mobile} />
          </>
        )}
        {topTab === "workorders" && (
          <>
            <StatCard label="To Do" value={maintenance.filter(m => m.status === "todo").length} accent={T.warn} mobile={mobile} />
            <StatCard label="In Progress" value={maintenance.filter(m => m.status === "in-progress").length} accent={T.info} mobile={mobile} />
            <StatCard label="Unassigned" value={maintenance.filter(m => (m.status === "todo" || m.status === "in-progress") && !m.assignedTo && !m.vendorId).length} accent={T.danger} mobile={mobile} />
          </>
        )}
        {topTab === "archive" && (
          <>
            <StatCard label="Done" value={maintenance.filter(m => MAINT_DONE(m)).length} accent={T.success} mobile={mobile} />
            <StatCard label="Rejected" value={maintenance.filter(m => m.status === "rejected").length} accent={T.danger} mobile={mobile} />
            <StatCard label="Total Archived" value={archiveRows.length} accent={T.muted} mobile={mobile} />
          </>
        )}
      </div>

      {mobile ? (
        // Phone: cards, most urgent first, instead of a ten-column table.
        currentRows.length === 0
          ? <div style={{ ...s.card, color: T.muted, fontSize: 14 }}>{topTab === "intake" ? "Nothing is waiting for review." : topTab === "archive" ? "Nothing archived yet." : (assigneeFilter === "mine" && isMaintStaff && todoRows.length > 0) ? `None assigned to you. Tap All to see the ${todoRows.length} open.` : "No open work orders."}</div>
          : [...currentRows].sort((a, b) => topTab === "archive"
              ? new Date(b.completedDate || b.submitted || 0) - new Date(a.completedDate || a.submitted || 0)
              : ({ critical: 0, urgent: 1, routine: 2 }[a.priority] ?? 3) - ({ critical: 0, urgent: 1, routine: 2 }[b.priority] ?? 3) || new Date(b.submitted || 0) - new Date(a.submitted || 0)
            ).map(m => <MaintRequestCard key={m.id} m={m} onClick={() => setSelected(m)} />)
      ) : (
        <div style={s.card}>
          <SortableTable mobile={mobile} columns={currentCols} data={currentRows} onRowClick={setSelected} />
        </div>
      )}

      {selected && (
        <MaintenanceDetailModal
          row={selected}
          onClose={() => setSelected(null)}
          onUpdate={(id, changes) => { onUpdate(id, changes); showSuccess("Updated"); }}
          staffMembers={maintStaff}
          vendors={vendors}
          isStaff={isMaintStaff}
          currentUserName={staffName}
          mobile={mobile}
        />
      )}
    </div>
  );
};

// --- ADMIN SETTINGS ---
const htmlToPlainText = (html) => {
  if (!html) return "";
  let text = html;
  text = text.replace(/<li[^>]*>\s*/gi, "- ");
  text = text.replace(/<\/li>/gi, "\n");
  text = text.replace(/<br\s*\/?>/gi, "\n");
  text = text.replace(/<\/p>/gi, "\n\n");
  text = text.replace(/<p[^>]*>/gi, "");
  text = text.replace(/<\/?(ul|ol)[^>]*>/gi, "\n");
  text = text.replace(/<strong>([^<]*)<\/strong>/gi, "**$1**");
  text = text.replace(/<b>([^<]*)<\/b>/gi, "**$1**");
  text = text.replace(/<a\s+href="mailto:([^"]*)"[^>]*>[^<]*<\/a>/gi, "$1");
  text = text.replace(/<[^>]+>/g, "");
  text = text.replace(/&rarr;/g, "→").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ");
  text = text.replace(/\n{3,}/g, "\n\n");
  return text.trim();
};

const plainTextToHtml = (text) => {
  if (!text) return "";
  const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const withBold = escaped.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  const paragraphs = withBold.split(/\n\n+/);
  return paragraphs.map(para => {
    const trimmed = para.trim();
    if (!trimmed) return "";
    const lines = trimmed.split("\n");
    const listItems = lines.filter(l => /^- /.test(l.trim()));
    if (listItems.length > 0 && listItems.length === lines.length) {
      return "<ul style=\"line-height:1.7;padding-left:20px;\">" + lines.map(l => "<li>" + l.trim().replace(/^- /, "") + "</li>").join("") + "</ul>";
    }
    return "<p style=\"margin-bottom:12px;\">" + lines.join("<br>") + "</p>";
  }).filter(Boolean).join("\n");
};

const AdminSettings = ({ mobile, settings, setSettings, darkMode, setDarkMode, maintenance, vendors, unitInspections, onReset, staffMembers: parentStaffMembers, allUnits: parentAllUnits, onDataChanged }) => {
  const tabs = ["Staff", "Property", "Notifications", "Payments", "Maintenance", "Audit Log", "System"];
  const [tab, setTab] = useState(tabs[0]);
  const [success, showSuccess] = useSuccess();
  const [newCat, setNewCat] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);
  const [userProfiles, setUserProfiles] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [inviteForm, setInviteForm] = useState({ email: "", role: "maintenance", residentId: "", firstName: "", lastName: "", phone: "", propertyId: "" });
  const [inviting, setInviting] = useState(false);
  const [auditEntries, setAuditEntries] = useState([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [staffList, setStaffList] = useState([]);
  const [loadingStaff, setLoadingStaff] = useState(false);
  const [staffForm, setStaffForm] = useState({ firstName: "", lastName: "", role: "maintenance", email: "", phone: "", propertyId: "" });
  const [editingStaff, setEditingStaff] = useState(null);
  const [editStaffForm, setEditStaffForm] = useState({});
  const [settingsPropIdx, setSettingsPropIdx] = useState(0);
  const [householdMembers, setHouseholdMembers] = useState([]);

  // When inviting a resident and a unit is picked, load that household's members
  // so the admin can quick-fill the form from an existing co-resident record.
  useEffect(() => {
    if (inviteForm.role === "resident" && inviteForm.residentId) {
      fetchHouseholdMembers(inviteForm.residentId).then(setHouseholdMembers).catch(() => setHouseholdMembers([]));
    } else {
      setHouseholdMembers([]);
    }
  }, [inviteForm.role, inviteForm.residentId]);

  useEffect(() => {
    if (tab === "Audit Log") {
      setLoadingAudit(true);
      fetchAuditLog(100).then(data => { setAuditEntries(data); setLoadingAudit(false); }).catch(() => setLoadingAudit(false));
    }
  }, [tab]);


  useEffect(() => {
    if (tab === "Staff") {
      setLoadingUsers(true);
      fetchUserProfiles()
        .then(data => { setUserProfiles(data || []); setLoadingUsers(false); })
        .catch(err => { console.warn("fetchUserProfiles failed:", err); setLoadingUsers(false); });
      // Also load staff so we can show phone/property/active fields that live there
      fetchStaffMembers().then(data => setStaffList(data || [])).catch(err => console.warn("fetchStaffMembers failed:", err));
    }
  }, [tab]);

  const handleInvite = async () => {
    if (!inviteForm.email) return;
    setInviting(true);
    try {
      const displayName = [inviteForm.firstName, inviteForm.lastName].filter(Boolean).join(" ") || null;
      const userRole = inviteForm.role;
      const result = await inviteUser(inviteForm.email, userRole, inviteForm.residentId || null, displayName);
      // Also create staff record for non-resident roles
      if (inviteForm.role !== "resident" && displayName) {
        try {
          await insertStaffMember({ name: displayName, role: inviteForm.role, email: inviteForm.email, phone: inviteForm.phone || "", propertyId: inviteForm.propertyId || "" });
        } catch (staffErr) { /* staff record is supplementary, don't block */ }
      }
      if (result?.warning) {
        showSuccess(`${displayName || inviteForm.email}: ${result.warning}`);
      } else {
        showSuccess(`${result?.resent ? "Re-sent welcome email to" : "Added and invited"} ${displayName || inviteForm.email}`);
      }
      setInviteForm({ email: "", role: "maintenance", residentId: "", firstName: "", lastName: "", phone: "", propertyId: "" });
      // Refresh user list
      const data = await fetchUserProfiles();
      setUserProfiles(data || []);
    } catch (err) {
      showSuccess("Error: " + (err.message || "Failed to add user"));
    } finally {
      setInviting(false);
    }
  };
  const upd = (section, key, val) => setSettings(p => ({ ...p, [section]: { ...p[section], [key]: val } }));

  return (
    <div>
      <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>Settings & Configuration</h1>
      <p style={s.sectionSub}>Manage property, notifications, and system preferences</p>
      <SuccessMessage message={success} />
      <TabBar tabs={tabs} active={tab} onChange={setTab} mobile={mobile} />

      {tab === "Staff" && (
        <div>
          <div style={{ ...s.card }}>
            <div style={{ fontWeight: 700, marginBottom: 6, fontSize: 15 }}>Add Staff Member</div>
            <p style={{ fontSize: 13, color: T.muted, marginTop: 0, marginBottom: 14 }}>
              For admins and maintenance only. To give a resident portal access, open their profile in the Residents section.
            </p>
            <div style={{ ...s.grid("1fr 1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
              <div>
                <label style={s.label}>First Name *</label>
                <input type="text" placeholder="First" value={inviteForm.firstName} onChange={e => setInviteForm(p => ({ ...p, firstName: e.target.value }))}
                  style={{ ...s.mInput(mobile), width: "100%" }} />
              </div>
              <div>
                <label style={s.label}>Last Name *</label>
                <input type="text" placeholder="Last" value={inviteForm.lastName} onChange={e => setInviteForm(p => ({ ...p, lastName: e.target.value }))}
                  style={{ ...s.mInput(mobile), width: "100%" }} />
              </div>
              <div>
                <label style={s.label}>Email *</label>
                <input type="email" placeholder="user@example.com" value={inviteForm.email} onChange={e => setInviteForm(p => ({ ...p, email: e.target.value }))}
                  style={{ ...s.mInput(mobile), width: "100%" }} />
              </div>
              <div>
                <label style={s.label}>Role</label>
                <select style={{ ...s.mSelect(mobile), width: "100%" }} value={inviteForm.role} onChange={e => setInviteForm(p => ({ ...p, role: e.target.value }))}>
                  <option value="admin">Admin / Property Manager</option>
                  <option value="maintenance">Maintenance Staff</option>
                </select>
              </div>
              <div>
                <label style={s.label}>Phone</label>
                <input type="tel" placeholder="(415) 555-0000" value={inviteForm.phone} onChange={e => setInviteForm(p => ({ ...p, phone: e.target.value }))}
                  style={{ ...s.mInput(mobile), width: "100%" }} />
              </div>
              <div>
                <label style={s.label}>Property</label>
                <select style={{ ...s.mSelect(mobile), width: "100%" }} value={inviteForm.propertyId} onChange={e => setInviteForm(p => ({ ...p, propertyId: e.target.value }))}>
                  <option value="">All Properties</option>
                  {LIVE_PROPERTIES.map(p => <option key={p._uuid || p.id} value={p._uuid || p.id}>{p.name}</option>)}
                </select>
              </div>
            </div>
            <button disabled={!inviteForm.email || !inviteForm.firstName.trim() || !inviteForm.lastName.trim() || inviting} onClick={handleInvite}
              style={{ ...s.mBtn("primary", mobile) }}>
              {inviting ? "Adding..." : "Add User & Send Invite"}
            </button>
            <div style={{ fontSize: 13, color: T.muted, marginTop: 8 }}>A magic link will be sent to their email so they can sign in.</div>
          </div>

          <div style={s.card}>
            {(() => { const staffOnly = userProfiles.filter(u => u.role !== "resident"); return (<>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Staff Directory ({staffOnly.length})</div>
            {loadingUsers ? (
              <div style={{ color: T.muted, padding: 20, textAlign: "center" }}>Loading...</div>
            ) : staffOnly.length === 0 ? (
              <EmptyState icon="👷" text="No staff yet. Add your first staff member above." />
            ) : (
              <table style={s.table}>
                <thead><tr>{["Name", "Email", "Role", "Property", "Phone", "Active", "Actions"].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
                <tbody>
                  {staffOnly.map(u => {
                    // Match this person to their staff_members row (if any) by email
                    const emailLc = (u.email || "").toLowerCase();
                    const staffRow = staffList.find(s2 => (s2.email || "").toLowerCase() === emailLc) || null;
                    const isEditing = editingStaff === u.id;
                    if (isEditing) {
                      return (
                        <tr key={u.id} style={{ background: T.accentDim }}>
                          <td style={s.td}><input value={editStaffForm.name || ""} onChange={e => setEditStaffForm(f => ({ ...f, name: e.target.value }))} style={{ ...s.input, padding: "4px 6px", fontSize: 13, width: "100%" }} /></td>
                          <td style={s.td}><span style={{ fontSize: 13, color: T.muted }}>{u.email}</span></td>
                          <td style={s.td}>
                            <select value={editStaffForm.role || u.role} onChange={e => setEditStaffForm(f => ({ ...f, role: e.target.value }))} style={{ ...s.select, fontSize: 13, padding: "2px 6px" }}>
                              <option value="admin">Admin</option>
                              <option value="maintenance">Maintenance</option>
                            </select>
                          </td>
                          <td style={s.td}>
                            <select value={editStaffForm.propertyId || ""} onChange={e => setEditStaffForm(f => ({ ...f, propertyId: e.target.value }))} style={{ ...s.select, fontSize: 13, padding: "2px 6px" }}>
                              <option value="">All</option>
                              {LIVE_PROPERTIES.map(p => <option key={p._uuid || p.id} value={p._uuid || p.id}>{p.name}</option>)}
                            </select>
                          </td>
                          <td style={s.td}><input value={editStaffForm.phone || ""} onChange={e => setEditStaffForm(f => ({ ...f, phone: e.target.value }))} placeholder="(415) 555-0000" style={{ ...s.input, padding: "4px 6px", fontSize: 13, width: "100%" }} /></td>
                          <td style={s.td}>
                            <Toggle checked={editStaffForm.active !== false} onChange={() => setEditStaffForm(f => ({ ...f, active: f.active === false }))} />
                          </td>
                          <td style={s.td}>
                            <button style={{ ...s.btn("primary"), fontSize: 13, padding: "2px 8px", marginRight: 4 }} onClick={async () => {
                              try {
                                // 1. Update user_profile (name + role)
                                const newName = (editStaffForm.name || "").trim();
                                const profileChanges = {};
                                if (newName && newName !== u.display_name) profileChanges.display_name = newName;
                                if (editStaffForm.role && editStaffForm.role !== u.role) profileChanges.role = editStaffForm.role;
                                if (Object.keys(profileChanges).length > 0) {
                                  await updateUserProfile(u.id, profileChanges);
                                }
                                // 2. Sync staff_members row for staff roles
                                const newRole = editStaffForm.role || u.role;
                                const isStaffNow = newRole === "admin" || newRole === "maintenance" || newRole === "property_manager";
                                if (isStaffNow) {
                                  const staffChanges = {
                                    name: newName || u.display_name || u.email,
                                    role: newRole,
                                    email: u.email,
                                    phone: editStaffForm.phone || null,
                                    propertyId: editStaffForm.propertyId || null,
                                    active: editStaffForm.active !== false,
                                  };
                                  if (staffRow) {
                                    await updateStaffMember(staffRow.id, staffChanges);
                                    setStaffList(prev => prev.map(s2 => s2.id === staffRow.id ? { ...s2, ...staffChanges } : s2));
                                  } else {
                                    const created = await insertStaffMember(staffChanges);
                                    setStaffList(prev => [created, ...prev]);
                                  }
                                } else if (staffRow) {
                                  // Demoted to resident — remove the staff row
                                  await deleteStaffMember(staffRow.id);
                                  setStaffList(prev => prev.filter(s2 => s2.id !== staffRow.id));
                                }
                                setUserProfiles(prev => prev.map(p => p.id === u.id ? { ...p, display_name: newName || p.display_name, role: newRole } : p));
                                setEditingStaff(null);
                                showSuccess(`${newName || u.email} updated`);
                                if (onDataChanged) onDataChanged();
                              } catch (err) { showSuccess("Error: " + (err.message || "Update failed")); }
                            }}>Save</button>
                            <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "2px 8px" }} onClick={() => setEditingStaff(null)}>Cancel</button>
                          </td>
                        </tr>
                      );
                    }
                    const phone = staffRow?.phone || u.phone || "—";
                    const propertyName = staffRow?.propertyName || u.property_name || "All";
                    const active = staffRow ? (staffRow.active !== false) : true;
                    const roleLabel = u.role === "property_manager" ? "PM" : u.role === "admin" ? "Admin" : u.role === "maintenance" ? "Maint" : "Resident";
                    return (
                    <tr key={u.id} style={{ opacity: active ? 1 : 0.55 }}>
                      <td style={s.td}><span style={{ fontWeight: 600 }}>{u.display_name || "—"}</span></td>
                      <td style={s.td}>{u.email}</td>
                      <td style={s.td}>
                        <span style={s.badge(u.role === "admin" ? T.accentDim : u.role === "property_manager" ? T.infoDim : u.role === "maintenance" ? T.warnDim : T.successDim, u.role === "admin" ? T.accent : u.role === "property_manager" ? T.info : u.role === "maintenance" ? T.warn : T.success)}>{roleLabel}</span>
                      </td>
                      <td style={s.td}><span style={{ fontSize: 13 }}>{propertyName}</span></td>
                      <td style={s.td}><span style={{ fontSize: 13 }}>{phone}</span></td>
                      <td style={s.td}>
                        <span style={s.badge(active ? T.successDim : T.dangerDim, active ? T.success : T.danger)}>{active ? "Yes" : "No"}</span>
                      </td>
                      <td style={s.td}>
                        <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "2px 8px", marginRight: 4 }} onClick={() => {
                          setEditingStaff(u.id);
                          setEditStaffForm({
                            name: u.display_name || "",
                            role: u.role,
                            phone: staffRow?.phone || "",
                            propertyId: staffRow?.propertyId || "",
                            active: staffRow ? staffRow.active : true,
                          });
                        }}>Edit</button>
                        <button style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13, padding: "2px 8px" }} onClick={async () => {
                          if (!confirm(`Remove ${u.email}? They will no longer be able to sign in or be assigned work orders.`)) return;
                          try {
                            await deleteUserProfile(u.id);
                            if (staffRow) {
                              try { await deleteStaffMember(staffRow.id); } catch (e) { /* non-blocking */ }
                              setStaffList(prev => prev.filter(s2 => s2.id !== staffRow.id));
                            }
                            setUserProfiles(prev => prev.filter(p => p.id !== u.id));
                            showSuccess(`${u.email} removed`);
                            if (onDataChanged) onDataChanged();
                          } catch (err) { showSuccess("Error: " + err.message); }
                        }}>Remove</button>
                      </td>
                    </tr>
                  );
                  })}
                </tbody>
              </table>
            )}
            </>); })()}
          </div>

          {/* Orphaned staff_members — directory entries with no portal user.
              Surfaced here so admins can clean up legacy / test rows that
              still appear in the maintenance assignee dropdowns. */}
          {(() => {
            const userEmails = new Set(userProfiles.map(u => (u.email || "").toLowerCase()).filter(Boolean));
            const orphans = staffList.filter(s => !s.email || !userEmails.has((s.email || "").toLowerCase()));
            if (orphans.length === 0) return null;
            return (
              <div style={{ ...s.card, borderLeft: `3px solid ${T.warn}` }}>
                <div style={{ fontWeight: 700, marginBottom: 6, fontSize: 15 }}>Directory-Only Staff Records ({orphans.length})</div>
                <p style={{ fontSize: 13, color: T.muted, marginTop: 0, marginBottom: 14 }}>
                  These staff entries don't have a portal login. They show up in maintenance assignee dropdowns — remove any that are stale or test rows.
                </p>
                <table style={s.table}>
                  <thead><tr>{["Name", "Role", "Email", "Phone", "Property", "Active", "Actions"].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
                  <tbody>
                    {orphans.map(st => (
                      <tr key={st.id} style={{ opacity: st.active === false ? 0.55 : 1 }}>
                        <td style={s.td}><span style={{ fontWeight: 600 }}>{st.name}</span></td>
                        <td style={s.td}><span style={s.badge(st.role === "admin" ? T.accentDim : st.role === "property_manager" ? T.infoDim : T.warnDim, st.role === "admin" ? T.accent : st.role === "property_manager" ? T.info : T.warn)}>{st.role === "property_manager" ? "PM" : st.role === "admin" ? "Admin" : "Maint"}</span></td>
                        <td style={s.td}><span style={{ fontSize: 13 }}>{st.email || "—"}</span></td>
                        <td style={s.td}><span style={{ fontSize: 13 }}>{st.phone || "—"}</span></td>
                        <td style={s.td}><span style={{ fontSize: 13 }}>{st.propertyName || "All"}</span></td>
                        <td style={s.td}><span style={s.badge(st.active !== false ? T.successDim : T.dangerDim, st.active !== false ? T.success : T.danger)}>{st.active !== false ? "Yes" : "No"}</span></td>
                        <td style={s.td}>
                          <button style={{ ...s.btn("ghost"), color: T.danger, fontSize: 13, padding: "2px 8px" }} onClick={async () => {
                            if (!confirm(`Remove "${st.name}" from the staff directory?`)) return;
                            try {
                              await deleteStaffMember(st.id);
                              setStaffList(prev => prev.filter(s2 => s2.id !== st.id));
                              showSuccess(`${st.name} removed`);
                              if (onDataChanged) onDataChanged();
                            } catch (err) { showSuccess("Error: " + err.message); }
                          }}>Remove</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })()}
        </div>
      )}

      {tab === "Property" && (
        <div>
          <div style={s.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Property Information</div>
              {LIVE_PROPERTIES.length > 1 && (
                <select style={{ ...s.select, fontSize: 13, padding: "6px 10px" }} value={settingsPropIdx} onChange={e => setSettingsPropIdx(Number(e.target.value))}>
                  {LIVE_PROPERTIES.map((p, i) => <option key={p._uuid || i} value={i}>{p.name}</option>)}
                </select>
              )}
            </div>
            {(() => {
              const prop = LIVE_PROPERTIES[settingsPropIdx] || LIVE_PROPERTIES[0] || {};
              return (
                <>
                  <DetailRow label="Property Name" value={prop.name || "—"} />
                  <DetailRow label="Address" value={prop.address || "—"} />
                  <DetailRow label="Type" value={prop.type || "—"} />
                  <DetailRow label="Year Built" value={prop.yearBuilt || "—"} />
                  <DetailRow label="Total Units" value={prop.totalUnits || 0} />
                </>
              );
            })()}
          </div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Management Contact</div>
            {(() => {
              const allStaff = (parentStaffMembers || staffList || []).filter(st => st.active);
              const selectedStaff = allStaff.find(st => st.name === settings.property.manager);
              return (
                <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 14 }}>
                  <div>
                    <label style={s.label}>Manager</label>
                    <select style={{ ...s.mSelect(mobile), width: "100%" }} value={settings.property.manager || ""} onChange={e => {
                      const staff = allStaff.find(st => st.name === e.target.value);
                      if (staff) {
                        setSettings(p => ({ ...p, property: { ...p.property, manager: staff.name, managerPhone: staff.phone || p.property.managerPhone, managerEmail: staff.email || p.property.managerEmail } }));
                      } else {
                        upd("property", "manager", e.target.value);
                      }
                    }}>
                      <option value="">Select staff member...</option>
                      {allStaff.map(st => <option key={st.id} value={st.name}>{st.name} — {st.role === "property_manager" ? "Property Manager" : st.role === "admin" ? "Admin" : "Maintenance"}</option>)}
                    </select>
                  </div>
                  <div><label style={s.label}>Phone</label><input value={settings.property.managerPhone} readOnly style={{ ...s.mInput(mobile), background: T.bg, color: T.muted }} /></div>
                  <div><label style={s.label}>Email</label><input value={settings.property.managerEmail} readOnly style={{ ...s.mInput(mobile), background: T.bg, color: T.muted }} /></div>
                  <div><label style={s.label}>Office Hours</label><input style={s.mInput(mobile)} value={settings.property.officeHours} onChange={e => upd("property", "officeHours", e.target.value)} /></div>
                </div>
              );
            })()}
            <button style={s.btn()} onClick={() => showSuccess("Property settings saved")}>Save Changes</button>
          </div>

          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>RV Unit Fields</div>
            <p style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>Customize the fields that appear when a unit is marked as an RV. These fields are shown in Add/Edit unit forms.</p>
            {(settings.rvFields || []).map((f, idx) => (
              <div key={f.key} style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0", borderBottom: `1px solid ${T.border}` }}>
                <span style={{ fontWeight: 600, fontSize: 13, flex: 1 }}>{f.label}</span>
                <span style={{ fontSize: 13, color: T.muted }}>{f.type === "select" ? `Dropdown (${(f.options || []).length} options)` : "Text"}</span>
                <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "2px 8px", color: T.danger }} onClick={() => {
                  setSettings(prev => ({ ...prev, rvFields: prev.rvFields.filter((_, i) => i !== idx) }));
                  showSuccess(`Removed "${f.label}"`);
                }}>Remove</button>
              </div>
            ))}
            <div style={{ marginTop: 14, padding: 14, background: T.cardBg, border: `1px solid ${T.border}`, borderRadius: T.radiusSm }}>
              <div style={{ fontWeight: 600, marginBottom: 10, fontSize: 13 }}>Add Custom RV Field</div>
              <div style={{ display: "flex", gap: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
                <div>
                  <label style={{ ...s.label, fontSize: 13 }}>Field Label</label>
                  <input id="rv-new-label" style={{ ...s.input, fontSize: 13, padding: "4px 8px", width: 160 }} placeholder="e.g. VIN Number" />
                </div>
                <div>
                  <label style={{ ...s.label, fontSize: 13 }}>Type</label>
                  <select id="rv-new-type" style={{ ...s.select, fontSize: 13, padding: "4px 8px" }}>
                    <option value="text">Text</option>
                    <option value="select">Dropdown</option>
                  </select>
                </div>
                <div>
                  <label style={{ ...s.label, fontSize: 13 }}>Placeholder / Options (comma-separated for dropdown)</label>
                  <input id="rv-new-opts" style={{ ...s.input, fontSize: 13, padding: "4px 8px", width: 220 }} placeholder="e.g. Option A, Option B" />
                </div>
                <button style={{ ...s.btn(), fontSize: 13, padding: "6px 12px" }} onClick={() => {
                  const label = document.getElementById("rv-new-label").value.trim();
                  const type = document.getElementById("rv-new-type").value;
                  const optsRaw = document.getElementById("rv-new-opts").value.trim();
                  if (!label) return;
                  const key = "rv" + label.replace(/[^a-zA-Z0-9]/g, "");
                  const newField = { key, label, type };
                  if (type === "text") newField.placeholder = optsRaw;
                  else newField.options = optsRaw.split(",").map(o => o.trim()).filter(Boolean);
                  setSettings(prev => ({ ...prev, rvFields: [...(prev.rvFields || []), newField] }));
                  document.getElementById("rv-new-label").value = "";
                  document.getElementById("rv-new-opts").value = "";
                  showSuccess(`Added "${label}" field`);
                }}>Add Field</button>
              </div>
            </div>
          </div>

          {/* QR Codes for Units */}
          <div style={s.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 15 }}>Unit QR Codes</div>
                <p style={{ fontSize: 13, color: T.muted, marginTop: 4 }}>Generate QR codes for each unit so residents can access the portal</p>
              </div>
              <button style={s.btn()} onClick={() => {
                const printWindow = window.open("", "_blank");
                const baseUrl = window.location.origin + window.location.pathname;
                let html = `<html><head><title>BCLT HomeBase — Unit QR Codes</title><style>
                  body { font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 20px; }
                  .qr-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 30px; }
                  .qr-card { text-align: center; border: 2px solid #e0e0e0; border-radius: 12px; padding: 20px; page-break-inside: avoid; }
                  .qr-card h3 { margin: 0 0 4px; font-size: 16px; }
                  .qr-card p { margin: 0 0 12px; color: #666; font-size: 12px; }
                  .qr-card .url { font-size: 10px; color: #999; margin-top: 8px; word-break: break-all; }
                  @media print { .no-print { display: none; } .qr-grid { gap: 20px; } }
                </style></head><body>
                <h1>BCLT HomeBase — Unit QR Codes</h1>
                <p class="no-print">Print this page or save as PDF. Each resident can scan their unit's code to access the portal.</p>
                <button class="no-print" onclick="window.print()" style="padding:8px 20px;margin:10px 0 20px;font-size:14px;cursor:pointer;">Print All</button>
                <div class="qr-grid">`;
                const allUnits = (parentAllUnits || []).map(u => ({
                  unit: u.number,
                  property: u.propertyName || "—",
                  slug: u.propertyId || "",
                  id: u._uuid || u.id,
                }));
                allUnits.forEach(u => {
                  const url = maintenanceQrUrl(u.unit, u.slug);
                  const canvas = document.createElement("canvas");
                  const size = 180;
                  // Use a simple inline QR generation via the existing QRCodeCanvas
                  const qrEl = document.getElementById("qr-gen-" + u.id);
                  const dataUrl = qrEl ? qrEl.toDataURL() : "";
                  html += `<div class="qr-card">
                    <h3>${u.property} — Unit ${u.unit}</h3>
                    <img src="${dataUrl}" width="180" height="180" />
                    <div class="url">${url}</div>
                  </div>`;
                });
                html += `</div></body></html>`;
                printWindow.document.write(html);
                printWindow.document.close();
              }}>Print All QR Codes</button>
            </div>
            {(() => {
              const allUnits = (parentAllUnits || []).map(u => ({
                unit: u.number,
                property: u.propertyName || "—",
                slug: u.propertyId || "",
                id: u._uuid || u.id,
              }));
              const baseUrl = window.location.origin + window.location.pathname;
              if (allUnits.length === 0) return <EmptyState icon="📱" text="No units found. Add properties and units first." />;
              return (
                <div style={{ display: "grid", gridTemplateColumns: mobile ? "1fr" : "repeat(3, 1fr)", gap: 16 }}>
                  {allUnits.map(u => {
                    const url = maintenanceQrUrl(u.unit, u.slug);
                    return (
                      <div key={u.id || (u.unit + u.property)} style={{ textAlign: "center", border: `2px solid ${T.border}`, borderRadius: T.radius, padding: 16 }}>
                        <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 2 }}>{u.property} — Unit {u.unit}</div>
                        <QRCodeCanvas
                          id={"qr-gen-" + u.id}
                          value={url}
                          size={160}
                          level="M"
                          includeMargin
                          style={{ borderRadius: 8 }}
                        />
                        <div style={{ fontSize: 13, color: T.dim, marginTop: 8, wordBreak: "break-all" }}>{url}</div>
                        <button style={{ ...s.btn("ghost"), fontSize: 13, marginTop: 8 }} onClick={() => {
                          const canvas = document.getElementById("qr-gen-" + CSS.escape(u.unit));
                          if (canvas) {
                            const link = document.createElement("a");
                            link.download = `QR-${(u.property || "Property").replace(/\s+/g, "_")}-Unit_${u.unit}.png`;
                            link.href = canvas.toDataURL();
                            link.click();
                          }
                        }}>Download PNG</button>
                      </div>
                    );
                  })}
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {tab === "Notifications" && (
        <div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Maintenance Notification Recipients</div>
            <p style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>Choose which staff members get notified when a maintenance request is submitted, and how.</p>
            {(() => {
              const allStaff = (parentStaffMembers || staffList || []).filter(st => st.active);
              if (!allStaff.length) return <p style={{ fontSize: 13, color: T.muted }}>No active staff members. Add staff in the Staff tab first.</p>;
              return (
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead><tr style={{ borderBottom: `2px solid ${T.border}`, textAlign: "left" }}>
                    <th style={s.th}>Name</th>
                    <th style={s.th}>Role</th>
                    <th style={{ ...s.th, textAlign: "center" }}>Email</th>
                    <th style={{ ...s.th, textAlign: "center" }}>SMS</th>
                  </tr></thead>
                  <tbody>
                    {allStaff.map(st => (
                      <tr key={st.id} style={{ borderBottom: `1px solid ${T.borderLight}` }}>
                        <td style={s.td}>
                          <div>{st.name}</div>
                          {st.email && <div style={{ fontSize: 13, color: T.muted }}>{st.email}</div>}
                          {st.phone && <div style={{ fontSize: 13, color: T.muted }}>{st.phone}</div>}
                        </td>
                        <td style={s.td}>
                          <span style={s.badge(
                            st.role === "admin" ? T.infoDim : st.role === "property_manager" ? T.successDim : T.warnDim,
                            st.role === "admin" ? T.info : st.role === "property_manager" ? T.success : T.warn
                          )}>{st.role === "property_manager" ? "Manager" : st.role === "admin" ? "Admin" : "Maintenance"}</span>
                        </td>
                        <td style={{ ...s.td, textAlign: "center" }}>
                          {st.email ? (
                            <input type="checkbox" checked={st.notifyEmail !== false} onChange={async (e) => {
                              const val = e.target.checked;
                              try {
                                await updateStaffMember(st.id, { notifyEmail: val });
                                if (onDataChanged) onDataChanged();
                                showSuccess(val ? `Email notifications ON for ${st.name}` : `Email notifications OFF for ${st.name}`);
                              } catch (err) { showSuccess("Error: " + err.message); }
                            }} style={{ width: 18, height: 18, cursor: "pointer" }} />
                          ) : <span style={{ fontSize: 13, color: T.dim }}>No email</span>}
                        </td>
                        <td style={{ ...s.td, textAlign: "center" }}>
                          {st.phone ? (
                            <input type="checkbox" checked={st.notifySms !== false} onChange={async (e) => {
                              const val = e.target.checked;
                              try {
                                await updateStaffMember(st.id, { notifySms: val });
                                if (onDataChanged) onDataChanged();
                                showSuccess(val ? `SMS notifications ON for ${st.name}` : `SMS notifications OFF for ${st.name}`);
                              } catch (err) { showSuccess("Error: " + err.message); }
                            }} style={{ width: 18, height: 18, cursor: "pointer" }} />
                          ) : <span style={{ fontSize: 13, color: T.dim }}>No phone</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              );
            })()}
          </div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Alert Preferences</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <Toggle label="Maintenance Alerts" description="Get notified when new requests are submitted or updated" checked={settings.notifications.maintenanceAlerts} onChange={v => upd("notifications", "maintenanceAlerts", v)} />
              <Toggle label="Inspection Reminders" description="Alerts for upcoming and overdue inspections" checked={settings.notifications.inspectionReminders} onChange={v => upd("notifications", "inspectionReminders", v)} />
              <Toggle label="Vendor Compliance Alerts" description="Warnings when vendor licenses or insurance expire" checked={settings.notifications.vendorComplianceAlerts} onChange={v => upd("notifications", "vendorComplianceAlerts", v)} />
              <Toggle label="Rent Payment Updates" description="Notifications for payments received and overdue balances" checked={settings.notifications.rentPaymentUpdates} onChange={v => upd("notifications", "rentPaymentUpdates", v)} />
              <Toggle label="Community Announcements" description="Receive copies of broadcast messages sent to residents" checked={settings.notifications.communityAnnouncements} onChange={v => upd("notifications", "communityAnnouncements", v)} />
            </div>
          </div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Quiet Hours</div>
            <p style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>Suppress non-critical notifications during these hours</p>
            <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 14 }}>
              <div><label style={s.label}>Start Time</label><input type="time" style={s.mInput(mobile)} value={settings.notifications.quietHoursStart} onChange={e => upd("notifications", "quietHoursStart", e.target.value)} /></div>
              <div><label style={s.label}>End Time</label><input type="time" style={s.mInput(mobile)} value={settings.notifications.quietHoursEnd} onChange={e => upd("notifications", "quietHoursEnd", e.target.value)} /></div>
            </div>
            <button style={s.btn()} onClick={() => showSuccess("Notification preferences saved")}>Save Changes</button>
          </div>
        </div>
      )}

      {tab === "Payments" && (
        <div>
          <div style={{ ...s.card }}>
            <div style={{ fontWeight: 700, marginBottom: 6, fontSize: 15 }}>Stripe Connect — Per-Property Payments</div>
            <div style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>Each property needs its own Stripe connected account so payments route to the correct bank. ACH transfers are free; debit and credit cards carry a 2.9% fee.</div>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginBottom: 14 }}>
              <thead><tr style={{ borderBottom: `2px solid ${T.border}`, textAlign: "left" }}>
                <th style={s.th}>Property</th><th style={s.th}>Stripe Status</th><th style={s.th}>Actions</th>
              </tr></thead>
              <tbody>
                {LIVE_PROPERTIES.map(p => {
                  const connected = !!p.stripeAccountId;
                  const onboarded = p.stripeOnboarded;
                  return (
                    <tr key={p.id} style={{ borderBottom: `1px solid ${T.borderLight}` }}>
                      <td style={s.td}>{p.name}</td>
                      <td style={s.td}>
                        {onboarded ? <span style={s.badge(T.successDim, T.success)}>Active</span>
                          : connected ? <span style={s.badge(T.warnDim, T.warn)}>Onboarding Incomplete</span>
                          : <span style={s.badge(T.bg, T.dim)}>Not Connected</span>}
                      </td>
                      <td style={s.td}>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {!connected && (
                            <button style={{ ...s.btn(), fontSize: 13, padding: "4px 12px" }} onClick={async () => {
                              try {
                                showSuccess("Creating Stripe account...");
                                const resp = await fetch("/api/stripe-connect", {
                                  method: "POST",
                                  headers: await getAuthHeaders(),
                                  body: JSON.stringify({ action: "create", propertyId: p.id, propertyName: p.name }),
                                });
                                const data = await resp.json();
                                if (!resp.ok) throw new Error(data.error);
                                p.stripeAccountId = data.accountId;
                                window.open(data.url, "_blank");
                                showSuccess("Stripe onboarding opened in new tab");
                              } catch (err) { showSuccess("Error: " + err.message); }
                            }}>Connect Stripe</button>
                          )}
                          {connected && !onboarded && (
                            <button style={{ ...s.btn(), fontSize: 13, padding: "4px 12px" }} onClick={async () => {
                              try {
                                const resp = await fetch("/api/stripe-connect", {
                                  method: "POST",
                                  headers: await getAuthHeaders(),
                                  body: JSON.stringify({ action: "onboarding-link", accountId: p.stripeAccountId, propertyId: p.id }),
                                });
                                const data = await resp.json();
                                if (!resp.ok) throw new Error(data.error);
                                window.open(data.url, "_blank");
                              } catch (err) { showSuccess("Error: " + err.message); }
                            }}>Resume Onboarding</button>
                          )}
                          {connected && (
                            <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 12px" }} onClick={async () => {
                              try {
                                const resp = await fetch("/api/stripe-connect", {
                                  method: "POST",
                                  headers: await getAuthHeaders(),
                                  body: JSON.stringify({ action: "status", accountId: p.stripeAccountId, propertyId: p.id }),
                                });
                                const data = await resp.json();
                                if (!resp.ok) throw new Error(data.error);
                                p.stripeOnboarded = data.chargesEnabled && data.payoutsEnabled;
                                showSuccess(data.chargesEnabled ? "Stripe is active — payments enabled" : "Onboarding not complete — check Stripe for required steps");
                              } catch (err) { showSuccess("Error: " + err.message); }
                            }}>Check Status</button>
                          )}
                          {onboarded && (
                            <button style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 12px" }} onClick={async () => {
                              try {
                                const resp = await fetch("/api/stripe-connect", {
                                  method: "POST",
                                  headers: await getAuthHeaders(),
                                  body: JSON.stringify({ action: "dashboard-link", propertyId: p.id }),
                                });
                                const data = await resp.json();
                                if (!resp.ok) throw new Error(data.error);
                                window.open(data.url, "_blank");
                              } catch (err) { showSuccess("Error: " + err.message); }
                            }}>Stripe Dashboard</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div style={{ fontSize: 13, color: T.dim }}>Platform Stripe keys are configured in Vercel environment variables (STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET).</div>
          </div>
        </div>
      )}

      {tab === "Maintenance" && (
        <div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Work Order Categories</div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
              {settings.maint.categories.map(cat => (
                <span key={cat} style={{ ...s.badge(T.accentDim, T.accent), display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 10px" }}>
                  {cat}
                  <button onClick={() => upd("maint", "categories", settings.maint.categories.filter(c => c !== cat))} style={{ background: "none", border: "none", color: T.danger, cursor: "pointer", padding: 0, fontSize: 14, lineHeight: 1 }}>✕</button>
                </span>
              ))}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input style={{ ...s.mInput(mobile), flex: 1 }} placeholder="New category..." value={newCat} onChange={e => setNewCat(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && newCat.trim() && !settings.maint.categories.includes(newCat.trim())) { upd("maint", "categories", [...settings.maint.categories, newCat.trim()]); setNewCat(""); } }} />
              <button style={s.btn()} onClick={() => { if (newCat.trim() && !settings.maint.categories.includes(newCat.trim())) { upd("maint", "categories", [...settings.maint.categories, newCat.trim()]); setNewCat(""); } }}>Add</button>
            </div>
          </div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Defaults & Emergency</div>
            <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 14 }}>
              <div><label style={s.label}>Default Priority</label><select style={s.mSelect(mobile)} value={settings.maint.defaultPriority} onChange={e => upd("maint", "defaultPriority", e.target.value)}>{["routine", "urgent", "critical"].map(p => <option key={p} value={p}>{p.charAt(0).toUpperCase() + p.slice(1)}</option>)}</select></div>
              <div><label style={s.label}>Emergency Phone</label><input style={s.mInput(mobile)} value={settings.maint.emergencyPhone} onChange={e => upd("maint", "emergencyPhone", e.target.value)} /></div>
            </div>
            <div style={{ marginBottom: 16 }}>
              <Toggle label="Auto-Assign Work Orders" description="Automatically assign new requests to available staff based on trade" checked={settings.maint.autoAssign} onChange={v => upd("maint", "autoAssign", v)} />
            </div>
            <button style={s.btn()} onClick={() => showSuccess("Maintenance settings saved")}>Save Changes</button>
          </div>

          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 6, fontSize: 15 }}>New-Request SMS Notifications</div>
            <div style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>Each phone number here gets a text whenever a resident submits a maintenance request. US numbers; +1 is added automatically if missing.</div>
            {(settings.maint.notifyPhones || []).length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
                {(settings.maint.notifyPhones || []).map((phone, i) => (
                  <span key={i} style={{ ...s.badge(T.accentDim, T.accent), display: "inline-flex", alignItems: "center", gap: 6, padding: "5px 10px" }}>
                    {phone}
                    <button onClick={() => upd("maint", "notifyPhones", settings.maint.notifyPhones.filter((_, idx) => idx !== i))} style={{ background: "none", border: "none", color: T.danger, cursor: "pointer", padding: 0, fontSize: 14, lineHeight: 1 }}>✕</button>
                  </span>
                ))}
              </div>
            )}
            <div style={{ display: "flex", gap: 8 }}>
              <input style={{ ...s.mInput(mobile), flex: 1 }} placeholder="(415) 555-0123" id="new-notify-phone" onKeyDown={e => {
                if (e.key === "Enter" && e.target.value.trim()) {
                  const list = settings.maint.notifyPhones || [];
                  if (!list.includes(e.target.value.trim())) upd("maint", "notifyPhones", [...list, e.target.value.trim()]);
                  e.target.value = "";
                }
              }} />
              <button style={s.btn()} onClick={() => {
                const input = document.getElementById("new-notify-phone");
                const val = input?.value?.trim();
                if (val) {
                  const list = settings.maint.notifyPhones || [];
                  if (!list.includes(val)) upd("maint", "notifyPhones", [...list, val]);
                  if (input) input.value = "";
                }
              }}>Add Phone</button>
            </div>
            {(settings.maint.notifyPhones || []).length === 0 && (
              <div style={{ fontSize: 13, color: T.dim, marginTop: 10, fontStyle: "italic" }}>No numbers yet — new requests won't trigger SMS until you add one.</div>
            )}
          </div>
        </div>
      )}

      {tab === "Audit Log" && (
        <div style={s.card}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Recent Activity ({auditEntries.length})</div>
          {loadingAudit ? (
            <div style={{ color: T.muted, padding: 20, textAlign: "center" }}>Loading...</div>
          ) : auditEntries.length === 0 ? (
            <EmptyState icon="📋" text="No audit entries yet. Changes will appear here automatically." />
          ) : (
            <div style={{ maxHeight: 500, overflowY: "auto" }}>
              {auditEntries.map(a => (
                <div key={a.id} style={{ display: "flex", gap: 12, padding: "10px 0", borderBottom: `1px solid ${T.borderLight}`, fontSize: 13 }}>
                  <span title={a.action} style={{ width: 8, height: 8, borderRadius: 4, marginTop: 6, marginLeft: 8, marginRight: 8, flexShrink: 0, background: a.action === "INSERT" ? T.success : a.action === "UPDATE" ? T.info : T.danger }} />
                  <div style={{ flex: 1 }}>
                    <div>
                      <span style={{ fontWeight: 600 }}>{a.changedBy}</span>
                      <span style={{ color: T.muted }}> {a.action.toLowerCase()}d </span>
                      <span style={s.badge(T.accentDim, T.accent)}>{a.table}</span>
                      {a.recordId && <span style={{ color: T.muted }}> · {a.recordId}</span>}
                    </div>
                    <div style={{ fontSize: 13, color: T.dim, marginTop: 2 }}>{new Date(a.createdAt).toLocaleString()}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "System" && (
        <div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Appearance</div>
            <Toggle label="Dark Mode" description="Use dark color scheme across the portal" checked={darkMode} onChange={setDarkMode} />
          </div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Bulk Data Export</div>
            <p style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>Download complete datasets as CSV files</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <ExportButton label="All Residents" mobile={mobile} onClick={() => generateCSV([{ label: "Name", key: "name" }, { label: "Unit", key: "unit" }, { label: "Phone", key: "phone" }, { label: "Email", key: "email" }, { label: "Channel", key: "preferredChannel" }], LIVE_RESIDENTS, "residents")} />
              <ExportButton label="All Vendors" mobile={mobile} onClick={() => generateCSV([{ label: "Company", key: "company" }, { label: "Contact", key: "contact" }, { label: "Trade", key: "trade" }, { label: "Phone", key: "phone" }, { label: "Active", key: "active", exportValue: r => r.active ? "Yes" : "No" }], vendors, "vendors")} />
              <ExportButton label="All Maintenance" mobile={mobile} onClick={() => generateCSV([{ label: "ID", key: "id" }, { label: "Unit", key: "unit" }, { label: "Category", key: "category" }, { label: "Priority", key: "priority" }, { label: "Status", key: "status" }, { label: "Submitted", key: "submitted" }], maintenance, "maintenance")} />
              <ExportButton label="All Inspections" mobile={mobile} onClick={() => generateCSV([{ label: "Date", key: "date" }, { label: "Unit", key: "unit" }, { label: "Category", key: "category" }, { label: "Result", key: "result" }, { label: "Inspector", key: "inspector" }], unitInspections, "inspections")} />
            </div>
          </div>
          <div style={s.card}>
            <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>About</div>
            <DetailRow label="App Version" value="1.0.0-beta" />
            <DetailRow label="Support" value="support@bclt.org" accent={T.accent} />
          </div>
          <div style={{ ...s.card, borderLeft: `3px solid ${T.danger}` }}>
            <div style={{ fontWeight: 700, marginBottom: 8, fontSize: 15, color: T.danger }}>Danger Zone</div>
            <p style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>Reset all data back to demo defaults. This cannot be undone.</p>
            {!confirmReset ? (
              <button style={{ ...s.btn("ghost"), color: T.danger, borderColor: T.danger }} onClick={() => setConfirmReset(true)}>Reset Demo Data</button>
            ) : (
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <span style={{ fontSize: 13, color: T.danger, fontWeight: 600 }}>Are you sure?</span>
                <button style={{ ...s.btn(), background: T.danger, borderColor: T.danger }} onClick={() => { onReset(); setConfirmReset(false); showSuccess("All data reset to defaults"); }}>Yes, Reset Everything</button>
                <button style={s.btn("ghost")} onClick={() => setConfirmReset(false)}>Cancel</button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// --- CALENDAR EVENTS BUILDER ---
const buildCalendarEvents = (maintenance, vendors, unitInspections, threads = [], certs = []) => {
  const events = [];
  const add = (date, type, icon, color, label, description, sourcePage) => {
    if (date) events.push({ date: date.slice(0, 10), type, icon, color, label, description, sourcePage });
  };
  // Regulatory inspections — show BOTH the scheduled date and the next-due date
  LIVE_REG_INSPECTIONS.forEach(i => {
    const propName = (LIVE_PROPERTIES.find(p => p.id === i.propertyId)?.name) || i.propertyId || "";
    const detail = `${i.authority || i.type}${propName ? ` · ${propName}` : ""}${i.timeWindow ? ` · ${i.timeWindow}` : ""}`;
    if (i.date && i.result === "Scheduled") add(i.date, "inspection", "📋", T.info, `${i.type} Inspection`, detail, "inspections");
    if (i.nextDue) add(i.nextDue, "inspection", "🔍", T.info, `${i.type} Next Due`, detail, "inspections");
  });
  // Unit inspections
  unitInspections.filter(i => !isSkipped(i)).forEach(i => {
    const desc = `${resultLabel(i.result || "Scheduled")}${i.inspector ? ` — ${i.inspector}` : ""}${i.timeWindow ? ` · ${i.timeWindow}` : ""}`;
    add(i.date, "inspection", "🔍", T.accent, `${typeLabel(i)} — ${i.unit}`, desc, "inspections");
  });
  // Maintenance
  maintenance.forEach(m => {
    add(m.submitted, "maintenance", "🔧", T.warn, `Submitted: ${m.description?.slice(0, 60) || m.category}`, `${m.category}${m.unit ? ` — Unit ${m.unit}` : ""}`, "maintenance");
    if (m.projectedComplete) add(m.projectedComplete, "maintenance", "🔧", T.warn, `Target Complete: ${m.description?.slice(0, 60) || m.category}`, `${m.category}${m.unit ? ` — Unit ${m.unit}` : ""}`, "maintenance");
  });
  // Income certification deadlines + effective dates
  (certs || []).forEach(c => {
    const who = c.residentName ? `${c.residentName}${c.unit ? ` (Unit ${c.unit})` : ""}` : "Resident";
    if (c.deadline && c.status !== "approved" && c.status !== "rejected") {
      add(c.deadline, "recert", "📋", T.danger, `Cert deadline: ${who}`, `${(c.status || "draft").replace("_", " ")}`, "recert");
    }
    if (c.status === "approved" && c.effectiveDate) {
      add(c.effectiveDate, "recert", "📋", T.success, `Cert effective: ${who}`, `Approved`, "recert");
    }
  });
  // Lease expiries (from residents extended)
  Object.entries(LIVE_RESIDENTS_EXTENDED || {}).forEach(([id, r]) => {
    const res = LIVE_RESIDENTS.find(rr => rr.id === id);
    add(r.leaseEnd, "recert", "📋", T.danger, `Lease Expiry — ${r.unit}`, res ? res.name : id, "recert");
  });
  // Vendor compliance
  vendors.forEach(v => {
    add(v.licenseExp, "vendor", "📇", T.accent, `License Expiry: ${v.company}`, `${v.trade} — ${v.license}`, "vendors");
    add(v.coiExp, "vendor", "📇", T.accent, `COI Expiry: ${v.company}`, `Certificate of Insurance`, "vendors");
  });
  // Community events from broadcasts
  (threads || []).filter(t => t.type === "broadcast").forEach(t => {
    const match = t.subject?.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2})/i);
    let d = (t.lastDate || "").slice(0, 10);
    if (match) {
      const mi = ["january","february","march","april","may","june","july","august","september","october","november","december"].indexOf(match[1].toLowerCase());
      const yr = new Date().getFullYear();
      d = `${yr}-${String(mi + 1).padStart(2, "0")}-${String(parseInt(match[2])).padStart(2, "0")}`;
    }
    if (d) add(d, "community", "💬", T.success, t.subject, (t.lastMessage || "").slice(0, 60), "communications");
  });
  return events;
};

// --- CALENDAR VIEW ---
const CalendarView = ({ mobile, maintenance, vendors, unitInspections, onNavigate, threads = [], certs: certsProp }) => {
  const tabs = ["Calendar", "Upcoming"];
  const [tab, setTab] = useState(tabs[0]);
  const today = new Date();
  const [viewMonth, setViewMonth] = useState(today.getMonth());
  const [viewYear, setViewYear] = useState(today.getFullYear());
  const [selectedDay, setSelectedDay] = useState(null);
  // Income certs aren't held at App-level state, so fetch them here if not provided
  const [localCerts, setLocalCerts] = useState([]);
  useEffect(() => {
    if (certsProp) { setLocalCerts(certsProp); return; }
    fetchIncomeCertifications().then(c => setLocalCerts(c || [])).catch(() => {});
  }, [certsProp]);
  const certs = certsProp || localCerts;

  const allEvents = buildCalendarEvents(maintenance, vendors, unitInspections, threads, certs);
  const monthStr = `${viewYear}-${String(viewMonth + 1).padStart(2, "0")}`;
  const eventsThisMonth = allEvents.filter(e => e.date.startsWith(monthStr));
  const eventsByDay = {};
  eventsThisMonth.forEach(e => { const d = parseInt(e.date.slice(8, 10)); (eventsByDay[d] = eventsByDay[d] || []).push(e); });

  const prevMonth = () => { setSelectedDay(null); setViewMonth(m => m === 0 ? (setViewYear(y => y - 1), 11) : m - 1); };
  const nextMonth = () => { setSelectedDay(null); setViewMonth(m => m === 11 ? (setViewYear(y => y + 1), 0) : m + 1); };

  const firstDow = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const totalCells = Math.ceil((firstDow + daysInMonth) / 7) * 7;
  const cells = Array.from({ length: totalCells }, (_, i) => { const d = i - firstDow + 1; return d >= 1 && d <= daysInMonth ? d : null; });
  const isToday = (d) => d && viewYear === today.getFullYear() && viewMonth === today.getMonth() && d === today.getDate();
  const monthLabel = new Date(viewYear, viewMonth).toLocaleDateString("en-US", { month: "long", year: "numeric" });

  const inspDue = eventsThisMonth.filter(e => e.type === "inspection").length;
  const vendorAlerts = vendors.filter(v => { const now = Date.now(); return [v.licenseExp, v.coiExp].some(d => d && new Date(d) > new Date() && (new Date(d) - now) < 90 * 86400000); }).length;
  const maintSched = eventsThisMonth.filter(e => e.type === "maintenance").length;

  const todayStr = todayPT();
  const futureStr = addDays(todayStr, 30);
  const upcoming = allEvents.filter(e => e.date >= todayStr && e.date <= futureStr).sort((a, b) => a.date.localeCompare(b.date));
  const upcomingGrouped = upcoming.reduce((acc, e) => { (acc[e.date] = acc[e.date] || []).push(e); return acc; }, {});

  const dayEvents = selectedDay ? (eventsByDay[selectedDay] || []) : [];

  const EventRow = ({ ev }) => (
    <div onClick={() => onNavigate(ev.sourcePage)} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0", borderBottom: `1px solid ${T.borderLight}`, cursor: "pointer" }}>
      <span style={{ fontSize: 18, width: 28, textAlign: "center", flexShrink: 0 }}>{ev.icon}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontWeight: 600, fontSize: 13, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{ev.label}</div>
        <div style={{ fontSize: 13, color: T.muted, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{ev.description}</div>
      </div>
      <span style={s.badge(ev.type === "inspection" ? T.infoDim : ev.type === "maintenance" ? T.warnDim : ev.type === "recert" ? T.dangerDim : ev.type === "vendor" ? T.accentDim : T.successDim, ev.color)}>{ev.type}</span>
    </div>
  );

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
        <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26, marginBottom: 0 }}>Calendar</h1>
        <ExportButton onClick={() => generateCSV([{ label: "Date", key: "date" }, { label: "Type", key: "type" }, { label: "Event", key: "label" }, { label: "Details", key: "description" }], eventsThisMonth, "calendar_events")} label="Export Events" mobile={mobile} />
      </div>
      <p style={s.sectionSub}>All scheduled events across the property</p>

      <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: 20 }}>
        <StatCard label="Events This Month" value={eventsThisMonth.length} mobile={mobile} />
        <StatCard label="Inspections Due" value={inspDue} accent={T.info} mobile={mobile} />
        <StatCard label="Vendor Alerts" value={vendorAlerts} accent={vendorAlerts > 0 ? T.danger : T.success} mobile={mobile} />
        <StatCard label="Maintenance" value={maintSched} accent={T.warn} mobile={mobile} />
      </div>

      <TabBar tabs={tabs} active={tab} onChange={setTab} mobile={mobile} />

      {tab === "Calendar" && (
        <div>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
            <button onClick={prevMonth} style={{ ...s.btn("ghost"), fontSize: 18, padding: "4px 12px" }}>‹</button>
            <div style={{ fontWeight: 700, fontSize: mobile ? 16 : 18 }}>{monthLabel}</div>
            <button onClick={nextMonth} style={{ ...s.btn("ghost"), fontSize: 18, padding: "4px 12px" }}>›</button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 1, background: T.border, borderRadius: T.radius, overflow: "hidden", marginBottom: 16 }}>
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(d => (
              <div key={d} style={{ background: T.surface, padding: mobile ? "6px 2px" : "8px", textAlign: "center", fontSize: 13, fontWeight: 600, color: T.muted }}>{mobile ? d[0] : d}</div>
            ))}
            {cells.map((dayNum, i) => {
              const dayEvts = dayNum ? (eventsByDay[dayNum] || []) : [];
              return (
                <div key={i} onClick={() => dayNum && dayEvts.length > 0 && setSelectedDay(selectedDay === dayNum ? null : dayNum)} style={{
                  background: !dayNum ? T.bg : isToday(dayNum) ? T.accentDim : T.card, padding: mobile ? "4px 3px" : "6px 8px",
                  minHeight: mobile ? 44 : 68, cursor: dayNum && dayEvts.length > 0 ? "pointer" : "default",
                  outline: dayNum && selectedDay === dayNum ? `2px solid ${T.accent}` : "none", outlineOffset: -2,
                }}>
                  {dayNum && (<>
                    <div style={{ fontSize: mobile ? 11 : 13, fontWeight: isToday(dayNum) ? 700 : 400, color: isToday(dayNum) ? T.accent : T.text, marginBottom: 3 }}>
                      {isToday(dayNum) ? <span style={{ background: T.accent, color: T.white, borderRadius: "50%", width: 22, height: 22, display: "inline-flex", alignItems: "center", justifyContent: "center", fontSize: 13 }}>{dayNum}</span> : dayNum}
                    </div>
                    {dayEvts.length > 0 && (
                      <div style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
                        {dayEvts.slice(0, mobile ? 2 : 4).map((ev, j) => <span key={j} style={{ width: 7, height: 7, borderRadius: "50%", background: ev.color, flexShrink: 0 }} />)}
                        {dayEvts.length > (mobile ? 2 : 4) && <span style={{ fontSize: 13, color: T.muted, lineHeight: "7px" }}>+{dayEvts.length - (mobile ? 2 : 4)}</span>}
                      </div>
                    )}
                  </>)}
                </div>
              );
            })}
          </div>

          {selectedDay && dayEvents.length > 0 && (
            <div style={s.card}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{new Date(viewYear, viewMonth, selectedDay).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</div>
                <button onClick={() => setSelectedDay(null)} style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }}>Close</button>
              </div>
              {dayEvents.map((ev, i) => <EventRow key={i} ev={ev} />)}
            </div>
          )}
        </div>
      )}

      {tab === "Upcoming" && (
        <div>
          {Object.keys(upcomingGrouped).length === 0 && <div style={{ ...s.card, textAlign: "center", color: T.muted }}>No events in the next 30 days</div>}
          {Object.entries(upcomingGrouped).map(([date, evts]) => (
            <div key={date} style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: T.muted, marginBottom: 8 }}>
                {new Date(date + "T00:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
              </div>
              <div style={s.card}>{evts.map((ev, i) => <EventRow key={i} ev={ev} />)}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// --- COMPLIANCE & AUDIT DASHBOARD (Admin) ---

// --- FINANCIAL OVERVIEW (Admin) ---
const FinancialOverview = ({ mobile, selectedProperty, onSelectProperty, onNavigateTo }) => {
  const tabs = ["Overview", "Rent Roll", "Payments"];
  const [tab, setTab] = useState(tabs[0]);
  const [dateRange, setDateRange] = useState({ preset: "all", from: null, to: null });
  const [showRecordPayment, setShowRecordPayment] = useState(false);
  const curMonth = monthPT();
  const [selectedMonth, setSelectedMonth] = useState(curMonth);
  const [payForm, setPayForm] = useState({ residentId: "", amount: "", method: "cash", payType: "rent", date: todayPT(), month: monthPT(), note: "" });
  const [paySuccess, showPaySuccess] = useSuccess();

  const residents = filterByProperty(LIVE_RESIDENTS, selectedProperty).map(r => ({ ...r, ...(LIVE_RESIDENTS_EXTENDED[r.id] || {}) }));
  const allLedger = filterByProperty(getAdjustedLedger(), selectedProperty);
  const availableMonths = [...new Set(allLedger.map(l => l.month))].sort().reverse();
  // selectedMonth defaults to the current month, but the visible ledger may not
  // contain it — a future-dated lease has rows only from its start month on.
  // Fall back to the newest month that actually exists so the table is never
  // silently empty against a dropdown showing a different month.
  const effectiveMonth = availableMonths.includes(selectedMonth) ? selectedMonth : (availableMonths[0] || selectedMonth);
  const ledger = allLedger.filter(l => l.month === effectiveMonth);
  // "Payments" should show money received, not just rent status. Rent lives in
  // rent_payments keyed by billing month; deposits live in tenant_deposits and
  // cover no month at all. Normalise both into one transaction shape.
  const DEPOSIT_LABELS = { security: "Security Deposit", pet: "Pet Deposit", key: "Key Deposit", other: "Deposit" };
  const PAY_TYPE_LABELS = { rent: "Rent", late_fee: "Late Fee", utility: "Utility", hap: "HAP", other: "Other" };
  const transactions = filterByProperty([
    ...LIVE_RENT_PAYMENTS.map(p => ({
      _key: `pay-${p.id}`, date: p.paymentDate, name: p.residentName || "—", unit: p.unit || "—",
      propertyId: p.propertyId, type: PAY_TYPE_LABELS[p.payType] || (p.method === "hap" ? "HAP" : "Rent"), appliesTo: p.month || "",
      amount: p.amount, method: p.method || "", note: p.note || "",
    })),
    ...LIVE_DEPOSITS.map(d => {
      const dr = LIVE_RESIDENTS.find(x => x._uuid === d.resident_id) || {};
      return {
        _key: `dep-${d.id}`, date: d.date_collected, name: dr.name || "—", unit: dr.unit || "—",
        propertyId: dr.propertyId || "", type: DEPOSIT_LABELS[d.deposit_type] || "Deposit",
        appliesTo: "", amount: Number(d.amount) || 0, method: d.method || "", note: d.note || "",
      };
    }),
  ], selectedProperty).sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  // The date-range control was rendered but never applied, so every preset
  // showed the same rows. It governs this list, which is keyed by the date
  // money arrived; the month dropdown above governs rent status by billing month.
  const transactionsInRange = filterByDateRange(transactions, "date", dateRange);
  const monthlyRentRoll = residents.reduce((sum, r) => sum + (r.rentAmount || 0), 0);
  const totalHAP = residents.reduce((sum, r) => sum + (r.hapPayment || 0), 0);
  const totalTenant = residents.reduce((sum, r) => sum + (r.tenantPortion || 0), 0);
  const totalCollected = ledger.reduce((sum, r) => sum + r.tenantPaid + r.hapReceived, 0);
  const collectionRate = monthlyRentRoll ? Math.round((totalCollected / monthlyRentRoll) * 100) : 0;
  const arrearsStart = getArrearsStart();
  const delinquent = arrearsByResident(allLedger, residents).filter(r => r.balance > 0);
  const totalOutstanding = delinquent.reduce((sum, r) => sum + r.balance, 0);
  const revenueData = allLedger.filter(l => (l.month || "") >= trendStart()).map(l => ({ ...l, collected: l.tenantPaid + l.hapReceived }));
  const monthLabels = [...new Set(revenueData.map(r => r.month))].sort();
  const trendPoints = monthLabels.map(m => revenueData.filter(r => r.month === m).reduce((s, r) => s + r.collected, 0));
  const propLabel = selectedProperty === "all" ? "All Properties" : getProperty(selectedProperty).name;

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
        <div><h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>Financial Overview</h1><p style={s.sectionSub}>{propLabel} — Rent roll, revenue, and payment tracking</p></div>
        <div style={{ display: "flex", gap: 8 }}>
          {onNavigateTo && <button style={{ ...s.btn("ghost"), fontSize: 13 }} onClick={() => onNavigateTo("rent-increase")}>Rent Increase</button>}
          <PrintButton mobile={mobile} />
        </div>
      </div>
      <div style={{ marginBottom: 14 }}><DateRangeFilter value={dateRange} onChange={setDateRange} mobile={mobile} /></div>
      <TabBar tabs={tabs} active={tab} onChange={setTab} mobile={mobile} />

      {tab === "Overview" && (
        <div>
          <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: 20 }}>
            <StatCard label="Monthly Rent Roll" value={`$${monthlyRentRoll.toLocaleString()}`} mobile={mobile} />
            <StatCard label="HAP Income" value={`$${totalHAP.toLocaleString()}`} accent={T.info} mobile={mobile} />
            <StatCard label="Tenant Portions" value={`$${totalTenant.toLocaleString()}`} accent={T.success} mobile={mobile} />
            <StatCard label="Collection Rate" value={`${collectionRate}%`} accent={collectionRate >= 95 ? T.success : collectionRate >= 80 ? T.warn : T.danger} mobile={mobile} />
            {totalOutstanding > 0 && <StatCard label="Total Outstanding" value={`$${totalOutstanding.toLocaleString()}`} accent={T.danger} mobile={mobile} />}
          </div>

          {/* Per-property revenue breakdown — only when viewing all properties */}
          {selectedProperty === "all" && (
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Revenue by Property</div>
              <table style={s.table}>
                <thead><tr>{["Property", "Rent Roll", "HAP", "Tenant", "Collected", "Collection", "Delinquent"].map(h => <th key={h} style={s.th}>{h}</th>)}</tr></thead>
                <tbody>
                  {LIVE_PROPERTIES.map(p => {
                    const pRes = LIVE_RESIDENTS.filter(r => r.propertyId === p.id).map(r => ({ ...r, ...(LIVE_RESIDENTS_EXTENDED[r.id] || {}) }));
                    const pLedger = getAdjustedLedger().filter(r => r.propertyId === p.id);
                    const pRent = pRes.reduce((s, r) => s + (r.rentAmount || 0), 0);
                    const pHap = pRes.reduce((s, r) => s + (r.hapPayment || 0), 0);
                    const pTen = pRes.reduce((s, r) => s + (r.tenantPortion || 0), 0);
                    const pColl = pLedger.reduce((s, r) => s + r.tenantPaid + r.hapReceived, 0);
                    const pRate = pRent ? Math.round((pColl / pRent) * 100) : 0;
                    const pDel = totalArrears(pLedger, pRes);
                    return (
                      <tr key={p.id} onClick={() => onSelectProperty?.(p.id, "financial")} style={{ cursor: "pointer" }}>
                        <td style={s.td}><span style={{ fontWeight: 600, color: T.accent }}>{p.name.split(" ")[0]} {p.name.split(" ")[1]} →</span><br /><span style={{ fontSize: 13, color: T.muted }}>{p.totalUnits} units</span></td>
                        <td style={s.td}>${pRent.toLocaleString()}</td>
                        <td style={s.td}>${pHap.toLocaleString()}</td>
                        <td style={s.td}>${pTen.toLocaleString()}</td>
                        <td style={s.td}>${pColl.toLocaleString()}</td>
                        <td style={s.td}><span style={{ fontWeight: 600, color: pRate >= 95 ? T.success : pRate >= 80 ? T.warn : T.danger }}>{pRate}%</span></td>
                        <td style={s.td}>{pDel > 0 ? <span style={{ color: T.danger, fontWeight: 600 }}>${pDel}</span> : <span style={{ color: T.success }}>$0</span>}</td>
                      </tr>
                    );
                  })}
                  <tr style={{ background: T.accentDim }}>
                    <td style={{ ...s.td, fontWeight: 700 }}>Portfolio Total</td>
                    <td style={{ ...s.td, fontWeight: 700 }}>${monthlyRentRoll.toLocaleString()}</td>
                    <td style={{ ...s.td, fontWeight: 700 }}>${totalHAP.toLocaleString()}</td>
                    <td style={{ ...s.td, fontWeight: 700 }}>${totalTenant.toLocaleString()}</td>
                    <td style={{ ...s.td, fontWeight: 700 }}>${totalCollected.toLocaleString()}</td>
                    <td style={{ ...s.td, fontWeight: 700 }}>{collectionRate}%</td>
                    <td style={{ ...s.td, fontWeight: 700, color: T.danger }}>${delinquent.reduce((s, d) => s + d.balance, 0)}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}

          <div style={{ ...s.grid("1fr 1fr", mobile), marginBottom: 20 }}>
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14 }}>Revenue Sources</div>
              <DonutChart segments={selectedProperty === "all"
                ? LIVE_PROPERTIES.map((p, i) => {
                    const pRent = LIVE_RESIDENTS.filter(r => r.propertyId === p.id).map(r => ({ ...r, ...(LIVE_RESIDENTS_EXTENDED[r.id] || {}) })).reduce((s, r) => s + (r.rentAmount || 0), 0);
                    return { label: `${p.name.split(" ")[0]} ($${pRent.toLocaleString()})`, value: pRent, color: [THEMES.light.info, THEMES.light.success, THEMES.light.warn][i] };
                  })
                : [
                  { label: `HAP ($${totalHAP.toLocaleString()})`, value: totalHAP, color: THEMES.light.info },
                  { label: `Tenant ($${totalTenant.toLocaleString()})`, value: totalTenant, color: THEMES.light.success },
                ]
              } centerValue={`$${monthlyRentRoll.toLocaleString()}`} centerLabel={selectedProperty === "all" ? "Portfolio" : "Total"} size={mobile ? 100 : 120} mobile={mobile} />
            </div>
            <div style={s.card}>
              <div style={{ fontWeight: 700, marginBottom: 14 }}>Monthly Trend</div>
              <SparkLine points={trendPoints.length ? trendPoints : [0]} color={T.success} width={mobile ? 280 : 500} height={48} mobile={mobile} />
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, color: T.muted, marginTop: 6, maxWidth: mobile ? 280 : 500 }}>
                {monthLabels.map(m => <span key={m} style={{ whiteSpace: "nowrap" }}>{new Date(m + "-15").toLocaleDateString("en", { month: "short" })}{m.slice(5) === "01" ? ` '${m.slice(2, 4)}` : ""}</span>)}
              </div>
            </div>
          </div>
          {delinquent.length > 0 && (
            <div style={{ ...s.card, borderLeft: `3px solid ${T.danger}` }}>
              <div style={{ fontWeight: 700, marginBottom: 4, fontSize: 15, color: T.danger }}>Outstanding Balances ({delinquent.length})</div>
              <div style={{ fontSize: 13, color: T.muted, marginBottom: 14 }}>Since {arrearsStart} — the first month with recorded payments. Earlier months have no payment history.</div>
              {delinquent.map(d => (
                <div key={d.residentId || d.unit} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: `1px solid ${T.borderLight}` }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{d.name}</div>
                    <div style={{ fontSize: 13, color: T.muted }}>Unit {d.unit}{selectedProperty === "all" ? ` · ${getProperty(d.propertyId)?.name?.split(" ")[0] || ""}` : ""}</div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontWeight: 700, color: T.danger }}>${d.balance.toLocaleString()}</div>
                    <span style={s.badge(T.dangerDim, T.danger)}>{d.monthsBehind} month{d.monthsBehind === 1 ? "" : "s"} behind</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "Rent Roll" && (
        <div>
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}>
            <ExportButton mobile={mobile} onClick={() => generateCSV([{ label: "Resident", key: "name" }, { label: "Unit", key: "unit" }, { label: "Rent", key: "rentAmount", exportValue: r => r.rentAmount || 0 }, { label: "Tenant Portion", key: "tenantPortion", exportValue: r => r.tenantPortion || 0 }, { label: "HAP", key: "hapPayment", exportValue: r => r.hapPayment || 0 }, { label: "Lease End", key: "leaseEnd", exportValue: r => r.leaseEnd || "—" }], residents, "rent_roll")} />
          </div>
          <SortableTable mobile={mobile} columns={[
            { key: "name", label: "Resident", render: v => <span style={{ fontWeight: 600 }}>{v}</span> },
            { key: "unit", label: "Unit" },
            { key: "rentAmount", label: "Total Rent", render: v => v ? `$${v.toLocaleString()}` : "—", sortValue: r => r.rentAmount || 0 },
            { key: "tenantPortion", label: "Tenant", render: v => v ? `$${v}` : "—", sortValue: r => r.tenantPortion || 0 },
            { key: "hapPayment", label: "HAP", render: v => v ? `$${v}` : "—", sortValue: r => r.hapPayment || 0 },
            { key: "leaseEnd", label: "Lease End", render: v => v || "—" },
          ]} data={residents} keyField="id" />
        </div>
      )}

      {tab === "Payments" && (
        <div>
          <SuccessMessage message={paySuccess} />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <button onClick={() => setShowRecordPayment(v => !v)} style={{ ...s.btn(showRecordPayment ? "ghost" : "primary"), fontSize: 13, padding: mobile ? "10px 16px" : "8px 14px" }}>
                {showRecordPayment ? "Cancel" : "Record Payment"}
              </button>
              <select style={{ ...s.mSelect(mobile), fontSize: 13, padding: "8px 12px" }} value={effectiveMonth} onChange={e => setSelectedMonth(e.target.value)}>
                {availableMonths.map(m => <option key={m} value={m}>{new Date(m + "-15").toLocaleDateString("en-US", { year: "numeric", month: "long" })}</option>)}
              </select>
            </div>
            <ExportButton mobile={mobile} onClick={() => generateCSV([{ label: "Resident", key: "name" }, { label: "Unit", key: "unit" }, { label: "Month", key: "month" }, { label: "Rent Due", key: "rentDue" }, { label: "Tenant Paid", key: "tenantPaid" }, { label: "HAP Received", key: "hapReceived" }, { label: "Balance", key: "balance" }, { label: "Status", key: "status" }], ledger, "payment_status")} />
          </div>
          {showRecordPayment && (
            <div style={{ ...s.card, borderLeft: `3px solid ${T.success}`, marginBottom: 16 }}>
              <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Record Manual Payment</div>
              <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
                <div>
                  <label style={s.label}>Resident</label>
                  <select style={{ ...s.mSelect(mobile), width: "100%" }} value={payForm.residentId} onChange={e => setPayForm(p => ({ ...p, residentId: e.target.value }))}>
                    <option value="">Select resident...</option>
                    {filterByProperty(LIVE_RESIDENTS, selectedProperty).map(r => <option key={r.id} value={r.id}>{r.name} — {r.unit}</option>)}
                  </select>
                </div>
                <div>
                  <label style={s.label}>Amount ($)</label>
                  <input type="number" min="0" step="0.01" placeholder="0.00" value={payForm.amount} onChange={e => setPayForm(p => ({ ...p, amount: e.target.value }))}
                    style={{ ...s.mInput(mobile), width: "100%" }} />
                </div>
                <div>
                  <label style={s.label}>Payment Type</label>
                  <select style={{ ...s.mSelect(mobile), width: "100%" }} value={payForm.payType} onChange={e => setPayForm(p => ({ ...p, payType: e.target.value }))}>
                    <option value="rent">Rent</option>
                    <option value="late_fee">Late Fee</option>
                    <option value="deposit">Security Deposit</option>
                    <option value="utility">Utility</option>
                    <option value="hap">HAP Payment</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label style={s.label}>Method</label>
                  <select style={{ ...s.mSelect(mobile), width: "100%" }} value={payForm.method} onChange={e => setPayForm(p => ({ ...p, method: e.target.value }))}>
                    <option value="cash">Cash</option>
                    <option value="check">Check</option>
                    <option value="money_order">Money Order</option>
                    <option value="ach">ACH / Bank Transfer</option>
                    <option value="hap">HAP Direct</option>
                  </select>
                </div>
                <div>
                  <label style={s.label}>Date Received</label>
                  <input type="date" value={payForm.date} onChange={e => setPayForm(p => ({ ...p, date: e.target.value, month: (!p.month || p.month === p.date?.slice(0, 7)) ? e.target.value.slice(0, 7) : p.month }))}
                    style={{ ...s.mInput(mobile), width: "100%" }} />
                </div>
                {payForm.payType !== "deposit" && (
                <div>
                  <label style={s.label}>Applies To</label>
                  <input type="month" value={payForm.month || payForm.date?.slice(0, 7) || ""} onChange={e => setPayForm(p => ({ ...p, month: e.target.value }))}
                    style={{ ...s.mInput(mobile), width: "100%" }} />
                  <div style={{ fontSize: 13, color: T.muted, marginTop: 4 }}>Billing month this covers</div>
                </div>
                )}
              </div>
              <div style={{ marginBottom: 14 }}>
                <label style={s.label}>Note (optional)</label>
                <input type="text" placeholder="e.g. Check #1234" value={payForm.note} onChange={e => setPayForm(p => ({ ...p, note: e.target.value }))}
                  style={{ ...s.mInput(mobile), width: "100%" }} />
              </div>
              <button disabled={!payForm.residentId || !payForm.amount} onClick={async () => {
                if (!payForm.residentId || !payForm.amount) return;
                const res = LIVE_RESIDENTS.find(r => r.id === payForm.residentId);
                const amt = parseFloat(payForm.amount);
                try {
                  // A deposit is not rent — it belongs in tenant_deposits, or the
                  // ledger counts it toward the month and reads over-collected.
                  if (payForm.payType === "deposit") {
                    await recordDeposit({
                      residentSlug: payForm.residentId,
                      amount: amt,
                      method: payForm.method,
                      dateCollected: payForm.date,
                      note: payForm.note || null,
                    });
                  } else {
                    await recordPayment({
                      residentSlug: payForm.residentId,
                      amount: amt,
                      method: payForm.method,
                      paymentDate: payForm.date,
                      month: payForm.month || payForm.date?.slice(0, 7),
                      payType: payForm.payType || "rent",
                      note: payForm.note || (payForm.payType !== "rent" ? payForm.payType.replace("_", " ") : ""),
                    });
                  }
                  // Refresh ledger from Supabase
                  const fresh = await fetchRentLedger();
                  if (fresh && fresh.length) LIVE_RENT_LEDGER = fresh;
                  const [freshPays, freshDeps] = await Promise.all([
                    fetchRentPayments().catch(() => null), fetchAllDeposits().catch(() => null),
                  ]);
                  if (freshPays) LIVE_RENT_PAYMENTS = freshPays;
                  if (freshDeps) LIVE_DEPOSITS = freshDeps;
                  showPaySuccess(`Recorded $${amt.toFixed(2)} ${payForm.method} ${payForm.payType === "deposit" ? "deposit" : "payment"} from ${res?.name || "resident"}`);
                  // Email receipt to resident
                  if (res?.email) {
                    const entry = fresh?.find(l => l.residentId === payForm.residentId);
                    sendNotification('payment_receipt', {
                      residentEmail: res.email, residentName: res.name,
                      amount: amt, method: payForm.method, date: payForm.date,
                      balance: entry?.balance ?? 0,
                    });
                  }
                } catch (err) {
                  // Fallback: update in-memory
                  const entry = ledger.find(l => l.residentId === payForm.residentId);
                  if (entry) {
                    entry.tenantPaid = (entry.tenantPaid || 0) + amt;
                    entry.balance = Math.max(0, entry.rentDue - entry.tenantPaid - entry.hapReceived);
                    entry.status = entry.balance === 0 ? "paid" : entry.balance < entry.rentDue ? "partial" : "outstanding";
                  }
                  showPaySuccess(`Recorded $${amt.toFixed(2)} ${payForm.method} (offline — will sync later)`);
                }
                setPayForm({ residentId: "", amount: "", method: "cash", payType: "rent", date: todayPT(), month: monthPT(), note: "" });
                setShowRecordPayment(false);
              }} style={{ ...s.mBtn("primary", mobile) }}>Record Payment</button>
            </div>
          )}
          <SortableTable mobile={mobile} columns={[
            { key: "name", label: "Resident", render: v => <span style={{ fontWeight: 600 }}>{v}</span> },
            { key: "unit", label: "Unit" },
            { key: "month", label: "Month", render: v => v || "—" },
            ...(selectedProperty === "all" ? [{ key: "propertyId", label: "Property", render: v => getProperty(v)?.name?.split(" ")[0] || v }] : []),
            { key: "rentDue", label: "Rent Due", render: v => `$${v.toLocaleString()}` },
            { key: "tenantPaid", label: "Tenant Paid", render: v => `$${v.toLocaleString()}` },
            { key: "hapReceived", label: "HAP Received", render: v => `$${v.toLocaleString()}` },
            { key: "balance", label: "Balance", render: v => <span style={{ fontWeight: v > 0 ? 700 : 400, color: v > 0 ? T.danger : T.text }}>${v}</span>, sortValue: r => r.balance },
            { key: "status", label: "Status", render: v => { const c = PAYMENT_STATUS[v] || PAYMENT_STATUS.outstanding; return <span style={s.badge(c.bg, c.text)}>{c.label}</span>; }, filterOptions: ["paid", "partial", "outstanding"] },
          ]} data={ledger} keyField="_key" />

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "28px 0 12px", flexWrap: "wrap", gap: 8 }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 15 }}>Payments Received ({transactionsInRange.length}{transactionsInRange.length !== transactions.length ? ` of ${transactions.length}` : ""})</div>
              <div style={{ fontSize: 13, color: T.muted, marginTop: 2 }}>
                Payments and deposits by the date received, newest first{dateRange.preset && dateRange.preset !== "all" ? ` — ${(DATE_RANGE_PRESETS.find(pr => pr.value === dateRange.preset) || {}).label || "custom range"}` : ""}. The month selector above filters rent status, not this list.
              </div>
            </div>
            <ExportButton mobile={mobile} onClick={() => generateCSV([{ label: "Date", key: "date" }, { label: "Resident", key: "name" }, { label: "Unit", key: "unit" }, { label: "Type", key: "type" }, { label: "Applies To", key: "appliesTo" }, { label: "Amount", key: "amount" }, { label: "Method", key: "method" }, { label: "Note", key: "note" }], transactionsInRange, "payments_received")} />
          </div>
          <SortableTable mobile={mobile} columns={[
            { key: "date", label: "Date", render: v => v || "—" },
            { key: "name", label: "Resident", render: v => <span style={{ fontWeight: 600 }}>{v}</span> },
            { key: "unit", label: "Unit" },
            ...(selectedProperty === "all" ? [{ key: "propertyId", label: "Property", render: v => getProperty(v)?.name?.split(" ")[0] || v }] : []),
            { key: "type", label: "Type", render: v => <span style={s.badge(v === "Rent" ? T.successDim : T.infoDim, v === "Rent" ? T.success : T.info)}>{v}</span>, filterOptions: [...new Set(transactionsInRange.map(t => t.type))].sort() },
            { key: "appliesTo", label: "Applies To", render: v => v || <span style={{ color: T.dim }}>—</span> },
            { key: "amount", label: "Amount", render: v => `$${v.toLocaleString()}`, sortValue: r => r.amount },
            { key: "method", label: "Method", render: v => (v || "—").replace(/_/g, " ") },
            { key: "note", label: "Note", render: v => v || <span style={{ color: T.dim }}>—</span> },
          ]} data={transactionsInRange} keyField="_key" />
        </div>
      )}
    </div>
  );
};

// --- MAINTENANCE PROFILE ---
const MaintenanceProfile = ({ mobile, profile, staffMembers = [] }) => {
  const [onDuty, setOnDuty] = useState(true);
  // Match the logged-in user to their staff_members row by email (case-insensitive)
  const email = (profile?.email || "").toLowerCase();
  const staffRecord = staffMembers.find(s => (s.email || "").toLowerCase() === email) || null;
  const name = staffRecord?.name || profile?.displayName || profile?.email || "—";
  const role = staffRecord?.role || profile?.role || "maintenance";
  const roleLabel = role === "admin" ? "Administrator" : role === "property_manager" ? "Property Manager" : role === "maintenance" ? "Maintenance Technician" : role;
  const initials = name.split(" ").map(w => w[0]).filter(Boolean).slice(0, 2).join("").toUpperCase() || "?";
  return (
    <div>
      <h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>My Profile</h1>
      <p style={s.sectionSub}>Staff information and availability</p>
      <div style={s.card}>
        <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 20 }}>
          <div style={{ width: 64, height: 64, borderRadius: "50%", background: T.accentDim, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 22, color: T.accent }}>{initials}</div>
          <div>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{name}</div>
            <div style={{ color: T.muted, fontSize: 14 }}>{roleLabel}</div>
          </div>
        </div>
        <DetailRow label="Phone" value={staffRecord?.phone || "—"} />
        <DetailRow label="Email" value={staffRecord?.email || profile?.email || "—"} />
        {staffRecord?.propertyName && <DetailRow label="Assigned Property" value={staffRecord.propertyName} />}
        <DetailRow label="Status" value={staffRecord?.active === false ? "Inactive" : "Active"} />
      </div>
      <div style={s.card}>
        <Toggle label="On Duty" checked={onDuty} onChange={() => setOnDuty(d => !d)} description={onDuty ? "Available for work order assignments" : "Off duty — not receiving assignments"} />
      </div>
      {!staffRecord && (
        <div style={{ ...s.card, borderLeft: `3px solid ${T.warn}`, background: T.warnDim }}>
          <div style={{ fontSize: 13, color: T.text }}>
            <strong>No staff record found for this account.</strong> Ask an admin to add you under Settings → Staff with the email <code>{profile?.email}</code> so your phone and assigned property show up here.
          </div>
        </div>
      )}
    </div>
  );
};

const PropertySelector = ({ value, onChange, mobile, properties }) => {
  const props = properties || LIVE_PROPERTIES;
  return (
  <select value={value} onChange={e => onChange(e.target.value)} style={{
    ...s.mSelect(mobile), width: "100%", fontSize: 13, padding: mobile ? "8px 10px" : "6px 8px",
    background: T.bg, color: T.text, fontWeight: 600,
  }}>
    <option value="all">All Properties ({props.reduce((s, p) => s + (p.totalUnits || 0), 0)} units)</option>
    {props.map(p => <option key={p.id} value={p.id}>{p.name} ({p.totalUnits || 0})</option>)}
  </select>
  );
};

const DATE_RANGE_PRESETS = [
  { label: "This Month", value: "month" },
  { label: "This Quarter", value: "quarter" },
  { label: "YTD", value: "ytd" },
  { label: "Last 12 Mo", value: "12mo" },
  { label: "All Time", value: "all" },
];
const getDateRange = (preset) => {
  const [y, m] = monthPT().split("-").map((v, i) => Number(v) - i); // m is 0-based
  if (preset === "month") return { from: ymd(new Date(y, m, 1)), to: null };
  if (preset === "quarter") { const q = Math.floor(m / 3) * 3; return { from: ymd(new Date(y, q, 1)), to: null }; }
  if (preset === "ytd") return { from: `${y}-01-01`, to: null };
  if (preset === "12mo") return { from: ymd(new Date(y - 1, m, 1)), to: null };
  return { from: null, to: null };
};
const DateRangeFilter = ({ value, onChange, mobile }) => {
  const [custom, setCustom] = useState(false);
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
      {DATE_RANGE_PRESETS.map(p => (
        <button key={p.value} onClick={() => { setCustom(false); onChange({ preset: p.value, ...getDateRange(p.value) }); }}
          style={{ ...s.btn(value.preset === p.value && !custom ? "primary" : "ghost"), fontSize: 13, padding: mobile ? "8px 12px" : "4px 10px", minHeight: mobile ? 36 : undefined }}>
          {p.label}
        </button>
      ))}
      <button onClick={() => setCustom(c => !c)}
        style={{ ...s.btn(custom ? "primary" : "ghost"), fontSize: 13, padding: mobile ? "8px 12px" : "4px 10px", minHeight: mobile ? 36 : undefined }}>
        Custom
      </button>
      {custom && (
        <div style={{ display: "flex", gap: 6, alignItems: "center", marginLeft: 4 }}>
          <input type="date" value={value.from || ""} onChange={e => onChange({ preset: "custom", from: e.target.value, to: value.to })}
            style={{ ...s.input, fontSize: 13, padding: "4px 8px", width: 130 }} />
          <span style={{ color: T.muted, fontSize: 13 }}>to</span>
          <input type="date" value={value.to || ""} onChange={e => onChange({ preset: "custom", from: value.from, to: e.target.value })}
            style={{ ...s.input, fontSize: 13, padding: "4px 8px", width: 130 }} />
        </div>
      )}
    </div>
  );
};
const filterByDateRange = (items, dateField, range) => {
  if (!range.from && !range.to) return items;
  return items.filter(item => {
    const d = item[dateField];
    if (!d) return true;
    if (range.from && d < range.from) return false;
    if (range.to && d > range.to) return false;
    return true;
  });
};
const filterByProperty = (items, selectedProperty) =>
  selectedProperty === "all" ? items : items.filter(i => i.propertyId === selectedProperty);

const MobileTabBar = ({ role, activePage, onNavigate, navBadges, onMoreClick }) => {
  const tabs = BOTTOM_TABS[role] || BOTTOM_TABS.resident;
  const isMore = !tabs.some(t => t.id === activePage);
  return (
    <div data-print-hide style={{ position: "fixed", bottom: 0, left: 0, right: 0, height: 70, background: T.surface, borderTop: `1px solid ${T.border}`, display: "flex", zIndex: 1100, paddingBottom: "env(safe-area-inset-bottom, 20px)", boxShadow: "0 -1px 12px rgba(40,35,25,0.06)" }}>
      {tabs.map(t => {
        const active = activePage === t.id;
        return (
          <button key={t.id} onClick={() => onNavigate(t.id)} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2, background: "none", border: "none", cursor: "pointer", color: active ? T.accent : T.muted, padding: 0, position: "relative" }}>
            <Icon name={NAV_ICONS[t.id]} size={22} strokeWidth={active ? 2 : 1.75} />
            <span style={{ fontSize: 13, fontWeight: active ? 700 : 500 }}>{t.label}</span>
            {navBadges[t.id] > 0 && <span aria-label={`${navBadges[t.id]} waiting`} style={{ position: "absolute", top: 4, left: "calc(50% + 4px)", minWidth: 18, height: 18, padding: "0 5px", boxSizing: "border-box", borderRadius: 9, background: T.danger, color: "#fff", fontSize: 11, fontWeight: 700, lineHeight: "18px", textAlign: "center" }}>{navBadges[t.id] > 99 ? "99+" : navBadges[t.id]}</span>}
          </button>
        );
      })}
      <button onClick={onMoreClick} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2, background: "none", border: "none", cursor: "pointer", color: isMore ? T.accent : T.muted, padding: 0 }}>
        <Icon name="more" size={22} strokeWidth={2} />
        <span style={{ fontSize: 13, fontWeight: isMore ? 700 : 500 }}>More</span>
      </button>
    </div>
  );
};

const PrintButton = ({ mobile }) => (
  <button data-print-hide onClick={() => window.print()} style={{
    ...s.btn("ghost"), fontSize: 13, padding: mobile ? "10px 14px" : "6px 12px",
    display: "inline-flex", alignItems: "center", gap: 6, minHeight: mobile ? 44 : undefined,
  }}>Print</button>
);

const OnboardingChecklist = ({ mobile, selectedProperty, initialRecords }) => {
  const [records, setRecords] = useState(initialRecords || DEFAULT_ONBOARDING);
  const tabs = ["Active", "Completed", "New"];
  const [tab, setTab] = useState(tabs[0]);
  const [newResident, setNewResident] = useState("");
  const [newType, setNewType] = useState("move-in");
  const [success, showSuccess] = useSuccess();

  const filtered = filterByProperty(records, selectedProperty);
  const active = filtered.filter(r => r.status !== "completed");
  const completed = filtered.filter(r => r.status === "completed");
  const moveIns = active.filter(r => r.type === "move-in").length;
  const moveOuts = active.filter(r => r.type === "move-out").length;
  const overdue = active.filter(r => new Date(r.targetDate) < new Date()).length;

  const toggleStep = (id, stepKey) => {
    setRecords(prev => prev.map(r => {
      if (r.id !== id) return r;
      const steps = { ...r.steps, [stepKey]: !r.steps[stepKey] };
      const vals = Object.values(steps);
      const done = vals.filter(Boolean).length;
      const status = done === 0 ? "not-started" : done === vals.length ? "completed" : "in-progress";
      // Persist to Supabase
      updateOnboardingWorkflow(id, { steps, status }).catch(err => console.warn('Supabase onboarding update failed:', err));
      return { ...r, steps, status };
    }));
  };

  const addOnboarding = async () => {
    if (!newResident) return;
    const steps = newType === "move-in"
      ? { appReview: false, bgCheck: false, leaseSigning: false, keyHandoff: false, unitWalkthrough: false, utilitySetup: false, welcomePacket: false }
      : { noticeReceived: false, inspectionScheduled: false, finalWalkthrough: false, depositReview: false, keyReturn: false, unitTurnover: false };
    const resProp = LIVE_RESIDENTS.find(r => r.id === newResident)?.propertyId || "wharf";
    const newRec = {
      id: `OB-${Date.now()}`, propertyId: resProp, residentId: newResident, type: newType, status: "not-started",
      startDate: todayPT(), targetDate: "", steps,
    };
    setRecords(prev => [...prev, newRec]);
    setNewResident("");
    setTab("Active");
    showSuccess("Onboarding workflow created!");
    try { await insertOnboardingWorkflow(newRec); } catch (err) { console.warn('Supabase onboarding insert failed:', err); }
  };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: 8, marginBottom: 4 }}>
        <div><h1 style={{ ...s.sectionTitle, fontSize: mobile ? 22 : 26 }}>Move-ins &amp; Move-outs</h1><p style={s.sectionSub}>One checklist per move. It starts by itself when you add a resident to a unit or click Move out on a resident.</p></div>
        <PrintButton mobile={mobile} />
      </div>
      <TabBar tabs={tabs} active={tab} onChange={setTab} mobile={mobile} />

      {tab === "Active" && (
        <div>
          <div style={{ display: "flex", gap: mobile ? 10 : 14, flexWrap: "wrap", marginBottom: 20 }}>
            <StatCard label="Active" value={active.length} accent={T.accent} mobile={mobile} />
            <StatCard label="Move-Ins" value={moveIns} accent={T.info} mobile={mobile} />
            <StatCard label="Move-Outs" value={moveOuts} accent={T.warn} mobile={mobile} />
            <StatCard label="Overdue" value={overdue} accent={overdue > 0 ? T.danger : T.success} mobile={mobile} />
          </div>
          {active.length === 0 ? <EmptyState icon="✨" text="No active onboardings" /> : active.map(rec => {
            const res = LIVE_RESIDENTS.find(r => r.id === rec.residentId);
            const stepEntries = Object.entries(rec.steps);
            const done = stepEntries.filter(([, v]) => v).length;
            const pct = Math.round((done / stepEntries.length) * 100);
            const isOverdue = rec.targetDate && new Date(rec.targetDate) < new Date();
            return (
              <div key={rec.id} style={{ ...s.card, borderLeft: `3px solid ${isOverdue ? T.danger : ONBOARDING_STATUS[rec.status]?.text || T.muted}` }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12, flexWrap: "wrap", gap: 8 }}>
                  <div>
                    <span style={{ fontWeight: 700, fontSize: 15 }}>{res?.name || rec.residentId}</span>
                    <span style={{ color: T.muted, fontSize: 13, marginLeft: 10 }}>Unit {res?.unit || "—"}</span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={s.badge(rec.type === "move-in" ? T.infoDim : T.warnDim, rec.type === "move-in" ? T.info : T.warn)}>{rec.type === "move-in" ? "Move-In" : "Move-Out"}</span>
                    <span style={s.badge(ONBOARDING_STATUS[rec.status].bg, ONBOARDING_STATUS[rec.status].text)}>{ONBOARDING_STATUS[rec.status].label}</span>
                  </div>
                </div>
                <div style={{ background: T.bg, borderRadius: 6, height: 8, overflow: "hidden", marginBottom: 8 }}>
                  <div style={{ width: `${pct}%`, height: "100%", background: pct === 100 ? T.success : T.accent, borderRadius: 6, transition: "width 0.3s" }} />
                </div>
                <div style={{ fontSize: 13, color: T.muted, marginBottom: 10 }}>{done}/{stepEntries.length} steps complete · Target: {rec.targetDate || "TBD"}{isOverdue ? " · OVERDUE" : ""}</div>
                <div style={{ ...s.grid("1fr 1fr", mobile), gap: 8 }}>
                  {stepEntries.map(([key, val]) => (
                    <div key={key} onClick={() => toggleStep(rec.id, key)} style={{
                      display: "flex", alignItems: "center", gap: 10, padding: mobile ? "12px 14px" : "10px 14px",
                      background: val ? T.successDim : T.bg, borderRadius: T.radiusSm,
                      border: `1px solid ${val ? T.successBorder : T.border}`,
                      cursor: "pointer", minHeight: mobile ? 44 : undefined, transition: "all 0.15s",
                    }}>
                      <span style={{ fontSize: 16, color: val ? T.success : T.dim }}>{val ? "✓" : "○"}</span>
                      <span style={{ fontSize: 13, fontWeight: 600, color: val ? T.success : T.muted }}>{ONBOARDING_STEP_LABELS[key] || key}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === "Completed" && (
        <div>
          {completed.length === 0 ? <EmptyState icon="📋" text="No completed onboardings yet" /> : (
            <SortableTable mobile={mobile} keyField="id" data={completed.map(r => ({ ...r, _unit: LIVE_RESIDENTS.find(res => res.id === r.residentId)?.unit || "—" }))} columns={[
              { key: "residentId", label: "Resident", render: v => { const r = LIVE_RESIDENTS.find(res => res.id === v); return <span style={{ fontWeight: 600 }}>{r?.name || v}</span>; } },
              { key: "_unit", label: "Unit" },
              { key: "type", label: "Type", render: v => <span style={s.badge(v === "move-in" ? T.infoDim : T.warnDim, v === "move-in" ? T.info : T.warn)}>{v === "move-in" ? "Move-In" : "Move-Out"}</span>, filterOptions: ["move-in", "move-out"] },
              { key: "startDate", label: "Started" },
              { key: "targetDate", label: "Target" },
              { key: "status", label: "Status", render: () => <span style={s.badge(T.successDim, T.success)}>Completed</span> },
            ]} />
          )}
        </div>
      )}

      {tab === "New" && (
        <div style={s.card}>
          <div style={{ fontWeight: 700, marginBottom: 14, fontSize: 15 }}>Start New Onboarding</div>
          <SuccessMessage message={success} />
          <div style={{ ...s.grid("1fr 1fr", mobile), gap: 14, marginBottom: 14 }}>
            <div>
              <label style={s.label}>Resident</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={newResident} onChange={e => setNewResident(e.target.value)}>
                <option value="">Select resident...</option>
                {filterByProperty(LIVE_RESIDENTS, selectedProperty).map(r => <option key={r.id} value={r.id}>{r.name} — {r.unit}</option>)}
              </select>
            </div>
            <div>
              <label style={s.label}>Type</label>
              <select style={{ ...s.mSelect(mobile), width: "100%" }} value={newType} onChange={e => setNewType(e.target.value)}>
                <option value="move-in">Move-In</option>
                <option value="move-out">Move-Out</option>
              </select>
            </div>
          </div>
          <button style={s.mBtn("primary", mobile)} onClick={addOnboarding}>Create Workflow</button>
        </div>
      )}
    </div>
  );
};

// ── LOGIN PAGE ─────────────────────────────────────────────

// How to put HomeBase on a phone's home screen. Phones only offer this from
// their own menus, so this is instructions, not a button. The steps for the
// phone in hand come first; on a computer both are shown.
const HomeScreenTip = () => {
  const ua = typeof navigator === "undefined" ? "" : navigator.userAgent || "";
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const ios = { key: "ios", name: "iPhone or iPad (Safari)", nameEs: "iPhone o iPad (Safari)",
    en: ["Tap the Share button (the square with an arrow pointing up).", "Scroll down and tap “Add to Home Screen”.", "Tap “Add”."],
    es: ["Toque el botón Compartir (el cuadro con una flecha hacia arriba).", "Baje y toque “Agregar a inicio”.", "Toque “Agregar”."] };
  const android = { key: "android", name: "Android (Chrome)", nameEs: "Android (Chrome)",
    en: ["Tap the ⋮ menu at the top right.", "Tap “Add to Home screen”.", "Tap “Add”."],
    es: ["Toque el menú ⋮ arriba a la derecha.", "Toque “Agregar a la pantalla principal”.", "Toque “Agregar”."] };
  const shown = isIOS ? [ios] : isAndroid ? [android] : [ios, android];
  const steps = (list) => <ol style={{ margin: "4px 0 0", paddingLeft: 20 }}>{list.map((x, i) => <li key={i} style={{ marginBottom: 3 }}>{x}</li>)}</ol>;
  return (
    <details style={{ marginTop: 24, paddingTop: 18, borderTop: `1px solid ${T.borderLight}`, textAlign: "left", fontSize: 13, color: T.muted, lineHeight: 1.5 }}>
      <summary style={{ cursor: "pointer", color: T.accent, fontWeight: 600, fontSize: 14, textAlign: "center" }}>Add HomeBase to your phone · Agregar a su teléfono</summary>
      <div style={{ marginTop: 12 }}>
        <div>Put a HomeBase icon on your home screen so it is one tap away.</div>
        {shown.map(d => <div key={d.key} style={{ marginTop: 10 }}><strong style={{ color: T.text }}>{d.name}</strong>{steps(d.en)}</div>)}
        <div style={{ marginTop: 16 }}>Ponga el ícono de HomeBase en su pantalla de inicio para abrirlo con un toque.</div>
        {shown.map(d => <div key={d.key} style={{ marginTop: 10 }}><strong style={{ color: T.text }}>{d.nameEs}</strong>{steps(d.es)}</div>)}
      </div>
    </details>
  );
};

const LoginPage = ({ accessNotice }) => {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);
  const [resendIn, setResendIn] = useState(0); // seconds until another email may be requested
  useEffect(() => {
    if (resendIn <= 0) return;
    const timer = setTimeout(() => setResendIn(n => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  // On success the app's auth listener takes over and this page goes away.
  const submitCode = async (value) => {
    const token = (value ?? code).replace(/\D/g, "");
    if (token.length < 6 || verifying) return;
    setVerifying(true);
    setError("");
    try {
      await signInWithEmailCode(email.trim(), token);
    } catch (err) {
      setError(/expired|invalid/i.test(err.message || "") ? "That code is not right or has expired. Check the newest email, or send a new code." : (err.message || "Could not check the code"));
      setVerifying(false);
    }
  };
  const resend = async () => {
    if (resendIn > 0 || loading) return;
    setLoading(true); setError(""); setCode("");
    try { await signInWithMagicLink(email.trim()); setResendIn(60); }
    catch (err) { setError(err.message || "Failed to send a new code"); }
    finally { setLoading(false); }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    setLoading(true);
    setError("");
    try {
      await signInWithMagicLink(email.trim());
      setSent(true);
      setCode("");
      setResendIn(60);
    } catch (err) {
      setError(err.message || "Failed to send the sign-in email");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: T.bg, padding: 20 }}>
      <div style={{ ...s.card, maxWidth: 440, width: "100%", padding: "44px 40px 36px", textAlign: "center", boxShadow: "0 1px 2px rgba(0,0,0,0.04), 0 8px 32px rgba(0,0,0,0.06)" }}>
        <div style={{ width: 44, height: 44, borderRadius: 12, background: T.accent, color: T.white, display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 18px" }}><Icon name="home" size={24} strokeWidth={2} /></div>
        <div style={{ fontSize: 26, fontWeight: 600, color: T.text, letterSpacing: "-0.025em", lineHeight: 1.2, marginBottom: 6 }}>Sign in to HomeBase</div>
        <div style={{ fontSize: 15, color: T.muted, marginBottom: 36 }}>Bolinas Community Land Trust</div>
        {accessNotice && (
          <div style={{ background: T.warnLight, border: `1px solid ${T.warn}`, borderRadius: 8, padding: "14px 16px", marginBottom: 20, textAlign: "left" }}>
            <div style={{ fontWeight: 700, fontSize: 13, color: T.warn, marginBottom: 6 }}>Your link worked — but this address has no access yet</div>
            <div style={{ fontSize: 13, color: T.text, lineHeight: 1.5 }}>
              You signed in as <strong>{accessNotice}</strong>, but it isn't set up for the portal. Ask your property manager to send you an invite for this exact address, then use the link in that email.
            </div>
            <button onClick={() => signOut()} style={{ ...s.btn("ghost"), fontSize: 13, padding: "5px 10px", marginTop: 10 }}>Try a different email</button>
          </div>
        )}
        {sent ? (
          <form onSubmit={e => { e.preventDefault(); submitCode(); }}>
            <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 8 }}>Check your email</div>
            <div style={{ color: T.muted, fontSize: 14, lineHeight: 1.5, marginBottom: 18 }}>
              We sent a sign-in email to <strong style={{ color: T.text }}>{email}</strong>. Enter the code from it here, or tap the link in the email.
            </div>
            <label htmlFor="login-code" style={{ ...s.label, textAlign: "left", marginBottom: 6 }}>Code from the email</label>
            <input
              id="login-code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={10} autoFocus
              value={code} disabled={verifying}
              onChange={e => { const v = e.target.value.replace(/\D/g, "").slice(0, 10); setCode(v); setError(""); }}
              style={{ ...s.input, width: "100%", padding: "13px 15px", fontSize: 24, letterSpacing: "0.3em", textAlign: "center", fontVariantNumeric: "tabular-nums" }}
            />
            {error && <div style={{ color: T.danger, fontSize: 13, marginTop: 10 }}>{error}</div>}
            <button type="submit" disabled={verifying || code.length < 6} style={{ ...s.btn("primary"), width: "100%", padding: "13px", fontSize: 15, margin: "14px 0 16px", opacity: verifying || code.length < 6 ? 0.6 : 1 }}>
              {verifying ? "Signing in…" : "Sign in"}
            </button>
            <div style={{ color: T.muted, fontSize: 13, lineHeight: 1.5, marginBottom: 12 }}>No email after a minute? Check spam, then send another.</div>
            <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
              <button type="button" onClick={resend} disabled={resendIn > 0 || loading} style={{ ...s.btn("ghost"), fontSize: 13, opacity: resendIn > 0 || loading ? 0.6 : 1 }}>{loading ? "Sending…" : resendIn > 0 ? `Send a new code (${resendIn}s)` : "Send a new code"}</button>
              <button type="button" onClick={() => { setSent(false); setEmail(""); setCode(""); setError(""); }} style={{ ...s.btn("ghost"), fontSize: 13 }}>Use a different email</button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmit}>
            <div style={{ textAlign: "left", marginBottom: 16 }}>
              <label style={{ ...s.label, marginBottom: 6 }}>Email Address</label>
              <input
                type="email" value={email} onChange={e => setEmail(e.target.value)}
                placeholder="you@example.com" required autoFocus
                style={{ ...s.input, width: "100%", padding: "13px 15px", fontSize: 16 }}
              />
            </div>
            {error && <div style={{ color: T.danger, fontSize: 13, marginBottom: 12 }}>{error}</div>}
            <button type="submit" disabled={loading} style={{ ...s.btn("primary"), width: "100%", padding: "13px", fontSize: 15, marginBottom: 20 }}>
              {loading ? "Sending..." : "Email me a sign-in code"}
            </button>
            <div style={{ color: T.muted, fontSize: 13 }}>Don't have an account? Contact your property manager.</div>
          </form>
        )}
        <HomeScreenTip />
      </div>
    </div>
  );
};

// ── PUBLIC MAINTENANCE REQUEST FORM (no auth) ─────────────

const PublicMaintenanceForm = ({ unitId, propertySlug, mobile, themeVars }) => {
  const blank = { name: "", phone: "", email: "", category: "General", priority: "routine", description: "", website: "" };
  const [form, setForm] = useState(blank);
  const [submitted, setSubmitted] = useState(null); // request code once saved
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [unitInfo, setUnitInfo] = useState(null);   // { id, number, propertyName }
  const [choices, setChoices] = useState(null);     // same unit number in several buildings
  const [lookup, setLookup] = useState("loading");  // loading | ready | unknown | failed
  const [attempt, setAttempt] = useState(0);        // bumped by "Try again"

  // The visitor is not signed in, so the database will not answer the browser
  // directly. /api/public-maintenance does the lookup and the save.
  useEffect(() => {
    let cancelled = false;
    setLookup("loading");
    (async () => {
      try {
        const qs = new URLSearchParams({ unit: unitId, ...(propertySlug ? { property: propertySlug } : {}) });
        const resp = await fetch(`/api/public-maintenance?${qs}`);
        const data = await resp.json().catch(() => ({}));
        if (cancelled) return;
        if (resp.ok && data.unit) { setUnitInfo(data.unit); setLookup("ready"); }
        else if (resp.ok && data.choices?.length) { setChoices(data.choices); setLookup("ready"); }
        else setLookup(resp.status === 404 || resp.status === 400 ? "unknown" : "failed");
      } catch { if (!cancelled) setLookup("failed"); }
    })();
    return () => { cancelled = true; };
  }, [unitId, propertySlug, attempt]);

  const handleSubmit = async () => {
    if (!unitInfo) { setError("Please choose your building first"); return; }
    if (form.description.trim().length < 5) { setError("Please describe the issue"); return; }
    setSubmitting(true);
    setError("");
    try {
      const resp = await fetch("/api/public-maintenance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ unitId: unitInfo.id, ...form, description: form.description.trim() }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.success) throw new Error(data.error || "Please try again, or call the office.");
      setSubmitted(data.requestId || "sent");
    } catch (err) {
      setError(err.message || "Please try again, or call the office.");
    } finally {
      setSubmitting(false);
    }
  };

  const cardStyle = { background: "#fff", borderRadius: 12, padding: mobile ? 20 : 28, boxShadow: "0 2px 12px rgba(0,0,0,0.08)", marginBottom: 16 };
  const inputStyle = { width: "100%", padding: "10px 12px", borderRadius: 8, border: "1px solid #ddd", fontSize: 14, boxSizing: "border-box" };
  const labelStyle = { display: "block", fontSize: 13, fontWeight: 600, color: "#666", marginBottom: 4 };

  if (submitted) {
    return (
      <div style={{ minHeight: "100vh", background: "#f5f7f9", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
        <div style={{ ...cardStyle, maxWidth: 480, textAlign: "center" }}>
          <div style={{ fontSize: 48, marginBottom: 16 }}>✅</div>
          <h2 style={{ margin: "0 0 8px", fontSize: 22 }}>Request Submitted!</h2>
          <p style={{ color: "#666", fontSize: 14, marginBottom: 20 }}>Your maintenance request for <strong>{unitInfo?.propertyName ? `${unitInfo.propertyName}, ` : ""}Unit {unitInfo?.number || unitId}</strong> has been received{submitted !== "sent" ? <> (reference <strong>{submitted}</strong>)</> : null}. Our team will review it{form.phone || form.email ? " and get back to you" : ""}.</p>
          {!form.phone && !form.email && <p style={{ color: "#666", fontSize: 13, marginBottom: 20 }}>You did not leave a phone number or email, so we cannot contact you about it. If you need a reply, please call the office.</p>}
          <button onClick={() => { setSubmitted(null); setForm(blank); }}
            style={{ padding: "10px 24px", background: "#2563eb", color: "#fff", border: "none", borderRadius: 8, fontSize: 14, cursor: "pointer" }}>
            Submit Another Request
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: "100vh", background: "#f5f7f9", padding: mobile ? "20px 16px" : "40px 20px" }}>
      <div style={{ maxWidth: 520, margin: "0 auto" }}>
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <div style={{ fontWeight: 800, fontSize: 20, color: "#2563eb", marginBottom: 4 }}>BCLT HomeBase</div>
          <h1 style={{ margin: "0 0 4px", fontSize: mobile ? 22 : 26 }}>Maintenance Request</h1>
          {unitInfo && <p style={{ color: "#666", fontSize: 14, margin: 0 }}>{unitInfo.propertyName ? `${unitInfo.propertyName} — ` : ""}Unit {unitInfo.number}</p>}
          {!unitInfo && lookup === "loading" && <p style={{ color: "#666", fontSize: 14, margin: 0 }}>Finding your unit…</p>}
        </div>

        {lookup === "unknown" && (
          <div style={cardStyle}>
            <p style={{ margin: 0, fontSize: 14, color: "#444" }}>This code does not match a unit we know. It may be out of date. Please call the office to report the problem, or ask for a new code.</p>
          </div>
        )}
        {lookup === "failed" && (
          <div style={cardStyle}>
            <p style={{ margin: "0 0 14px", fontSize: 14, color: "#444" }}>We could not load this form. Check your connection and try again. If it is urgent, call the office.</p>
            <button onClick={() => setAttempt(n => n + 1)} style={{ padding: "10px 24px", background: "#2563eb", color: "#fff", border: "none", borderRadius: 8, fontSize: 14, cursor: "pointer" }}>Try again</button>
          </div>
        )}
        {!unitInfo && choices && (
          <div style={cardStyle}>
            <label style={labelStyle}>Which building is Unit {choices[0].number} in?</label>
            <div style={{ display: "grid", gap: 8 }}>
              {choices.map(c => (
                <button key={c.id} onClick={() => { setUnitInfo(c); setError(""); }} style={{ padding: "12px 14px", textAlign: "left", background: "#fff", border: "1px solid #ddd", borderRadius: 8, fontSize: 15, cursor: "pointer" }}>{c.propertyName || "Unit " + c.number}</button>
              ))}
            </div>
          </div>
        )}

        {unitInfo && <div style={cardStyle}>
          {/* Hidden from people; simple bots fill it in and are ignored. */}
          <div aria-hidden="true" style={{ position: "absolute", left: -9999, width: 1, height: 1, overflow: "hidden" }}>
            <label>Website<input tabIndex={-1} autoComplete="off" value={form.website} onChange={e => setForm(p => ({ ...p, website: e.target.value }))} /></label>
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={labelStyle}>Your Name</label>
            <input style={inputStyle} placeholder="Optional" value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: mobile ? "1fr" : "1fr 1fr", gap: 14, marginBottom: 16 }}>
            <div>
              <label style={labelStyle}>Phone</label>
              <input type="tel" style={inputStyle} placeholder="So we can reach you" value={form.phone} onChange={e => setForm(p => ({ ...p, phone: e.target.value }))} />
            </div>
            <div>
              <label style={labelStyle}>Email</label>
              <input type="email" style={inputStyle} placeholder="Optional" value={form.email} onChange={e => setForm(p => ({ ...p, email: e.target.value }))} />
            </div>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: mobile ? "1fr" : "1fr 1fr", gap: 14, marginBottom: 16 }}>
            <div>
              <label style={labelStyle}>Category *</label>
              <select style={inputStyle} value={form.category} onChange={e => setForm(p => ({ ...p, category: e.target.value }))}>
                <option>General</option>
                <option>Plumbing</option>
                <option>Electrical</option>
                <option>HVAC</option>
                <option>Appliance</option>
                <option>Structural</option>
                <option>Pest Control</option>
                <option>Exterior</option>
                <option>Safety</option>
                <option>Other</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Priority</label>
              <select style={inputStyle} value={form.priority} onChange={e => setForm(p => ({ ...p, priority: e.target.value }))}>
                <option value="routine">Routine</option>
                <option value="urgent">Urgent</option>
                <option value="critical">Emergency</option>
              </select>
            </div>
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={labelStyle}>Describe the Issue *</label>
            <textarea style={{ ...inputStyle, minHeight: 120, resize: "vertical" }} maxLength={2000} placeholder="Please describe the maintenance issue in detail..." value={form.description} onChange={e => setForm(p => ({ ...p, description: e.target.value }))} />
          </div>
          {error && <div style={{ padding: 10, background: "#fee2e2", color: "#dc2626", borderRadius: 8, fontSize: 13, marginBottom: 14 }}>{error}</div>}
          <button disabled={submitting} onClick={handleSubmit}
            style={{ width: "100%", padding: 14, background: submitting ? "#94a3b8" : "#2563eb", color: "#fff", border: "none", borderRadius: 8, fontSize: 16, fontWeight: 600, cursor: submitting ? "not-allowed" : "pointer" }}>
            {submitting ? "Submitting..." : "Submit Request"}
          </button>
        </div>}
        <p style={{ textAlign: "center", fontSize: 13, color: "#999" }}>Bolinas Community Land Trust • HomeBase</p>
      </div>
    </div>
  );
};

// ── MAIN APP ───────────────────────────────────────────────

const DESIGN_PREVIEW_ROLE = import.meta.env.DEV && typeof window !== "undefined"
  ? new URLSearchParams(window.location.search).get("design")
  : null;

export default function App() {
  // App-level notice. The save handlers below call showSuccess when a save
  // fails; it was never defined here, so those failures threw instead of
  // telling anyone.
  const [appNotice, showSuccess] = useSuccess();
  const [authUser, setAuthUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  // Set when a magic link authenticates successfully but no user_profiles row
  // can be found. Without this the app silently re-renders the login screen,
  // which is indistinguishable from the link having failed.
  const [accessNotice, setAccessNotice] = useState("");
  const actualRole = profile?.role || "resident";
  // Admins can "View As" another role for testing. Persist across reloads.
  const [viewAsRole, setViewAsRole] = useState(() => localStorage.getItem("bclt_viewAsRole") || null);
  const [viewAsResident, setViewAsResident] = useState(() => localStorage.getItem("bclt_viewAsResident") || null);
  useEffect(() => {
    if (viewAsRole) localStorage.setItem("bclt_viewAsRole", viewAsRole); else localStorage.removeItem("bclt_viewAsRole");
  }, [viewAsRole]);
  useEffect(() => {
    if (viewAsResident) localStorage.setItem("bclt_viewAsResident", viewAsResident); else localStorage.removeItem("bclt_viewAsResident");
  }, [viewAsResident]);
  const role = actualRole === "admin" && viewAsRole ? viewAsRole : actualRole;
  // Page state is synced with the URL hash so the browser Back/Forward
  // buttons navigate the portal like a traditional website. Initial value
  // comes from the current hash (if any) so deep-links also work.
  const [page, setPageState] = useState(() => {
    if (typeof window === "undefined") return "dashboard";
    return pageFromHash();
  });
  const setPage = useCallback((id) => {
    setPageState(id);
    if (typeof window !== "undefined") {
      const target = `#${id}`;
      if (window.location.hash !== target) {
        // pushState (not replaceState) so each navigation becomes a back-button entry
        window.history.pushState({ page: id }, "", target);
      }
    }
  }, []);
  // Listen for browser back/forward — sync the page state to whatever hash is now active.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPop = () => {
      setPageState(pageFromHash());
    };
    window.addEventListener("popstate", onPop);
    window.addEventListener("hashchange", onPop);
    return () => {
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("hashchange", onPop);
    };
  }, []);
  // Communication prefs auto-save to localStorage on every change so the
  // language toggle, quiet hours, etc. survive a refresh without needing
  // a Save button. Keyed by auth email so different residents on the same
  // device don't share each other's prefs.
  const [commPrefs, setCommPrefs] = useState(() => {
    try {
      const raw = localStorage.getItem("bclt_comm_prefs");
      if (raw) return { ...DEFAULT_COMM_PREFS, ...JSON.parse(raw) };
    } catch (_) {}
    return DEFAULT_COMM_PREFS;
  });
  useEffect(() => {
    try { localStorage.setItem("bclt_comm_prefs", JSON.stringify(commPrefs)); } catch (_) {}
  }, [commPrefs]);
  const [leaseDocs, setLeaseDocs] = useState(DEFAULT_LEASE_DOCS);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [maintenance, setMaintenance] = useState([]);
  const [threads, setThreads] = useState([]);
  const [messages, setMessages] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [unitInspections, setUnitInspections] = useState([]);
  const [allUnits, setAllUnits] = useState([]);
  const [savedChecklists, setSavedChecklists] = useState([]);
  const [staffMembers, setStaffMembers] = useState([]);
  const [emergencyContacts, setEmergencyContacts] = useState({});
  const [adminNotes, setAdminNotes] = useState({});
  const [notifications, setNotifications] = useState([]);
  const [notifReadAt, setNotifReadAt] = useState(() => { const now = new Date().toISOString(); return { resident: now, admin: now, maintenance: now }; }); // notifications are per-session; anything pushed after load is unread
  const [showNotifPanel, setShowNotifPanel] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  // Settings persisted to localStorage so admin tweaks survive reloads. Merged
  // with DEFAULT_SETTINGS so new fields added later (like maint.notifyPhones)
  // always have a value even on existing browsers.
  const [settings, setSettings] = useState(() => {
    if (typeof window === "undefined") return DEFAULT_SETTINGS;
    try {
      const raw = window.localStorage.getItem("bclt_settings");
      if (!raw) return DEFAULT_SETTINGS;
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        maint: { ...DEFAULT_SETTINGS.maint, ...(parsed.maint || {}) },
        property: { ...DEFAULT_SETTINGS.property, ...(parsed.property || {}) },
        notifications: { ...DEFAULT_SETTINGS.notifications, ...(parsed.notifications || {}) },
        rent: { ...DEFAULT_SETTINGS.rent, ...(parsed.rent || {}) },
      };
    } catch { return DEFAULT_SETTINGS; }
  });
  useEffect(() => {
    if (typeof window === "undefined") return;
    try { window.localStorage.setItem("bclt_settings", JSON.stringify(settings)); } catch {}
  }, [settings]);
  const [searchQuery, setSearchQuery] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [selectedProperty, setSelectedProperty] = useState("all");
  // The content scrolls inside this frame, not the window, so a new page or
  // property would otherwise open wherever the last one was scrolled to.
  const mainRef = useRef(null);
  useEffect(() => { if (mainRef.current) mainRef.current.scrollTop = 0; }, [page, selectedProperty]);
  const [pendingResidentView, setPendingResidentView] = useState(null);
  const [pendingMaintenanceId, setPendingMaintenanceId] = useState(null);
  const [pendingThreadId, setPendingThreadId] = useState(null); // thread code, or "compose"
  const [sbProperties, setSbProperties] = useState(null);
  const [sbResidents, setSbResidents] = useState(null);
  const [sbResidentsExt, setSbResidentsExt] = useState(null);
  const [sbRentLedger, setSbRentLedger] = useState(null);
  const [dataReady, setDataReady] = useState(false);
  const [dataVersion, setDataVersion] = useState(0);
  const mobile = useIsMobile();

  const [onboardingData, setOnboardingData] = useState(null);

  // Reusable data reload function
  const reloadData = useCallback(async () => {
    if (DESIGN_PREVIEW_ROLE) return; // invented data: never swap in live records
    try {
      const safe = (fn) => fn().catch(err => { console.warn('Fetch failed:', err.message); return null; });
      const [props, res, resExt, docs, ledger, maint, vend, uInsp, rInsp, thr, msgs, compDocs, onboard, staff, notes, aUnits, checklists, deposits, rentPays, userProfs, emContacts] = await Promise.all([
        safe(fetchProperties), safe(fetchResidents), safe(fetchResidentsExtended), safe(fetchLeaseDocsByResident),
        safe(fetchRentLedger), safe(fetchMaintenanceRequests), safe(fetchVendors),
        safe(fetchUnitInspections), safe(fetchRegInspections), safe(fetchThreads), safe(fetchMessages),
        safe(fetchComplianceDocs), safe(fetchOnboardingWorkflows), safe(fetchStaffMembers), safe(fetchAdminNotes), safe(fetchAllUnits), safe(fetchInspectionChecklists),
        safe(fetchAllDeposits), safe(fetchRentPayments), safe(fetchUserProfiles), safe(fetchEmergencyContacts),
      ]);
      LIVE_PROPERTIES = props || []; LIVE_RESIDENTS = res || []; LIVE_RESIDENTS_EXTENDED = resExt || {};
      LIVE_RENT_LEDGER = ledger || [];
      LIVE_REG_INSPECTIONS = rInsp || [];
      LIVE_DEPOSITS = deposits || [];
      LIVE_RENT_PAYMENTS = rentPays || [];
      LIVE_USER_PROFILES = userProfs || [];
      LIVE_COMPLIANCE_DOCS = compDocs || [];
      setSbProperties(props || []); setSbResidents(res || []); setSbResidentsExt(resExt || {});
      setSbRentLedger(ledger || []); setLeaseDocs(docs || {});
      setMaintenance(maint || []);
      setVendors(vend || []);
      setUnitInspections(uInsp || []);
      setAllUnits(aUnits || []);
      setSavedChecklists(checklists || []);
      setStaffMembers(staff || []);
      setThreads(thr || []);
      setMessages(msgs || []);
      setOnboardingData(onboard || []);
      // Map notes from UUID-keyed to slug-keyed using resident lookup
      if (notes && (props || LIVE_PROPERTIES).length) {
        const mapped = {};
        const allRes = res || LIVE_RESIDENTS;
        for (const [uuid, noteList] of Object.entries(notes)) {
          const r = allRes.find(r => r._uuid === uuid);
          if (r) mapped[r.id] = noteList;
        }
        setAdminNotes(mapped);
      }
      // Emergency contacts arrive keyed by resident uuid; screens look them up by slug.
      if (emContacts) {
        const bySlug = {};
        const allRes = res || LIVE_RESIDENTS;
        for (const [uuid, list] of Object.entries(emContacts)) {
          const r = allRes.find(r => r._uuid === uuid);
          if (r) bySlug[r.id] = list;
        }
        setEmergencyContacts(bySlug);
      }
      setDataReady(true);
      setDataVersion(v => v + 1);
    } catch (err) {
      console.warn('Supabase load failed:', err);
      setDataReady(true);
    }
  }, []);

  // H6 fix: Removed standalone reloadData() on mount.
  // Data is loaded after auth succeeds inside loadProfile via reloadData().

  // Auto-poll threads & messages every 30s so inbound email replies appear
  // without requiring the user to reload. Only runs once authenticated.
  useEffect(() => {
    if (!profile || DESIGN_PREVIEW_ROLE) return;
    const tick = async () => {
      try {
        const [thr, msgs] = await Promise.all([fetchThreads(), fetchMessages()]);
        if (thr) setThreads(thr);
        if (msgs) setMessages(msgs);
      } catch (err) { /* silent — next tick will retry */ }
    };
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
  }, [profile]);

  // Auth: check session on mount, listen for changes
  useEffect(() => {
    const loadProfile = async (user) => {
      setAuthUser(user);
      // Try up to 3 times with a small delay — handles race condition
      // where auth.uid() isn't available in the RPC on first attempt
      for (let attempt = 0; attempt < 3; attempt++) {
        const p = await fetchProfile(user.id, user.email);
        if (p) {
          setAccessNotice("");
          setProfile(p);
          reloadData(); // Reload data now that we're authenticated
          return;
        }
        if (attempt < 2) await new Promise(r => setTimeout(r, 500));
      }
      console.warn('Profile load failed after 3 attempts for', user.email);
      setAccessNotice(user.email || "this address");
    };

    // Design preview (dev server only): ?design=admin|maintenance|resident
    // renders the app with invented data and no sign-in, so screens can be
    // reviewed locally. import.meta.env.DEV is false in the production build,
    // which drops this branch and the fixtures module entirely.
    if (import.meta.env.DEV && DESIGN_PREVIEW_ROLE) {
      import("./lib/designPreview.js").then(f => {
        PREVIEW_UNITS = f.unitsByProperty;
        LIVE_PROPERTIES = f.properties; LIVE_RESIDENTS = f.residents; LIVE_RESIDENTS_EXTENDED = f.residentsExtended;
        LIVE_RENT_LEDGER = f.rentLedger; LIVE_RENT_PAYMENTS = f.rentPayments;
        setSbProperties(f.properties); setSbResidents(f.residents); setSbResidentsExt(f.residentsExtended);
        setSbRentLedger(f.rentLedger); setMaintenance(f.maintenance); setVendors(f.vendors);
        setAllUnits(f.allUnits); setUnitInspections(f.unitInspections || []); setStaffMembers(f.staffMembers); setThreads(f.threads); setMessages(f.messages);
        setOnboardingData([]); setDataReady(true); setDataVersion(v => v + 1);
        const p = f.profiles[DESIGN_PREVIEW_ROLE] || f.profiles.admin;
        setAuthUser({ id: p.id, email: p.email });
        setProfile(p);
        setAuthLoading(false);
      });
      return;
    }

    // L2 fix: Removed getCurrentSession() — onAuthStateChange with
    // INITIAL_SESSION event handles existing sessions, avoiding double loadProfile.
    const { data: { subscription } } = onAuthStateChange(session => {
      if (session?.user) {
        loadProfile(session.user);
      } else {
        setAuthUser(null);
        setProfile(null);
        setAccessNotice("");
      }
      setAuthLoading(false);
    });
    return () => subscription.unsubscribe();
  }, []);

  // Resident context — derived from profile for logged-in residents, or from View As for admins
  const residentCtx = (() => {
    if (role !== "resident") return null;
    // Admin viewing as a specific resident
    if (actualRole === "admin" && viewAsRole === "resident" && viewAsResident) {
      const r = LIVE_RESIDENTS.find(x => x.id === viewAsResident || x._uuid === viewAsResident || x.slug === viewAsResident);
      if (r) return { id: r.id, _uuid: r._uuid, name: r.name, firstName: r.name?.split(" ")[0], unit: r.unit, propertyId: r.propertyId, email: r.email, phone: r.phone };
    }
    if (profile?.role === "resident" && profile.residentSlug) {
      return { id: profile.residentSlug, _uuid: profile.residentId, name: profile.residentName, firstName: profile.residentName?.split(" ")[0], unit: profile.unit, propertyId: profile.propertySlug };
    }
    // Resident not linked to a resident record — show minimal context
    return { id: "", name: profile?.displayName || "Resident", firstName: profile?.displayName?.split(" ")[0] || "Resident", unit: "—", propertyId: "" };
  })();

  // Note: LIVE_PROPERTIES / LIVE_RESIDENTS / LIVE_RESIDENTS_EXTENDED are module-level
  // bindings updated by the Supabase useEffect above. All components read from those.

  const themeVars = Object.fromEntries(
    Object.entries(THEMES[darkMode ? "dark" : "light"]).map(([k, v]) => [`--t-${k}`, v])
  );

  // Base mutation callbacks
  const addMaintenance = async (req) => {
    const optimistic = {
      ...req,
      id: req.id || `MR-pending-${Date.now()}`,
      status: req.status || (req.source === "staff" ? "todo" : "new"),
      source: req.source || "resident",
      submitted: req.submitted || todayPT(),
      notes: req.notes || [],
    };
    setMaintenance(prev => [optimistic, ...prev]);
    try {
      const saved = await insertMaintenanceRequest({
        unit: req.unit, category: req.category, priority: req.priority, description: req.description,
        propertySlug: req.propertyId, source: req.source, requesterName: req.requesterName,
        assignedTo: req.assignedTo, vendorId: req.vendorId, status: req.status, photos: req.photos,
      });
      if (saved?.code) setMaintenance(prev => prev.map(m => m.id === optimistic.id ? { ...optimistic, id: saved.code } : m));

      // Send email + SMS notifications to staff/admin (not for requests staff
      // create in a batch from inspection findings: they are already there)
      const propName = LIVE_PROPERTIES.find(p => p.id === req.propertyId)?.name || req.propertyId || '';
      if (!req.skipNotify) fetch('/api/notify', {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          type: 'maintenance_new',
          data: {
            requestId: saved?.code || optimistic.id,
            unit: req.unit,
            category: req.category,
            priority: req.priority,
            description: req.description,
            propertyName: propName,
            propertySlug: req.propertyId,
            residentName: req.requesterName || residentCtx?.name || '',
            source: req.source || 'resident',
          },
        }),
      }).catch(err => console.warn('Maintenance notification failed:', err));
      return true;
    } catch (err) { console.warn('Supabase insert maintenance failed:', err); return false; }
  };
  const updateMaintenance = async (id, changes) => {
    const prev = maintenance;
    setMaintenance(p => p.map(m => m.id === id ? { ...m, ...changes } : m));
    try {
      await updateMaintenanceRequest(id, changes);
    } catch (err) { setMaintenance(prev); showSuccess('Error updating request: ' + err.message); }
  };
  const addThread = async (t) => {
    setThreads(prev => [t, ...prev]);
    try { await insertThread(t); } catch (err) { console.warn('Supabase insert thread failed:', err); }
  };
  const addMessage = async (msg) => {
    setMessages(prev => [...prev, msg]);
    try { await insertMessage(msg); } catch (err) { console.warn('Supabase insert message failed:', err); }
  };
  // Archive (or restore) conversations. Returns true when saved.
  const archiveThreads = async (ids, archived) => {
    const prev = threads;
    const stamp = archived ? new Date().toISOString() : null;
    setThreads(p => p.map(t => ids.includes(t.id) ? { ...t, archivedAt: stamp } : t));
    try { await setThreadsArchived(ids, archived); return true; }
    catch (err) { setThreads(prev); showSuccess('Error: ' + (err.message || 'Could not update the conversation')); return false; }
  };
  // Permanent delete (admin). The conversation only leaves the screen once
  // the database confirms it is gone.
  const deleteThreadPermanently = async (threadId) => {
    try {
      await deleteThreadFromDb(threadId);
      setThreads(prev => prev.filter(t => t.id !== threadId));
      setMessages(prev => prev.filter(m => m.threadId !== threadId));
    } catch (err) { showSuccess('Error: ' + (err.message || 'Could not delete the conversation')); }
  };
  const updateThread = async (id, changes) => {
    const prev = threads;
    // A new message brings an archived conversation back to the inbox.
    if (changes.lastMessage !== undefined && changes.archivedAt === undefined) changes = { ...changes, archivedAt: null };
    setThreads(p => p.map(t => t.id === id ? { ...t, ...changes } : t));
    const { archivedAt: _implicit, ...dbChanges } = changes;
    try { await updateThreadDb(id, dbChanges); } catch (err) { setThreads(prev); showSuccess('Error updating thread: ' + err.message); }
  };
  const addVendor = async (v) => {
    setVendors(prev => [v, ...prev]);
    try { await insertVendor(v); } catch (err) { console.warn('Supabase insert vendor failed:', err); }
  };
  const addInspection = async (insp) => {
    setUnitInspections(prev => [insp, ...prev]);
    if (DESIGN_PREVIEW_ROLE) return insp; // invented data: nothing to save
    try {
      const saved = await insertUnitInspection(insp);
      // Replace optimistic record with the saved version (so we have the real UUID)
      if (saved) setUnitInspections(prev => prev.map(i => i.id === insp.id ? saved : i));
      return saved || insp;
    } catch (err) {
      console.error('Supabase insert inspection failed:', err);
      // Roll back the optimistic update so the row doesn't ghost-disappear later
      setUnitInspections(prev => prev.filter(i => i.id !== insp.id));
      throw new Error(err.message || 'Failed to save inspection to database');
    }
  };
  // Both throw on failure so the screen that asked can say so; only the
  // fields that were being changed are rolled back, so a slow failed save
  // cannot wipe answers typed in the meantime.
  const updateInspection = async (id, changes) => {
    const before = unitInspections.find(i => i.id === id);
    setUnitInspections(p => p.map(i => i.id === id ? { ...i, ...changes } : i));
    if (DESIGN_PREVIEW_ROLE) return;
    try { await updateUnitInspection(id, changes); }
    catch (err) {
      if (before) setUnitInspections(p => p.map(i => i.id === id ? { ...i, ...Object.fromEntries(Object.keys(changes).map(k => [k, before[k]])) } : i));
      throw err;
    }
  };
  const deleteInspection = async (id) => {
    const prev = unitInspections;
    setUnitInspections(p => p.filter(i => i.id !== id));
    if (DESIGN_PREVIEW_ROLE) return;
    try { await deleteUnitInspection(id); } catch (err) { setUnitInspections(prev); throw err; }
  };
  const updateEmergencyContacts = (residentId, contacts) => setEmergencyContacts(prev => ({ ...prev, [residentId]: contacts }));
  const addAdminNote = async (residentId, note, replace = false) => {
    if (replace) {
      // Deletion — find removed notes and delete from Supabase
      const prev = adminNotes[residentId] || [];
      const kept = Array.isArray(note) ? note : [];
      const removed = prev.filter(n => !kept.find(k => k.id === n.id));
      setAdminNotes(p => ({ ...p, [residentId]: kept }));
      for (const r of removed) {
        try { await deleteAdminNote(r.id); } catch (err) { console.warn('Delete note failed:', err); }
      }
    } else {
      // Add new note
      const resident = LIVE_RESIDENTS.find(r => r.id === residentId);
      const uuid = resident?._uuid;
      setAdminNotes(p => ({ ...p, [residentId]: [...(p[residentId] || []), note] }));
      if (uuid) {
        try {
          const saved = await insertAdminNote(uuid, note);
          // Update the note's id with the Supabase UUID
          setAdminNotes(p => ({ ...p, [residentId]: (p[residentId] || []).map(n => n.id === note.id ? { ...n, id: saved.id } : n) }));
        } catch (err) { console.warn('Insert note failed:', err); }
      }
    }
  };
  const resetAllState = async () => {
    // Re-fetch Supabase data for core tables
    try {
      const [props, res, resExt, docs, ledger, maint, vend, uInsp, rInsp, thr, msgs, compDocs, onboard, deps, rentPays] = await Promise.all([
        fetchProperties(), fetchResidents(), fetchResidentsExtended(), fetchLeaseDocsByResident(), fetchRentLedger(),
        fetchMaintenanceRequests(), fetchVendors(), fetchUnitInspections(), fetchRegInspections(), fetchThreads(), fetchMessages(),
        fetchComplianceDocs(), fetchOnboardingWorkflows(), fetchAllDeposits(), fetchRentPayments(),
      ]);
      LIVE_PROPERTIES = props || []; LIVE_RESIDENTS = res || []; LIVE_RESIDENTS_EXTENDED = resExt || {};
      LIVE_RENT_LEDGER = ledger || [];
      LIVE_REG_INSPECTIONS = rInsp || [];
      LIVE_DEPOSITS = deps || [];
      LIVE_RENT_PAYMENTS = rentPays || [];
      LIVE_COMPLIANCE_DOCS = compDocs || [];
      setSbProperties(props || []); setSbResidents(res || []); setSbResidentsExt(resExt || {}); setSbRentLedger(ledger || []); setLeaseDocs(docs || {});
      setMaintenance(maint || []);
      setVendors(vend || []);
      setUnitInspections(uInsp || []);
      setThreads(thr || []);
      setMessages(msgs || []);
      setOnboardingData(onboard || []);
    } catch (err) {
      console.warn('Reset fetch failed:', err);
      setLeaseDocs(DEFAULT_LEASE_DOCS);
    }
    // Reset non-Supabase state to mocks (only state not fetched above)
    setEmergencyContacts({}); setAdminNotes({});
    setCommPrefs(DEFAULT_COMM_PREFS); setSettings(DEFAULT_SETTINGS); setPage("dashboard");
  };

  // Notification-aware wrappers
  const pushNotif = (n) => setNotifications(prev => [n, ...prev]);
  const roleNotifs = notifications.filter(n => n.roles.includes(role)).sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  const unreadCount = roleNotifs.filter(n => new Date(n.timestamp) > new Date(notifReadAt[role])).length;
  const markAllRead = () => { setNotifReadAt(prev => ({ ...prev, [role]: new Date().toISOString() })); };

  const addMaintenanceN = (req) => {
    const saving = addMaintenance(req);
    pushNotif({ id: `N-${Date.now()}`, type: "maintenance", icon: "🔧", message: `New request: ${req.description.slice(0, 50)} (${req.unit})${req.priority === "critical" ? " — Critical" : ""}`, timestamp: new Date().toISOString(), roles: ["admin", "maintenance"] });
    // Email + SMS notifications are handled inside addMaintenance via /api/notify
    return saving; // resolves true when saved, false when not
  };
  const updateMaintenanceN = (id, changes) => {
    updateMaintenance(id, changes);
    const parts = [];
    if (changes.status) parts.push(`Status → ${changes.status}`);
    if (changes.assignedTo) parts.push(`Assigned to ${changes.assignedTo}`);
    pushNotif({ id: `N-${Date.now()}`, type: "maintenance", icon: "🔧", message: `${id} updated: ${parts.join(", ") || "notes added"}`, timestamp: new Date().toISOString(), roles: ["resident", "admin", "maintenance"].filter(r => r !== role) });
    // Email notification to resident
    const req = maintenance.find(m => m.id === id);
    if (req) {
      const resident = LIVE_RESIDENTS.find(r => r.unit === req.unit);
      if (resident?.email) {
        sendNotification('maintenance_update', {
          residentEmail: resident.email, residentName: resident.name,
          requestId: id, description: req.description,
          status: changes.status || req.status, assignedTo: changes.assignedTo || req.assignedTo,
          note: changes.notes?.length ? changes.notes[changes.notes.length - 1]?.text : null,
        });
      }
    }
  };
  const addThreadN = async (t) => {
    await addThread(t);
    pushNotif({ id: `N-${Date.now()}`, type: "message", icon: "💬", message: `New message: ${t.subject}`, timestamp: new Date().toISOString(), roles: ["resident", "admin"].filter(r => r !== role) });
    // Email + SMS notification to staff when a resident sends a new message
    if (role === "resident") {
      fetch('/api/notify', {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          type: 'message_new',
          data: { subject: t.subject, body: t.lastMessage || '', senderName: residentCtx?.name || 'Resident', senderRole: 'resident', threadId: t.id },
        }),
      }).catch(err => console.warn('Message notification failed:', err));
    }
  };
  const addMessageN = async (msg) => {
    await addMessage(msg);
    const thread = threads.find(t => t.id === msg.threadId);
    pushNotif({ id: `N-${Date.now()}`, type: "message", icon: "💬", message: `Reply in "${thread?.subject || "thread"}"`, timestamp: new Date().toISOString(), roles: ["resident", "admin"].filter(r => r !== role) });
    // Email + SMS notification to staff when a resident replies
    if (role === "resident") {
      fetch('/api/notify', {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({
          type: 'message_new',
          data: { subject: thread?.subject || 'Message', body: msg.text || '', senderName: residentCtx?.name || 'Resident', senderRole: 'resident', threadId: msg.threadId },
        }),
      }).catch(err => console.warn('Message notification failed:', err));
    }
  };
  const addVendorN = (v) => {
    addVendor(v);
    pushNotif({ id: `N-${Date.now()}`, type: "vendor", icon: "📇", message: `New vendor added: ${v.company}`, timestamp: new Date().toISOString(), roles: ["admin", "maintenance"] });
  };
  const addInspectionN = async (insp) => {
    try {
      const saved = await addInspection(insp);
      if (insp.result === "Scheduled") pushNotif({ id: `N-${Date.now()}`, type: "inspection", icon: "🔍", message: `Inspection scheduled: ${typeLabel(insp)} — ${insp.unit}`, timestamp: new Date().toISOString(), roles: ["admin", "maintenance", ...(insp.unit === (residentCtx?.unit || "") ? ["resident"] : [])] });
      return saved;
    } catch (err) {
      // Surface the actual DB error so we can tell why the insert failed
      throw err;
    }
  };
  const updateInspectionN = async (id, changes) => {
    const insp = unitInspections.find(i => i.id === id);
    await updateInspection(id, changes);
    // Announce a finished inspection once, not every saved answer along the way.
    if (changes.result && !["Scheduled", "In progress"].includes(changes.result) && insp?.result !== changes.result) {
      pushNotif({ id: `N-${Date.now()}`, type: "inspection", icon: "🔍", message: `Inspection completed: ${typeLabel(insp || {})} — ${insp?.unit || ""}`, timestamp: new Date().toISOString(), roles: ["admin", "maintenance"] });
    }
  };
  const deleteInspectionN = async (id) => {
    await deleteInspection(id);
  };

  // ── Regulatory inspections ──
  const scheduleRegInspection = async (sched) => {
    const saved = await insertRegInspection(sched);
    const fresh = await fetchRegInspections().catch(() => null);
    if (fresh) { LIVE_REG_INSPECTIONS = fresh; }
    const property = LIVE_PROPERTIES.find(p => p.id === sched.propertyId);
    pushNotif({
      id: `N-${Date.now()}`,
      type: "inspection",
      icon: "📋",
      message: `${sched.type} inspection scheduled at ${property?.name || sched.propertyId} for ${sched.date}`,
      timestamp: new Date().toISOString(),
      roles: ["admin", "maintenance", "resident"],
    });
    // Notify residents of the affected property if requested
    if (sched.notifyResidents) {
      const residents = LIVE_RESIDENTS.filter(r => r.propertyId === sched.propertyId);
      const whenStr = `${sched.date}${sched.timeWindow ? ` · ${sched.timeWindow}` : ""}`;
      const subject = `Notice: ${sched.type} Inspection at ${property?.name || "your building"} on ${whenStr}`;
      const body =
        `<p>Hello,</p>` +
        `<p>This is a notice that a <strong>${sched.type}</strong> inspection by <strong>${sched.authority || sched.type}</strong> ` +
        `has been scheduled at <strong>${property?.name || "your building"}</strong> on <strong>${sched.date}</strong>` +
        `${sched.timeWindow ? ` between <strong>${sched.timeWindow}</strong>` : ""}.</p>` +
        `<p>Please ensure access to your unit as needed. Reach out to BCLT management with any questions.</p>`;
      const smsText = `BCLT: ${sched.type} inspection (${sched.authority || sched.type}) at ${property?.name || "your building"} on ${whenStr}.`;
      for (const r of residents) {
        if (r.email) sendNotification("custom", { to: r.email, subject, body }).catch(err => console.warn(`Reg notify email ${r.email} failed:`, err));
        if (r.phone) sendSMS(r.phone, smsText).catch(err => console.warn(`Reg notify SMS ${r.phone} failed:`, err));
      }
    }
    return saved;
  };
  const updateRegInspectionN = async (code, changes) => {
    await updateRegInspection(code, changes);
    const fresh = await fetchRegInspections().catch(() => null);
    if (fresh) { LIVE_REG_INSPECTIONS = fresh; setDataVersion(v => v + 1); }
  };
  const deleteRegInspectionN = async (code) => {
    await deleteRegInspection(code);
    const fresh = await fetchRegInspections().catch(() => null);
    if (fresh) { LIVE_REG_INSPECTIONS = fresh; setDataVersion(v => v + 1); }
  };

  const nav = NAV[role] || [];

  // Local t() for App-level UI (sidebar, header). Children inside the
  // I18nProvider use useI18n() instead. Both share the same active language.
  const appLang = role === "resident" ? (commPrefs.language || "en") : "en";
  const tApp = (key, params) => {
    const dict = TRANSLATIONS[appLang] || TRANSLATIONS.en;
    let str = (dict[key] !== undefined ? dict[key] : TRANSLATIONS.en[key]);
    if (str === undefined) return key;
    if (!params) return str;
    return str.replace(/\{(\w+)\}/g, (_, k) => (params[k] !== undefined ? params[k] : `{${k}}`));
  };
  // Resident nav labels are translated via item.id → translation key
  const RESIDENT_NAV_KEYS = {
    dashboard: "nav_dashboard",
    maintenance: "nav_maintenance",
    rent: "nav_rent",
    messages: "nav_messages",
    recert: "nav_recert",
    unit: "nav_unit",
    inspections: "nav_inspections",
    profile: "nav_profile",
  };
  const labelFor = (item) => {
    if (role !== "resident") return item.label;
    const key = RESIDENT_NAV_KEYS[item.id];
    return key ? tApp(key) : item.label;
  };

  const navBadges = {};
  if (role === "admin") {
    navBadges.maintenance = maintenance.filter(m => MAINT_AWAITING(m)).length;
    navBadges.communications = threads.filter(t => t.unread > 0 && !t.archivedAt).length;
  } else if (role === "maintenance") {
    navBadges["work-orders"] = maintenance.filter(m => !m.assignedTo).length;
    navBadges.messages = threads.filter(t => t.unread > 0 && (t.type === "broadcast" || t.subject.toLowerCase().includes("maintenance"))).length;
  } else {
    navBadges.messages = threads.filter(t => t.unread > 0 && (t.participants.includes(residentCtx?.id || "") || t.type === "broadcast")).length;
  }

  const handleNav = (id) => {
    setPage(id);
    if (mobile) setSidebarOpen(false);
  };

  const selectProperty = useCallback((propId, targetPage, residentSlug) => {
    setSelectedProperty(propId);
    setPage(targetPage || "residents");
    if (residentSlug) setPendingResidentView(residentSlug);
    if (mobile) setSidebarOpen(false);
  }, [mobile]);

  const searchGroups = buildSearchResults(searchQuery, role, maintenance, threads, vendors, unitInspections);
  const handleSearchNav = (pageId) => {
    setPage(pageId);
    setSearchQuery("");
    setShowSearch(false);
    if (mobile) setSidebarOpen(false);
  };

  const renderPage = () => {
    if (role === "resident") {
      const rc = residentCtx;
      const myMaint = (!rc?.id && (!rc?.unit || rc.unit === "—"))
        ? [] // Unlinked resident — no maintenance to show
        : maintenance.filter(m => {
          // Match by resident slug first (most reliable), then by unit + property
          if (rc?.id && m.residentSlug && m.residentSlug === rc.id) return true;
          // Fall back to unit match scoped to same property
          if (rc?.unit && rc.unit !== "—" && m.unit === rc.unit) {
            if (rc.propertyId && m.propertyId) return m.propertyId === rc.propertyId;
            return true;
          }
          return false;
        });
      const myThreads = threads.filter(t => threadVisibleToResident(t, rc?.id));
      switch (page) {
        case "dashboard": return <ResidentDashboard mobile={mobile} maintenance={myMaint} threads={myThreads} messages={messages} unitInspections={unitInspections} notifications={roleNotifs} rc={rc} onNavigate={handleNav} />;
        case "maintenance": return <ResidentMaintenance mobile={mobile} maintenance={myMaint} onSubmit={addMaintenanceN} onUpdate={updateMaintenanceN} rc={rc} />;
        case "rent": return <RentPayments mobile={mobile} rc={rc} />;
        case "recert": return <IncomeCertification role="resident" mobile={mobile} selectedProperty={selectedProperty} rc={rc} pushNotif={pushNotif} />;
        case "unit": return <UnitDetails leaseDocs={leaseDocs} setLeaseDocs={setLeaseDocs} mobile={mobile} rc={rc} />;
        case "inspections": return <Inspections role="resident" mobile={mobile} unitInspections={unitInspections} rc={rc} allUnits={allUnits} savedChecklists={savedChecklists} />;
        case "profile": return <ResidentProfile mobile={mobile} commPrefs={commPrefs} setCommPrefs={setCommPrefs} emergencyContacts={emergencyContacts} onUpdateEmergencyContacts={updateEmergencyContacts} rc={rc} />;
        case "messages": return <Communications role="resident" commPrefs={commPrefs} setCommPrefs={setCommPrefs} mobile={mobile} threads={myThreads} messages={messages} onAddThread={addThreadN} onAddMessage={addMessageN} onUpdateThread={updateThread} rc={rc} />;
        default: return <ResidentDashboard mobile={mobile} maintenance={maintenance} threads={threads} messages={messages} unitInspections={unitInspections} notifications={roleNotifs} rc={rc} onNavigate={handleNav} />;
      }
    }
    if (role === "admin") {
      const sp = selectedProperty;
      const fMaint = filterByProperty(maintenance, sp);
      const fInsp = filterByProperty(unitInspections, sp);
      switch (page) {
        case "dashboard": return mobile
          ? <AdminMobileHome maintenance={fMaint} threads={threads.filter(t => !t.archivedAt)} selectedProperty={sp} onOpenMaintenance={(id) => { setPendingMaintenanceId(id); setPage("maintenance"); }} onOpenThread={(id) => { setPendingThreadId(id); setPage("communications"); }} onNavigateTo={setPage} />
          : <AdminDashboard mobile={mobile} maintenance={fMaint} vendors={vendors} notifications={roleNotifs} selectedProperty={sp} onSelectProperty={selectProperty} onOpenMaintenance={(id) => { setPendingMaintenanceId(id); setPage("maintenance"); }} onNavigateTo={setPage} />;
        case "import": return <ImportResidents mobile={mobile} T={T} s={s} onDone={reloadData} onBack={() => setPage("residents")} preview={!!DESIGN_PREVIEW_ROLE} />;
        case "rent-increase": return <RentIncrease mobile={mobile} T={T} s={s} residents={LIVE_RESIDENTS} residentsExtended={LIVE_RESIDENTS_EXTENDED} properties={LIVE_PROPERTIES} onDone={reloadData} onBack={() => setPage("financial")} />;
        case "residents": return <AdminResidents onOpenImport={() => setPage("import")} mobile={mobile} maintenance={fMaint} threads={threads} emergencyContacts={emergencyContacts} adminNotes={adminNotes} onAddAdminNote={addAdminNote} selectedProperty={sp} onDataChanged={reloadData} leaseDocs={leaseDocs} sbRentLedger={sbRentLedger} pendingResidentView={pendingResidentView} onClearPendingResident={() => setPendingResidentView(null)} onAddThread={addThreadN} onAddMessage={addMessageN} onResidentAdded={async () => {
          try { const [res, resExt] = await Promise.all([fetchResidents(), fetchResidentsExtended()]); LIVE_RESIDENTS = res; LIVE_RESIDENTS_EXTENDED = resExt; setSbResidents(res); setSbResidentsExt(resExt); } catch(e) { console.warn(e); }
        }} />;
        case "onboarding": return <OnboardingChecklist mobile={mobile} selectedProperty={sp} initialRecords={onboardingData} />;
        case "documents": return <AdminDocuments leaseDocs={leaseDocs} setLeaseDocs={setLeaseDocs} mobile={mobile} selectedProperty={sp} />;
        case "maintenance": return <AdminMaintenance mobile={mobile} maintenance={fMaint} onUpdate={updateMaintenanceN} onAdd={addMaintenanceN} staffMembers={staffMembers} vendors={vendors} profile={profile} pendingOpenId={pendingMaintenanceId} onClearPendingOpen={() => setPendingMaintenanceId(null)} />;
        case "recert": return <IncomeCertification role="admin" mobile={mobile} selectedProperty={sp} />;
        case "inspections": return <Inspections role="admin" mobile={mobile} unitInspections={fInsp} onSchedule={addInspectionN} onUpdate={updateInspectionN} onDelete={deleteInspectionN} selectedProperty={sp} allUnits={allUnits} savedChecklists={savedChecklists} staffMembers={staffMembers} onScheduleReg={scheduleRegInspection} onUpdateReg={updateRegInspectionN} onDeleteReg={deleteRegInspectionN} onCreateRequest={addMaintenanceN} staffName={profile?.displayName || ""} />;
        case "property": return <PropertyDetails leaseDocs={leaseDocs} setLeaseDocs={setLeaseDocs} mobile={mobile} selectedProperty={sp} onSelectProperty={selectProperty} onDataRefresh={reloadData} settings={settings} maintenance={fMaint} unitInspections={fInsp} threads={threads} setPage={setPage} onOpenMaintenance={(id) => { setPendingMaintenanceId(id); setPage("maintenance"); }} />;
        case "vendors": return <Vendors role="admin" mobile={mobile} vendors={vendors} onAddVendor={addVendorN} onUpdateVendor={(id, changes) => { updateVendor(id, changes).then(() => reloadData()).catch(err => console.warn(err)); setVendors(prev => prev.map(v => v.id === id ? { ...v, ...changes } : v)); }} />;
        case "communications": return <Communications role="admin" pendingOpenId={pendingThreadId} onClearPendingOpen={() => setPendingThreadId(null)} commPrefs={commPrefs} setCommPrefs={setCommPrefs} mobile={mobile} threads={threads} messages={messages} staffMembers={staffMembers} vendors={vendors} onAddThread={addThreadN} onAddMessage={addMessageN} onUpdateThread={updateThread} onDeleteThread={deleteThreadPermanently} onArchiveThreads={archiveThreads} />;
        case "financial": return <FinancialOverview mobile={mobile} selectedProperty={sp} onSelectProperty={selectProperty} onNavigateTo={setPage} />;
        case "reports": return <AdminReports mobile={mobile} maintenance={fMaint} vendors={vendors} unitInspections={fInsp} selectedProperty={sp} />;
        case "calendar": return <CalendarView mobile={mobile} maintenance={fMaint} vendors={vendors} unitInspections={fInsp} onNavigate={setPage} threads={threads} />;
        case "settings": return <AdminSettings mobile={mobile} settings={settings} setSettings={setSettings} darkMode={darkMode} setDarkMode={setDarkMode} maintenance={maintenance} vendors={vendors} unitInspections={unitInspections} onReset={resetAllState} staffMembers={staffMembers} allUnits={allUnits} onDataChanged={reloadData} />;
        default: return <AdminDashboard mobile={mobile} maintenance={fMaint} vendors={vendors} notifications={roleNotifs} selectedProperty={sp} onOpenMaintenance={(id) => { setPendingMaintenanceId(id); setPage("maintenance"); }} onNavigateTo={setPage} />;
      }
    }
    if (role === "maintenance") {
      switch (page) {
        case "dashboard": return <MaintenanceDashboard mobile={mobile} maintenance={maintenance} notifications={roleNotifs} profile={profile} staffMembers={staffMembers} threads={threads} onOpenWorkOrder={(id) => { setPendingMaintenanceId(id); setPage("work-orders"); }} onOpenMessages={() => setPage("messages")} onNavigateTo={setPage} />;
        case "work-orders": return <WorkOrders mobile={mobile} maintenance={maintenance} onUpdate={updateMaintenanceN} onAdd={addMaintenanceN} profile={profile} vendors={vendors} staffMembers={staffMembers} pendingOpenId={pendingMaintenanceId} onClearPendingOpen={() => setPendingMaintenanceId(null)} />;
        case "inspections": return <Inspections role="maintenance" mobile={mobile} unitInspections={unitInspections} onSchedule={addInspectionN} onUpdate={updateInspectionN} allUnits={allUnits} savedChecklists={savedChecklists} staffMembers={staffMembers} onUpdateReg={updateRegInspectionN} onCreateRequest={addMaintenanceN} staffName={profile?.displayName || ""} />;
        case "vendors": return <Vendors role="maintenance" mobile={mobile} vendors={vendors} onAddVendor={addVendorN} onUpdateVendor={(id, changes) => { updateVendor(id, changes).then(() => reloadData()).catch(err => console.warn(err)); setVendors(prev => prev.map(v => v.id === id ? { ...v, ...changes } : v)); }} />;
        case "messages": return <Communications role="maintenance" commPrefs={commPrefs} setCommPrefs={setCommPrefs} mobile={mobile} threads={threads} messages={messages} staffMembers={staffMembers} vendors={vendors} onAddThread={addThreadN} onAddMessage={addMessageN} onUpdateThread={updateThread} onArchiveThreads={archiveThreads} />;
        case "schedule": return <CalendarView mobile={mobile} maintenance={maintenance} vendors={vendors} unitInspections={unitInspections} onNavigate={setPage} threads={threads} />;
        case "profile": return <MaintenanceProfile mobile={mobile} profile={profile} staffMembers={staffMembers} />;
        case "maintenance": return <WorkOrders mobile={mobile} maintenance={maintenance} onUpdate={updateMaintenanceN} onAdd={addMaintenanceN} profile={profile} vendors={vendors} staffMembers={staffMembers} pendingOpenId={pendingMaintenanceId} onClearPendingOpen={() => setPendingMaintenanceId(null)} />;
        default: return <MaintenanceDashboard mobile={mobile} maintenance={maintenance} notifications={roleNotifs} profile={profile} staffMembers={staffMembers} threads={threads} onOpenWorkOrder={(id) => { setPendingMaintenanceId(id); setPage("work-orders"); }} onOpenMessages={() => setPage("messages")} onNavigateTo={setPage} />;
      }
    }
    return <ResidentDashboard mobile={mobile} maintenance={maintenance} threads={threads} messages={messages} unitInspections={unitInspections} notifications={roleNotifs} onNavigate={handleNav} />;
  };

  const sidebarContent = (
    <>
      <div style={{ padding: "20px 14px 18px 20px", borderBottom: `1px solid ${T.border}` }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 9, fontSize: 17, fontWeight: 600, color: T.text, letterSpacing: "-0.02em" }}><span style={{ width: 26, height: 26, borderRadius: 7, background: T.accent, color: T.white, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="home" size={15} strokeWidth={2.2} /></span>HomeBase</div>
          <div style={{ display: "flex", alignItems: "center", gap: 2 }}>
            <button onClick={() => setDarkMode(d => !d)} style={{ background: "none", border: "none", cursor: "pointer", padding: 6, color: T.muted, display: "flex" }} title={darkMode ? "Light mode" : "Dark mode"}><Icon name={darkMode ? "sun" : "moon"} size={19} /></button>
            <NotificationBell count={unreadCount} onClick={() => setShowNotifPanel(!showNotifPanel)} mobile={mobile} />
            {mobile && <button onClick={() => setSidebarOpen(false)} style={{ background: "none", border: "none", color: T.muted, cursor: "pointer", padding: 6, display: "flex" }} title="Close menu"><Icon name="close" size={22} /></button>}
          </div>
        </div>
        <div style={{ fontSize: 13, color: T.muted, marginTop: 6 }}>Bolinas Community Land Trust</div>
      </div>
      {/* View As switcher — only visible to actual admins */}
      {actualRole === "admin" && (
        <div style={{ padding: "10px 12px 0" }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: T.dim, padding: "0 8px", marginBottom: 7 }}>View As</div>
          <div style={{ display: "flex", gap: 4, marginBottom: 6 }}>
            {[["admin", "Admin"], ["maintenance", "Maint"], ["resident", "Resident"]].map(([k, label]) => {
              const active = (k === "admin" && !viewAsRole) || viewAsRole === k;
              return (
                <button key={k} onClick={() => { setViewAsRole(k === "admin" ? null : k); if (k !== "resident") setViewAsResident(null); setPage("dashboard"); }} style={{
                  flex: 1, padding: "6px 4px", fontSize: 13, fontWeight: 600, borderRadius: T.radiusSm, cursor: "pointer",
                  background: active ? T.accent : T.bg, color: active ? "#fff" : T.text, border: `1px solid ${active ? T.accent : T.border}`,
                }}>{label}</button>
              );
            })}
          </div>
          {viewAsRole === "resident" && (
            <select value={viewAsResident || ""} onChange={e => setViewAsResident(e.target.value || null)} style={{ ...s.select, width: "100%", fontSize: 13, marginBottom: 6 }}>
              <option value="">Pick a resident…</option>
              {LIVE_RESIDENTS.filter(r => (r.status || "active") !== "inactive").map(r => <option key={r.id} value={r.id}>{r.name} — {r.unit}</option>)}
            </select>
          )}
        </div>
      )}
      {role === "admin" && (
        <div style={{ padding: "10px 12px 0" }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: T.dim, padding: "0 8px", marginBottom: 7 }}>Property</div>
          <PropertySelector value={selectedProperty} onChange={setSelectedProperty} mobile={mobile} properties={sbProperties} />
        </div>
      )}
      <div style={{ padding: "10px 12px 0", position: "relative" }}>
        <div style={{ position: "relative" }}>
          <span style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: T.dim, pointerEvents: "none" }}><Icon name="search" size={17} /></span>
          <input
            type="text" placeholder="Search..." value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            onFocus={() => setShowSearch(true)}
            style={{ ...s.input, paddingLeft: 36, fontSize: 14, background: T.bg, minHeight: mobile ? 44 : undefined }}
          />
          {searchQuery && <button onClick={() => { setSearchQuery(""); setShowSearch(false); }} style={{ position: "absolute", right: 8, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", fontSize: 14, color: T.muted, cursor: "pointer", padding: 2 }}>✕</button>}
        </div>
        {showSearch && searchQuery.trim().length >= 2 && (
          <div style={mobile ? { background: T.surface, border: `1px solid ${T.border}`, borderRadius: T.radiusSm, marginTop: 6 } : { position: "absolute", left: 12, right: 12, top: "100%", background: T.surface, border: `1px solid ${T.border}`, borderRadius: T.radiusSm, boxShadow: "0 8px 24px rgba(0,0,0,0.12)", zIndex: 100, marginTop: 4 }}>
            <SearchResults groups={searchGroups} onSelect={handleSearchNav} mobile={mobile} />
          </div>
        )}
      </div>
      <div style={{ padding: "20px 12px", flex: 1 }}>
        {/* Resident-only language toggle */}
        {role === "resident" && (
          <div style={{ display: "flex", gap: 4, marginBottom: 14, padding: "0 6px" }}>
            <button onClick={() => setCommPrefs(prev => ({ ...prev, language: "en" }))} style={{
              flex: 1, padding: "6px 10px", fontSize: 13, fontWeight: 600,
              background: (commPrefs.language || "en") === "en" ? T.accent : "transparent",
              color: (commPrefs.language || "en") === "en" ? T.white : T.muted,
              border: `1px solid ${(commPrefs.language || "en") === "en" ? T.accent : T.border}`,
              borderRadius: T.radiusSm, cursor: "pointer",
            }}>EN</button>
            <button onClick={() => setCommPrefs(prev => ({ ...prev, language: "es" }))} style={{
              flex: 1, padding: "6px 10px", fontSize: 13, fontWeight: 600,
              background: commPrefs.language === "es" ? T.accent : "transparent",
              color: commPrefs.language === "es" ? T.white : T.muted,
              border: `1px solid ${commPrefs.language === "es" ? T.accent : T.border}`,
              borderRadius: T.radiusSm, cursor: "pointer",
            }}>ES</button>
          </div>
        )}
        {nav.map(item => (
          <button key={item.id} onClick={() => handleNav(item.id)} style={{
            display: "flex", alignItems: "center", gap: 10, width: "100%", textAlign: "left",
            padding: mobile ? "12px 12px" : "10px 12px", marginBottom: 3, borderRadius: T.radiusSm,
            background: page === item.id ? T.surface : "transparent",
            boxShadow: page === item.id ? `0 0 0 1px ${T.border}` : "none",
            color: page === item.id ? T.text : T.muted,
            border: "none", cursor: "pointer", fontFamily: "inherit", fontSize: 14.5,
            fontWeight: page === item.id ? 600 : 500,
            minHeight: mobile ? 48 : undefined,
          }}>
            <span style={{ color: page === item.id ? T.accent : "inherit", display: "flex" }}><Icon name={NAV_ICONS[item.id]} size={mobile ? 20 : 18} strokeWidth={page === item.id ? 2 : 1.75} /></span>
            <span style={{ flex: 1 }}>{labelFor(item)}</span>
            {navBadges[item.id] > 0 && <span style={{ minWidth: 20, height: 20, borderRadius: 10, background: T.danger, color: T.white, fontSize: 13, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 5px" }}>{navBadges[item.id]}</span>}
          </button>
        ))}
      </div>
      <div style={{ padding: "16px 16px 16px 20px", borderTop: `1px solid ${T.border}`, display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ width: 36, height: 36, flexShrink: 0, borderRadius: "50%", background: T.accent, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 13, color: T.white }}>
          {(profile?.displayName || profile?.email || "?").slice(0, 2).toUpperCase()}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{profile?.displayName || profile?.email?.split("@")[0] || "User"}</div>
          <div style={{ fontSize: 13, color: T.muted }}>{profile?.role === "resident" ? `Unit ${profile.unit}` : profile?.role === "admin" ? "Management" : "Maintenance"}</div>
        </div>
        <button onClick={() => signOut()} style={{ ...s.btn("ghost"), fontSize: 13, padding: "5px 10px", whiteSpace: "nowrap", flexShrink: 0 }}>Sign Out</button>
      </div>
    </>
  );

  // Public maintenance request form (no auth required)
  const urlParams = new URLSearchParams(window.location.search);
  const publicMaintUnit = urlParams.get("maintenance");
  if (publicMaintUnit) {
    return <PublicMaintenanceForm unitId={publicMaintUnit} propertySlug={urlParams.get("p") || ""} mobile={mobile} themeVars={themeVars} />;
  }

  // Auth gate
  if (authLoading) return <div style={{ ...s.page, ...themeVars, display: "flex", alignItems: "center", justifyContent: "center", minHeight: "100vh" }}><div style={{ color: T.muted, fontSize: 14 }}>Loading...</div></div>;
  if (!authUser || !profile) return <div style={themeVars}><LoginPage accessNotice={accessNotice} /></div>;

  // Resident-only Spanish. Admin/maint always see English regardless
  // of any residents.preferred_language stored on the resident record.
  const i18nLang = role === "resident" ? (commPrefs.language || "en") : "en";

  return (
    <I18nProvider initialLang={i18nLang}>
    <div style={{ ...s.page, ...themeVars, display: "flex", flexDirection: mobile ? "column" : "row" }}>
      {/* MOBILE TOP BAR */}
      {mobile && (
        <div data-print-hide style={{ position: "sticky", top: 0, zIndex: 900, background: T.surface, borderBottom: `1px solid ${T.border}`, display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0 16px", height: 56, flexShrink: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 600, color: T.text, fontSize: 17, letterSpacing: "-0.02em" }}><span style={{ width: 26, height: 26, borderRadius: 7, background: T.accent, color: T.white, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon name="home" size={15} strokeWidth={2.2} /></span>HomeBase</div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button onClick={() => setDarkMode(d => !d)} style={{ background: "none", border: "none", cursor: "pointer", padding: 4, color: T.muted, minHeight: 44, minWidth: 44, display: "flex", alignItems: "center", justifyContent: "center" }} title={darkMode ? "Light mode" : "Dark mode"}><Icon name={darkMode ? "sun" : "moon"} size={22} /></button>
            <NotificationBell count={unreadCount} onClick={() => setShowNotifPanel(!showNotifPanel)} mobile={mobile} />
            <div style={{ width: 32, height: 32, borderRadius: "50%", background: T.accent, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700, fontSize: 13, color: T.white }}>
              {(profile?.displayName || profile?.email || "?").slice(0, 2).toUpperCase()}
            </div>
          </div>
        </div>
      )}
      {/* SIDEBAR — desktop: static, mobile: overlay */}
      {mobile ? (
        sidebarOpen && (
          <>
            <div onClick={() => setSidebarOpen(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.4)", zIndex: 1140 }} />
            <div data-print-hide style={{ position: "fixed", top: 0, left: 0, bottom: 0, width: 280, maxWidth: "88vw", background: T.surface, zIndex: 1150, display: "flex", flexDirection: "column", overflowY: "auto", WebkitOverflowScrolling: "touch", overscrollBehavior: "contain", paddingBottom: "env(safe-area-inset-bottom, 0px)", boxShadow: "4px 0 20px rgba(0,0,0,0.15)" }}>
              {sidebarContent}
            </div>
          </>
        )
      ) : (
        <div data-print-hide style={s.sidebar}>
          {sidebarContent}
        </div>
      )}
      {/* NOTIFICATION PANEL */}
      {showNotifPanel && (
        <>
          <div onClick={() => setShowNotifPanel(false)} style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.2)", zIndex: 1100 }} />
          <div data-print-hide style={{ position: "fixed", top: mobile ? 56 : 0, right: 0, width: mobile ? "100%" : 380, maxWidth: "100%", height: mobile ? "calc(100vh - 56px)" : "100vh", background: T.surface, zIndex: 1200, boxShadow: "-4px 0 20px rgba(0,0,0,0.1)", display: "flex", flexDirection: "column" }}>
            <div style={{ padding: "16px 20px", borderBottom: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontWeight: 700, fontSize: 16 }}>Notifications</span>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                {unreadCount > 0 && <button onClick={markAllRead} style={{ ...s.btn("ghost"), fontSize: 13, padding: "4px 10px" }}>Mark all read</button>}
                <button onClick={() => setShowNotifPanel(false)} style={{ background: "none", border: "none", fontSize: 20, color: T.muted, cursor: "pointer", padding: 4 }}>✕</button>
              </div>
            </div>
            <div style={{ flex: 1, overflowY: "auto" }}>
              {roleNotifs.length === 0 ? (
                <div style={{ padding: 40, textAlign: "center", color: T.dim }}>No notifications</div>
              ) : roleNotifs.map(n => (
                <div key={n.id} style={{ padding: "12px 20px", borderBottom: `1px solid ${T.borderLight}`, display: "flex", gap: 12, background: new Date(n.timestamp) > new Date(notifReadAt[role]) ? T.accentDim : "transparent" }}>
                  <span style={{ width: 28, color: T.muted, flexShrink: 0, marginTop: 2 }}><EmojiIcon emoji={n.icon} size={19} /></span>
                  <div>
                    <div style={{ fontSize: 13, lineHeight: 1.4 }}>{n.message}</div>
                    <div style={{ fontSize: 13, color: T.dim, marginTop: 4 }}>{timeAgo(n.timestamp)}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
      {/* MAIN CONTENT */}
      <div ref={mainRef} style={{ ...s.main, padding: mobile ? 16 : "36px 48px", paddingBottom: mobile ? 100 : 48 }}>
        <div style={{ maxWidth: 1280, margin: "0 auto" }}>
          <SuccessMessage message={appNotice} />
          {renderPage()}
        </div>
      </div>
      {/* MOBILE BOTTOM TAB BAR */}
      {mobile && <MobileTabBar role={role} activePage={page} onNavigate={handleNav} navBadges={navBadges} onMoreClick={() => setSidebarOpen(true)} />}
    </div>
    </I18nProvider>
  );
}
