// Supabase Edge Function: invite-staff
// Deploy with:
//   supabase secrets set ALLOWED_ORIGINS="https://plane-builder-saas.vercel.app,http://localhost:5173"
//   supabase functions deploy invite-staff

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const ALLOWED_ROLES = new Set(['admin', 'sales', 'store', 'technician']);
const RATE_LIMIT_MAX_INVITES = 10;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes

function parseAllowedOrigins(): Set<string> {
  const raw = Deno.env.get('ALLOWED_ORIGINS') ?? '';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter(Boolean),
  );
}

function buildCorsHeaders(origin: string | null, allowed: Set<string>): Record<string, string> {
  const base: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && allowed.has(origin.replace(/\/+$/, ''))) {
    base['Access-Control-Allow-Origin'] = origin;
  }
  return base;
}

function isRedirectAllowed(redirectTo: string | undefined, allowed: Set<string>): boolean {
  if (!redirectTo) return true;
  try {
    const parsed = new URL(redirectTo);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return allowed.has(parsed.origin.replace(/\/+$/, ''));
  } catch {
    return false;
  }
}

Deno.serve(async (req) => {
  const allowedOrigins = parseAllowedOrigins();
  const origin = req.headers.get('Origin');
  const corsHeaders = buildCorsHeaders(origin, allowedOrigins);

  // Require a configured origin allowlist and reject untrusted browser origins
  if (origin && (!allowedOrigins.size || !allowedOrigins.has(origin.replace(/\/+$/, '')))) {
    return new Response(JSON.stringify({ error: 'Origin not allowed' }), {
      status: 403,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: userData, error: userErr } = await callerClient.auth.getUser();
    if (userErr || !userData?.user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Verify caller is an active admin in their company
    const { data: callerProfile, error: profErr } = await callerClient
      .from('profiles')
      .select('id, company_id, role, active, full_name, email')
      .eq('id', userData.user.id)
      .single();

    if (profErr || !callerProfile || !callerProfile.active || callerProfile.role !== 'admin') {
      return new Response(JSON.stringify({ error: 'Only company admins can invite staff' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = await req.json();
    const email = String(body.email ?? '').trim().toLowerCase();
    const fullName = String(body.fullName ?? '').trim().slice(0, 120);
    const role = String(body.role ?? 'sales').trim();
    const redirectTo = typeof body.redirectTo === 'string' && body.redirectTo.trim()
      ? body.redirectTo.trim()
      : undefined;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return new Response(JSON.stringify({ error: 'Enter a valid email address' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (!ALLOWED_ROLES.has(role)) {
      return new Response(JSON.stringify({ error: 'Invalid role' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (!isRedirectAllowed(redirectTo, allowedOrigins)) {
      return new Response(JSON.stringify({ error: 'Redirect URL origin is not allowed' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    // Per-admin rate limit backed by activity_logs (survives cold starts & isolates)
    const windowStartISO = new Date(Date.now() - RATE_LIMIT_WINDOW_MS).toISOString();
    const { count: recentCount, error: rlErr } = await adminClient
      .from('activity_logs')
      .select('id', { count: 'exact', head: true })
      .eq('company_id', callerProfile.company_id)
      .eq('user_id', callerProfile.id)
      .eq('action', 'staff.invited')
      .gte('created_at', windowStartISO);

    if (!rlErr && (recentCount ?? 0) >= RATE_LIMIT_MAX_INVITES) {
      return new Response(
        JSON.stringify({
          error: `Rate limit exceeded: max ${RATE_LIMIT_MAX_INVITES} invites per 10 minutes. Try again later.`,
        }),
        {
          status: 429,
          headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Retry-After': '600' },
        },
      );
    }

    // Snapshot any existing invite row so failed sends don't leave stray pending invites
    const { data: prevInvite } = await adminClient
      .from('staff_invitations')
      .select('id, full_name, role, invited_by, status')
      .eq('company_id', callerProfile.company_id)
      .eq('email', email)
      .maybeSingle();

    // Upsert invitation record first so the DB trigger picks up company_id and role
    const { data: inviteRow, error: invErr } = await adminClient
      .from('staff_invitations')
      .upsert(
        {
          company_id: callerProfile.company_id,
          email,
          full_name: fullName,
          role,
          invited_by: callerProfile.id,
          status: 'pending',
        },
        { onConflict: 'company_id,email' },
      )
      .select()
      .single();

    if (invErr) {
      return new Response(JSON.stringify({ error: invErr.message }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { error: sendErr } = await adminClient.auth.admin.inviteUserByEmail(email, {
      data: { full_name: fullName, role, company_id: callerProfile.company_id },
      redirectTo,
    });

    if (sendErr) {
      if (prevInvite) {
        await adminClient
          .from('staff_invitations')
          .update({
            full_name: prevInvite.full_name,
            role: prevInvite.role,
            invited_by: prevInvite.invited_by,
            status: prevInvite.status,
          })
          .eq('id', prevInvite.id);
      } else if (inviteRow?.id) {
        await adminClient.from('staff_invitations').delete().eq('id', inviteRow.id);
      }
      return new Response(JSON.stringify({ error: sendErr.message }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    await adminClient.from('activity_logs').insert({
      company_id: callerProfile.company_id,
      user_id: callerProfile.id,
      user_email: callerProfile.email,
      user_name: callerProfile.full_name || callerProfile.email,
      action: 'staff.invited',
      entity_type: 'staff_invitation',
      entity_id: inviteRow?.id ?? email,
      details: { email, role, full_name: fullName },
    });

    return new Response(JSON.stringify({ ok: true, invite: inviteRow }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : 'Server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
