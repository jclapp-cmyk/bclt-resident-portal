// Shared caller authentication for the serverless functions.
// The underscore folder keeps Vercel from deploying this as its own function.
import crypto from 'node:crypto';

export const STAFF_ROLES = ['admin', 'maintenance', 'property_manager', 'manager'];
export const ADMIN_ROLES = ['admin', 'property_manager'];

export function supabaseEnv() {
  return {
    supabaseUrl: (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim(),
    serviceKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.Supabase_service_role_key || '').trim(),
  };
}

export const isStaff = (caller) => STAFF_ROLES.includes(caller?.role);
export const isAdmin = (caller) => ADMIN_ROLES.includes(caller?.role);

// Resolve the signed-in user behind a request from its Supabase access token.
// Returns { status, error } on failure, or { caller } where caller is
// { userId, email, role, residentId }.
export async function getCaller(req) {
  const { supabaseUrl, serviceKey } = supabaseEnv();
  if (!supabaseUrl || !serviceKey) return { status: 500, error: 'Server not configured' };

  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return { status: 401, error: 'Sign in required' };

  let user;
  try {
    const resp = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) return { status: 401, error: 'Session expired — sign in again' };
    user = await resp.json();
  } catch {
    return { status: 502, error: 'Could not verify session' };
  }
  if (!user?.id) return { status: 401, error: 'Session expired — sign in again' };

  let profile;
  try {
    const resp = await fetch(
      `${supabaseUrl}/rest/v1/user_profiles?id=eq.${encodeURIComponent(user.id)}&select=role,resident_id&limit=1`,
      { headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` } }
    );
    const rows = resp.ok ? await resp.json() : [];
    profile = Array.isArray(rows) ? rows[0] : null;
  } catch {
    return { status: 502, error: 'Could not load profile' };
  }
  if (!profile?.role) return { status: 403, error: 'No portal access' };

  return {
    caller: {
      userId: user.id,
      email: (user.email || '').toLowerCase(),
      role: profile.role,
      residentId: profile.resident_id || null,
    },
  };
}

// Sends the error response itself and returns null when the caller is not
// allowed; otherwise returns the caller.
export async function requireUser(req, res, roles) {
  const result = await getCaller(req);
  if (!result.caller) {
    res.status(result.status).json({ error: result.error });
    return null;
  }
  if (roles && !roles.includes(result.caller.role)) {
    res.status(403).json({ error: 'Not allowed' });
    return null;
  }
  return result.caller;
}

// Service-role read from the REST API. Returns an array (empty on failure).
export async function serviceSelect(pathAndQuery) {
  const { supabaseUrl, serviceKey } = supabaseEnv();
  try {
    const resp = await fetch(`${supabaseUrl}/rest/v1/${pathAndQuery}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    });
    if (!resp.ok) return [];
    const rows = await resp.json();
    return Array.isArray(rows) ? rows : [];
  } catch {
    return [];
  }
}

export function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function esc(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export const last10 = (phone) => String(phone || '').replace(/\D/g, '').slice(-10);
