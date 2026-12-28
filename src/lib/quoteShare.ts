import type { CompanyProfile, QuoteShareLink } from '../types';

export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;

/** Generates a cryptographically random, URL-safe 256-bit share token (43 chars). */
export function generateShareToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Checks that a share token matches the strict URL-safe format. */
export function isValidShareToken(token: unknown): token is string {
  return typeof token === 'string' && SHARE_TOKEN_RE.test(token.trim());
}

/** Builds the customer-facing share URL (`/q/<token>`). */
export function buildShareUrl(token: string, origin: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/q/${encodeURIComponent(token.trim())}`;
}

/** Extracts ONLY public company header fields (no staff data or internal counters). */
export function buildCompanyShareSnapshot(profile: CompanyProfile): {
  name: string;
  address: string;
  phone: string;
  email: string;
  gstin: string;
  logo: string;
  terms: string;
  bankDetails: string;
} {
  return {
    name: (profile.name ?? '').trim(),
    address: (profile.address ?? '').trim(),
    phone: (profile.phone ?? '').trim(),
    email: (profile.email ?? '').trim(),
    gstin: (profile.gstin ?? '').trim().toUpperCase(),
    logo: profile.logo ?? '',
    terms: profile.terms ?? '',
    bankDetails: profile.bankDetails ?? '',
  };
}

export type ShareLinkState = 'active' | 'expired' | 'revoked';

/** Computes the current lifecycle state of a share link. */
export function getShareLinkState(
  link: Pick<QuoteShareLink, 'revokedAt' | 'expiresAt'>,
  nowMs = Date.now(),
): ShareLinkState {
  if (link.revokedAt) return 'revoked';
  if (link.expiresAt && Date.parse(link.expiresAt) <= nowMs) return 'expired';
  return 'active';
}
