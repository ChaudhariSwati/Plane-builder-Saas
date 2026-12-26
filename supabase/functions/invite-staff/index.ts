// Supabase Edge Function: invite-staff
// Deploy with: supabase functions deploy invite-staff
// Requires server-side env vars (automatically injected by Supabase):
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const ALLOWED_ROLES = new Set(['admin', 'sales', 'store', 'technician']);

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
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
    const redirectTo = typeof body.redirectTo === 'string' ? body.redirectTo : undefined;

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

    const adminClient = createClient(supabaseUrl, serviceRoleKey);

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
      return new Response(JSON.stringify({ error: sendErr.message, invite: inviteRow }), {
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
