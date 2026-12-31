export type AppRole = 'admin' | 'sales' | 'store' | 'technician';

export const APP_ROLES: readonly AppRole[] = ['admin', 'sales', 'store', 'technician'];

export const ROLE_LABELS: Record<AppRole, string> = {
  admin: 'Admin',
  sales: 'Sales',
  store: 'Store',
  technician: 'Technician',
};

export interface UserProfile {
  id: string;
  company_id: string;
  email: string;
  full_name: string;
  role: AppRole;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CompanyRecord {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface StaffInvitation {
  id: string;
  company_id: string;
  email: string;
  full_name: string;
  role: AppRole;
  invited_by: string | null;
  status: 'pending' | 'accepted' | 'revoked';
  created_at: string;
  updated_at: string;
}

export interface ActivityLogEntry {
  id: string;
  company_id: string;
  user_id: string | null;
  user_email: string;
  user_name: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

/** Routes strictly restricted to company admins. */
export const ADMIN_ONLY_PREFIXES = [
  '/hrms',
  '/reports',
  '/price-lists',
  '/settings',
  '/team',
  '/activity-log',
] as const;

const ROLE_ROUTE_ALLOWLIST: Record<AppRole, readonly string[]> = {
  admin: ['*'],
  sales: ['/home', '/dashboard', '/recent-updates', '/customers', '/leads', '/new', '/quotes', '/orders', '/payments'],
  store: ['/home', '/dashboard', '/recent-updates', '/orders', '/inventory', '/dispatch'],
  technician: ['/home', '/dashboard', '/recent-updates', '/complaints'],
};

/** Checks whether a role may access a pathname. */
export function canAccessRoute(role: AppRole | null | undefined, pathname: string): boolean {
  if (!role) return false;
  const clean = pathname.split('?')[0].split('#')[0] || '/';
  if (role === 'admin') return true;
  if (ADMIN_ONLY_PREFIXES.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`))) {
    return false;
  }
  const allowed = ROLE_ROUTE_ALLOWLIST[role] ?? [];
  return allowed.some((prefix) => clean === prefix || clean.startsWith(`${prefix}/`));
}

export function isAdminRole(role: AppRole | null | undefined): boolean {
  return role === 'admin';
}

/** Returns true when a Supabase session JWT expiry timestamp has passed. */
export function isSessionExpired(
  session: { expires_at?: number } | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!session) return false;
  if (typeof session.expires_at !== 'number' || !Number.isFinite(session.expires_at)) return false;
  return session.expires_at * 1000 <= nowMs;
}

/** Validates password strength for reset/update flows (min 8 chars). */
export function validatePassword(raw: unknown, label = 'Password'): { ok: boolean; value: string; error?: string } {
  const str = String(raw ?? '');
  if (!str) return { ok: false, value: '', error: `${label} is required` };
  if (str.length < 8) return { ok: false, value: str, error: `${label} must be at least 8 characters` };
  if (str.length > 128) return { ok: false, value: str, error: `${label} must be 128 characters or fewer` };
  return { ok: true, value: str };
}

/** Validates that a password confirmation matches the chosen password. */
export function validatePasswordMatch(password: string, confirm: string): string | undefined {
  return confirm !== password ? 'Passwords do not match' : undefined;
}

/** Returns true when a Supabase auth redirect URL is for an invitation flow. */
export function isInviteAuthLink(search: string, hash: string): boolean {
  const cleanSearch = search.startsWith('?') ? search.slice(1) : search;
  const cleanHash = hash.startsWith('#') ? hash.slice(1) : hash;
  for (const part of [cleanSearch, cleanHash]) {
    if (!part) continue;
    const params = new URLSearchParams(part);
    if (params.get('type')?.toLowerCase() === 'invite') return true;
  }
  return false;
}

/** Returns true when a Supabase auth redirect URL carries an error (e.g. expired invite/reset link). */
export function isAuthLinkError(search: string, hash: string): boolean {
  const cleanSearch = search.startsWith('?') ? search.slice(1) : search;
  const cleanHash = hash.startsWith('#') ? hash.slice(1) : hash;
  for (const part of [cleanSearch, cleanHash]) {
    if (!part) continue;
    const params = new URLSearchParams(part);
    if (params.get('error') || params.get('error_code')) return true;
  }
  return false;
}

/** Sanitizes post-login redirect paths to prevent open redirects or auth-page loops. */
export function safeRedirectPath(raw: unknown, fallback = '/dashboard'): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return fallback;
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('/login') ||
    lower.startsWith('/forgot-password') ||
    lower.startsWith('/reset-password') ||
    lower.startsWith('/accept-invite')
  ) {
    return fallback;
  }
  return trimmed;
}
