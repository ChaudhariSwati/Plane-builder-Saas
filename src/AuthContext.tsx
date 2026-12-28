import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Session, User } from '@supabase/supabase-js';
import {
  isSessionExpired,
  type AppRole,
  type CompanyRecord,
  type UserProfile,
} from './lib/auth';
import { isSupabaseConfigured, supabase } from './lib/supabase';

export interface AuthState {
  isConfigured: boolean;
  loading: boolean;
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  company: CompanyRecord | null;
  role: AppRole | null;
  profileError: string;
  sessionExpired: boolean;
  clearSessionExpired: () => void;
  signIn: (email: string, password: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  updatePassword: (newPassword: string, fullName?: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  updateProfileName: (fullName: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  refreshProfile: () => Promise<void>;
  logActivity: (
    action: string,
    entityType: string,
    entityId?: string,
    details?: Record<string, unknown>,
  ) => Promise<void>;
}

const AuthCtx = createContext<AuthState | null>(null);

export function useAuth(): AuthState {
  const ctx = useContext(AuthCtx);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Optional hook for contexts/helpers that may render without an AuthProvider. */
export function useOptionalAuth(): AuthState | null {
  return useContext(AuthCtx);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [company, setCompany] = useState<CompanyRecord | null>(null);
  const [profileError, setProfileError] = useState('');
  const [sessionExpired, setSessionExpired] = useState(false);

  const profileRef = useRef<UserProfile | null>(null);
  profileRef.current = profile;

  const insertLog = useCallback(
    async (
      prof: UserProfile | null,
      action: string,
      entityType: string,
      entityId?: string,
      details: Record<string, unknown> = {},
    ) => {
      if (!supabase || !prof) return;
      try {
        await supabase.from('activity_logs').insert({
          company_id: prof.company_id,
          user_id: prof.id,
          user_email: prof.email,
          user_name: prof.full_name || prof.email,
          action,
          entity_type: entityType,
          entity_id: entityId ?? null,
          details,
        });
      } catch {
        // Non-blocking: local work continues even if activity_logs is unavailable
      }
    },
    [],
  );

  const loadProfileForUser = useCallback(async (user: User | null): Promise<UserProfile | null> => {
    if (!supabase || !user) {
      setProfile(null);
      setCompany(null);
      setProfileError('');
      return null;
    }

    const { data: prof, error: profErr } = await supabase
      .from('profiles')
      .select('id, company_id, email, full_name, role, active, created_at, updated_at')
      .eq('id', user.id)
      .maybeSingle();

    if (profErr) {
      setProfile(null);
      setCompany(null);
      setProfileError(profErr.message || 'Could not load user profile.');
      return null;
    }
    if (!prof) {
      setProfile(null);
      setCompany(null);
      setProfileError('No company profile found for this account. Contact your admin.');
      return null;
    }
    const typedProf = prof as UserProfile;
    if (!typedProf.active) {
      setProfile(null);
      setCompany(null);
      setProfileError('Your account has been deactivated by an administrator.');
      return null;
    }

    setProfile(typedProf);
    setProfileError('');

    const { data: comp } = await supabase
      .from('companies')
      .select('id, name, created_at, updated_at')
      .eq('id', typedProf.company_id)
      .maybeSingle();
    setCompany((comp as CompanyRecord | null) ?? null);
    return typedProf;
  }, []);

  const handleExpired = useCallback(async () => {
    setSessionExpired(true);
    setSession(null);
    setProfile(null);
    setCompany(null);
    if (supabase) {
      try {
        await supabase.auth.signOut({ scope: 'local' });
      } catch {
        /* ignore local sign-out failure */
      }
    }
  }, []);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    let mounted = true;

    supabase.auth
      .getSession()
      .then(async ({ data, error }) => {
        if (!mounted) return;
        if (error) {
          setSession(null);
          setProfile(null);
          setCompany(null);
          setLoading(false);
          return;
        }
        const initial = data.session;
        if (initial && isSessionExpired(initial)) {
          const { data: refreshed, error: refErr } = await supabase!.auth.refreshSession();
          if (!mounted) return;
          if (refErr || !refreshed.session) {
            await handleExpired();
            setLoading(false);
            return;
          }
          setSession(refreshed.session);
          await loadProfileForUser(refreshed.session.user);
        } else {
          setSession(initial);
          await loadProfileForUser(initial?.user ?? null);
        }
        if (mounted) setLoading(false);
      })
      .catch(() => {
        if (mounted) setLoading(false);
      });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;
      if (event === 'SIGNED_OUT') {
        setSession(null);
        setProfile(null);
        setCompany(null);
        setProfileError('');
        return;
      }
      setSession(nextSession);
      if (nextSession?.user) {
        setSessionExpired(false);
        void loadProfileForUser(nextSession.user);
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [handleExpired, loadProfileForUser]);

  // Periodically check token expiration so idle expired tabs gracefully redirect to login
  useEffect(() => {
    if (!supabase || !session) return;
    const id = window.setInterval(async () => {
      if (!isSessionExpired(session)) return;
      const { data, error } = await supabase!.auth.refreshSession();
      if (error || !data.session) {
        await handleExpired();
      } else {
        setSession(data.session);
      }
    }, 60_000);
    return () => window.clearInterval(id);
  }, [session, handleExpired]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!supabase) {
        return { ok: false, error: 'Supabase is not configured. Check VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.' };
      }
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error || !data.session) {
        return { ok: false, error: error?.message || 'Invalid email or password.' };
      }
      setSessionExpired(false);
      setSession(data.session);
      const prof = await loadProfileForUser(data.session.user);
      if (!prof) {
        return { ok: false, error: 'Signed in, but no active company profile is linked to this account.' };
      }
      await insertLog(prof, 'auth.login', 'auth', prof.id, { email: prof.email });
      return { ok: true };
    },
    [loadProfileForUser, insertLog],
  );

  const signOut = useCallback(async () => {
    const current = profileRef.current;
    if (current) {
      await insertLog(current, 'auth.logout', 'auth', current.id, { email: current.email });
    }
    if (supabase) {
      await supabase.auth.signOut();
    }
    setSession(null);
    setProfile(null);
    setCompany(null);
    setProfileError('');
  }, [insertLog]);

  const requestPasswordReset = useCallback(
    async (email: string): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!supabase) {
        return { ok: false, error: 'Supabase is not configured.' };
      }
      const redirectTo = `${window.location.origin}/reset-password`;
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
      if (error) return { ok: false, error: error.message };
      return { ok: true };
    },
    [],
  );

  const updatePassword = useCallback(
    async (newPassword: string, fullName?: string): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!supabase) {
        return { ok: false, error: 'Supabase is not configured.' };
      }
      const cleanName = typeof fullName === 'string' ? fullName.trim() : '';
      const payload = cleanName
        ? { password: newPassword, data: { full_name: cleanName } }
        : { password: newPassword };
      const { error } = await supabase.auth.updateUser(payload);
      if (error) return { ok: false, error: error.message };
      const current = profileRef.current;
      if (current) {
        await insertLog(
          current,
          cleanName ? 'auth.invite_accepted' : 'auth.password_reset',
          'auth',
          current.id,
        );
      }
      return { ok: true };
    },
    [insertLog],
  );

  const updateProfileName = useCallback(
    async (fullName: string): Promise<{ ok: true } | { ok: false; error: string }> => {
      if (!supabase) {
        return { ok: false, error: 'Supabase is not configured.' };
      }
      const cleanName = fullName.trim();
      if (!cleanName) {
        return { ok: false, error: 'Full name is required.' };
      }
      const userId = session?.user?.id ?? profileRef.current?.id;
      if (!userId) {
        return { ok: false, error: 'No active session.' };
      }
      const rpcRes = await supabase.rpc('update_own_profile_name', { p_full_name: cleanName });
      if (rpcRes.error) {
        const missingFn =
          rpcRes.error.code === 'PGRST202' ||
          rpcRes.error.code === '42883' ||
          /could not find the function/i.test(rpcRes.error.message || '');
        if (!missingFn) {
          return { ok: false, error: rpcRes.error.message };
        }
        const updRes = await supabase
          .from('profiles')
          .update({ full_name: cleanName })
          .eq('id', userId);
        if (updRes.error) {
          return { ok: false, error: updRes.error.message };
        }
      }
      if (session?.user) {
        await loadProfileForUser(session.user);
      }
      return { ok: true };
    },
    [loadProfileForUser, session],
  );

  const refreshProfile = useCallback(async () => {
    await loadProfileForUser(session?.user ?? null);
  }, [loadProfileForUser, session]);

  const logActivity = useCallback(
    async (
      action: string,
      entityType: string,
      entityId?: string,
      details?: Record<string, unknown>,
    ) => {
      await insertLog(profileRef.current, action, entityType, entityId, details);
    },
    [insertLog],
  );

  const value = useMemo<AuthState>(
    () => ({
      isConfigured: isSupabaseConfigured,
      loading,
      session,
      user: session?.user ?? null,
      profile,
      company,
      role: profile?.role ?? null,
      profileError,
      sessionExpired,
      clearSessionExpired: () => setSessionExpired(false),
      signIn,
      signOut,
      requestPasswordReset,
      updatePassword,
      updateProfileName,
      refreshProfile,
      logActivity,
    }),
    [
      loading,
      session,
      profile,
      company,
      profileError,
      sessionExpired,
      signIn,
      signOut,
      requestPasswordReset,
      updatePassword,
      updateProfileName,
      refreshProfile,
      logActivity,
    ],
  );

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
