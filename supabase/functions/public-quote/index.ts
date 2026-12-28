// Supabase Edge Function: public-quote
// Public, rate-limited customer access to a single quotation via an unguessable token.
// Never exposes internal/staff fields, and `anon` has zero direct table access.
//
// Deploy with:
//   supabase secrets set ALLOWED_ORIGINS="https://plane-builder-saas.vercel.app,http://localhost:5173"
//   supabase functions deploy public-quote --no-verify-jwt

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;
const RATE_WINDOW_SECONDS = 600; // 10 minutes
const VIEW_LIMIT_PER_IP = 60;
const RESPOND_LIMIT_PER_IP = 10;
const RESPOND_LIMIT_PER_TOKEN = 5;
const MAX_NOTE_LENGTH = 500;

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
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && allowed.has(origin.replace(/\/+$/, ''))) {
    base['Access-Control-Allow-Origin'] = origin;
  }
  return base;
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}

function getClientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('cf-connecting-ip')?.trim() || 'unknown';
}

function jsonResponse(body: unknown, status: number, headers: Record<string, string>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req) => {
  const allowedOrigins = parseAllowedOrigins();
  const origin = req.headers.get('Origin');
  const corsHeaders = buildCorsHeaders(origin, allowedOrigins);

  if (origin && (!allowedOrigins.size || !allowedOrigins.has(origin.replace(/\/+$/, '')))) {
    return jsonResponse({ error: 'Origin not allowed' }, 403, corsHeaders);
  }

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, corsHeaders);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    let token = '';
    let action = 'view';
    let note = '';

    if (req.method === 'GET') {
      const url = new URL(req.url);
      token = (url.searchParams.get('token') ?? '').trim();
    } else {
      const body = await req.json().catch(() => ({}));
      token = String(body.token ?? '').trim();
      action = String(body.action ?? 'view').trim().toLowerCase();
      note = String(body.note ?? '').trim().slice(0, MAX_NOTE_LENGTH);
    }

    if (action !== 'view' && action !== 'accept' && action !== 'reject') {
      return jsonResponse({ error: 'Invalid action' }, 400, corsHeaders);
    }

    // Rate limit per IP hash before exposing any lookup result
    const ipHash = await sha256Hex(getClientIp(req));
    const bucket = action === 'view' ? `view:${ipHash}` : `respond:${ipHash}`;
    const maxHits = action === 'view' ? VIEW_LIMIT_PER_IP : RESPOND_LIMIT_PER_IP;

    const { data: allowedIp, error: rlErr } = await adminClient.rpc('check_share_rate_limit', {
      p_bucket: bucket,
      p_max: maxHits,
      p_window_seconds: RATE_WINDOW_SECONDS,
    });
    if (!rlErr && allowedIp === false) {
      return jsonResponse(
        { status: 'rate_limited', error: 'Too many requests. Please try again in a few minutes.' },
        429,
        { ...corsHeaders, 'Retry-After': String(RATE_WINDOW_SECONDS) },
      );
    }

    if (!TOKEN_RE.test(token)) {
      return jsonResponse(
        { status: 'not_found', error: 'This quotation link is invalid.' },
        404,
        corsHeaders,
      );
    }

    if (action !== 'view') {
      const tokenHash = await sha256Hex(token);
      const { data: allowedTok, error: trlErr } = await adminClient.rpc('check_share_rate_limit', {
        p_bucket: `tok:${tokenHash}`,
        p_max: RESPOND_LIMIT_PER_TOKEN,
        p_window_seconds: RATE_WINDOW_SECONDS,
      });
      if (!trlErr && allowedTok === false) {
        return jsonResponse(
          { status: 'rate_limited', error: 'Too many responses submitted. Please try again later.' },
          429,
          { ...corsHeaders, 'Retry-After': String(RATE_WINDOW_SECONDS) },
        );
      }
    }

    // Look up share link by unguessable token
    const { data: link, error: linkErr } = await adminClient
      .from('quote_share_links')
      .select('id, company_id, quote_id, expires_at, revoked_at, response_status, response_note, responded_at, view_count, company_snapshot')
      .eq('token', token)
      .maybeSingle();

    if (linkErr || !link) {
      return jsonResponse(
        { status: 'not_found', error: 'This quotation link is invalid or no longer exists.' },
        404,
        corsHeaders,
      );
    }

    if (link.revoked_at) {
      return jsonResponse(
        { status: 'revoked', error: 'This quotation link has been revoked by the sender.' },
        410,
        corsHeaders,
      );
    }

    if (link.expires_at && Date.parse(link.expires_at) <= Date.now()) {
      return jsonResponse(
        { status: 'expired', error: 'This quotation link has expired. Ask the sender for a new link.' },
        410,
        corsHeaders,
      );
    }

    // Fetch strictly non-staff quotation fields
    const { data: quoteRow, error: qErr } = await adminClient
      .from('quotes')
      .select('id, number, date, valid_until, party_name, party_mobile, party_address, party_gstin, gst_rate, tax_type, terms, notes, status')
      .eq('id', link.quote_id)
      .eq('company_id', link.company_id)
      .maybeSingle();

    if (qErr || !quoteRow) {
      return jsonResponse(
        { status: 'not_found', error: 'Quotation not found.' },
        404,
        corsHeaders,
      );
    }

    // Handle customer Accept / Reject
    if (action === 'accept' || action === 'reject') {
      if (link.response_status === 'accepted' || link.response_status === 'rejected') {
        return jsonResponse(
          {
            status: 'already_responded',
            error: `This quotation has already been ${link.response_status}.`,
            responseStatus: link.response_status,
            responseNote: link.response_note ?? '',
            respondedAt: link.responded_at,
          },
          409,
          corsHeaders,
        );
      }

      const nowISO = new Date().toISOString();
      const nextRespStatus = action === 'accept' ? 'accepted' : 'rejected';
      const nextQuoteStatus = action === 'accept' ? 'Approved' : 'Rejected';

      const { error: updLinkErr } = await adminClient
        .from('quote_share_links')
        .update({
          response_status: nextRespStatus,
          response_note: note,
          responded_at: nowISO,
        })
        .eq('id', link.id);
      if (updLinkErr) {
        return jsonResponse({ error: updLinkErr.message }, 500, corsHeaders);
      }

      const { error: updQuoteErr } = await adminClient
        .from('quotes')
        .update({
          status: nextQuoteStatus,
          customer_response_status: nextRespStatus,
          customer_response_note: note || null,
          customer_responded_at: nowISO,
          updated_at: nowISO,
        })
        .eq('id', link.quote_id)
        .eq('company_id', link.company_id);
      if (updQuoteErr) {
        return jsonResponse({ error: updQuoteErr.message }, 500, corsHeaders);
      }

      await adminClient.from('activity_logs').insert({
        company_id: link.company_id,
        user_id: null,
        user_email: '',
        user_name: quoteRow.party_name || 'Customer',
        action: action === 'accept' ? 'quote.customer_accepted' : 'quote.customer_rejected',
        entity_type: 'quote',
        entity_id: link.quote_id,
        details: {
          quote_number: quoteRow.number,
          via: 'share_link',
          response: nextRespStatus,
          note,
        },
      });

      return jsonResponse(
        {
          ok: true,
          responseStatus: nextRespStatus,
          responseNote: note,
          respondedAt: nowISO,
          quoteStatus: nextQuoteStatus,
        },
        200,
        corsHeaders,
      );
    }

    // Public read (view): fetch line items and company header (zero staff data)
    const [{ data: itemRows, error: iErr }, { data: companyRow }] = await Promise.all([
      adminClient
        .from('quote_items')
        .select('id, position, kind, cat, description, brand, mrp, qty, disc, unit, hsn, custom')
        .eq('quote_id', link.quote_id)
        .eq('company_id', link.company_id)
        .order('position', { ascending: true }),
      adminClient
        .from('companies')
        .select('name')
        .eq('id', link.company_id)
        .maybeSingle(),
    ]);

    if (iErr) {
      return jsonResponse({ error: iErr.message }, 500, corsHeaders);
    }

    // Increment view counter best-effort
    await adminClient
      .from('quote_share_links')
      .update({
        view_count: Number(link.view_count ?? 0) + 1,
        last_viewed_at: new Date().toISOString(),
      })
      .eq('id', link.id);

    const snap = (link.company_snapshot && typeof link.company_snapshot === 'object')
      ? link.company_snapshot as Record<string, unknown>
      : {};

    const company = {
      name: String(snap.name ?? companyRow?.name ?? ''),
      address: String(snap.address ?? ''),
      phone: String(snap.phone ?? ''),
      email: String(snap.email ?? ''),
      gstin: String(snap.gstin ?? ''),
      logo: String(snap.logo ?? ''),
      terms: String(snap.terms ?? ''),
      bankDetails: String(snap.bankDetails ?? ''),
    };

    const items = (itemRows ?? []).map((ir) => ({
      id: String(ir.id),
      cat: String(ir.cat ?? ''),
      desc: String(ir.description ?? ''),
      brand: String(ir.brand ?? ''),
      listId: '',
      mrp: Number(ir.mrp ?? 0),
      qty: Number(ir.qty ?? 0),
      disc: Number(ir.disc ?? 0),
      unit: ir.unit ? String(ir.unit) : undefined,
      hsn: ir.hsn ? String(ir.hsn) : undefined,
      custom: ir.custom ? true : undefined,
      kind: ir.kind === 'section' ? 'section' : undefined,
    }));

    return jsonResponse(
      {
        status: 'active',
        company,
        quote: {
          id: quoteRow.id,
          number: quoteRow.number ?? '',
          date: quoteRow.date,
          validUntil: quoteRow.valid_until || undefined,
          party: {
            name: quoteRow.party_name ?? '',
            mobile: quoteRow.party_mobile ?? '',
            address: quoteRow.party_address ?? '',
            gstin: quoteRow.party_gstin ?? '',
          },
          items,
          gstRate: Number(quoteRow.gst_rate ?? 0),
          taxType: quoteRow.tax_type || undefined,
          terms: quoteRow.terms ?? undefined,
          notes: quoteRow.notes ?? '',
          status: quoteRow.status || 'Sent',
          createdAt: '',
          updatedAt: '',
        },
        share: {
          expiresAt: link.expires_at || undefined,
          responseStatus: link.response_status || 'pending',
          responseNote: link.response_note || '',
          respondedAt: link.responded_at || undefined,
        },
      },
      200,
      corsHeaders,
    );
  } catch (err) {
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Server error' },
      500,
      corsHeaders,
    );
  }
});
