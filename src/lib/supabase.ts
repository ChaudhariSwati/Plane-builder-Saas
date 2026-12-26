import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const rawUrl = (import.meta.env?.VITE_SUPABASE_URL ?? '').trim();
const rawKey = (import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim();

export const isSupabaseConfigured =
  Boolean(rawUrl) &&
  Boolean(rawKey) &&
  /^https?:\/\//i.test(rawUrl) &&
  !rawUrl.includes('your-project-url') &&
  !rawKey.includes('your-publishable-key');

/** Null when VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY are not configured yet. */
export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(rawUrl, rawKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;
