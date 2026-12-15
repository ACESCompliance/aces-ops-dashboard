// ACES Ops — CRM endpoint.
//
// Runs on Netlify (Node 18+). Queries Supabase with the SERVICE ROLE key so it
// bypasses RLS, keeping the privileged key server-side. Backs the CRM tab.
//
//   GET  /api/crm                  → { leads: [...] }            (all CRM leads)
//   GET  /api/crm?lead_id=<uuid>   → { activities: [...] }       (timeline for a lead)
//   GET  /api/crm?touches=1        → { touches: [...] }          (every outreach touch and reply since the v2 reset)
//   POST /api/crm                  → add an activity             (password-protected)
//   PUT  /api/crm                  → update lead fields          (password-protected)
//   GET  /api/crm?queue=1          → { queue, sending }          (emails waiting for approval)
//   PATCH /api/crm                 → tick or untick approve on queued emails
//
// PATCH body: { queue_ids: [uuid, ...], approve: true|false }
//   Only the approve box changes, and only on unsent emails that are pending or
//   approved. Nothing here sends; the Auto-Sender reads approved rows at 7 AM.
//
// POST body: { lead_id, activity_type, description, channel?, direction?, step? }
//   channel: email | linkedin | phone | text | in_person | other
//   direction: outbound | inbound | internal; step: first | fu1 | fu2 | other
//   (a database trigger fills any of the three the client leaves out)
// PUT  body: { lead_id, fields: { pipeline_stage, linkedin_url, facebook_url,
//              instagram_url, next_followup_at, last_contacted_at, outreach_notes } }

const SUPABASE_URL =
  process.env.SUPABASE_URL || 'https://wuwdmqkblrbigdoehbrv.supabase.co'
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
// Every method requires the password. No default — fail closed if unset.
const OPS_PASSWORD = process.env.OPS_PASSWORD || ''

const REST = `${SUPABASE_URL}/rest/v1`

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
}

const LEAD_COLUMNS = [
  'id', 'business_name', 'business_type', 'address', 'city', 'state', 'zip',
  'phone', 'website', 'google_rating', 'review_count', 'contact_name',
  'contact_email', 'contact_title', 'linkedin_url', 'lead_tier', 'lead_status',
  'email_quality', 'email_source', 'outreach_notes', 'first_name', 'last_name',
  'pipeline_stage', 'facebook_url', 'instagram_url', 'last_contacted_at',
  'next_followup_at', 'interaction_count', 'source', 'warm_or_cold',
  'mutual_connection', 'draft_message', 'archived_stage', 'linkedin_company_url',
  'deal_value_usd', 'created_at',
].join(',')

// Fields the client is permitted to PATCH onto a lead.
const EDITABLE_FIELDS = new Set([
  'pipeline_stage', 'lead_status', 'linkedin_url', 'facebook_url',
  'instagram_url', 'next_followup_at', 'last_contacted_at', 'outreach_notes',
  'contact_name', 'contact_email', 'contact_title', 'phone',
  'warm_or_cold', 'mutual_connection', 'draft_message', 'business_name',
  'business_type', 'city', 'state', 'interaction_count', 'deal_value_usd',
])

const supaHeaders = (extra = {}) => ({
  apikey: SERVICE_KEY,
  Authorization: `Bearer ${SERVICE_KEY}`,
  ...extra,
})

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS })
}

// Page past PostgREST's 1000-row cap, selecting only the columns we need.
async function fetchAll(table, columns, order, filters = {}) {
  const rows = []
  for (let from = 0; from < 50000; from += 1000) {
    const params = new URLSearchParams({ select: columns })
    if (order) params.set('order', order)
    for (const [k, v] of Object.entries(filters)) params.set(k, v)
    const res = await fetch(`${REST}/${table}?${params.toString()}`, {
      headers: supaHeaders({ Range: `${from}-${from + 999}`, 'Range-Unit': 'items' }),
    })
    if (!res.ok) {
      const body = await res.text()
      throw new Error(`${res.status} ${body.slice(0, 160)}`)
    }
    const batch = await res.json()
    rows.push(...batch)
    if (batch.length < 1000) break
  }
  return rows
}


const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Emails the lead agent drafted (Dec 2026 onward) that wait for approval or
// for the 7 AM send. Older July-August rows are retired and never shown.
const QUEUE_COLUMNS = [
  'id', 'lead_id', 'business_name', 'recipient_name', 'recipient_email',
  'email_subject', 'email_body', 'status', 'approve', 'approved_at', 'created_at',
].join(',')

async function fetchQueue() {
  const params = new URLSearchParams({
    select: QUEUE_COLUMNS,
    channel: 'eq.email',
    status: 'in.(pending,approved)',
    sent_at: 'is.null',
    created_at: 'gte.2026-12-01T00:00:00Z',
    order: 'created_at.asc',
  })
  const res = await fetch(`${REST}/outreach_queue?${params.toString()}`, { headers: supaHeaders() })
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`)
  const queue = await res.json()

  const sres = await fetch(
    `${REST}/outreach_settings?select=key,value&key=in.(sending_enabled,postal_address,signature_block,optout_line)`,
    { headers: supaHeaders() },
  )
  const settings = sres.ok ? Object.fromEntries((await sres.json()).map((r) => [r.key, r.value])) : {}
  const sentParams = new URLSearchParams({
    select: 'id',
    status: 'eq.sent',
    sent_at: `gte.${new Date(Date.now() - 7 * 86400000).toISOString()}`,
  })
  const cres = await fetch(`${REST}/outreach_queue?${sentParams.toString()}`, { headers: supaHeaders() })
  const sent7d = cres.ok ? (await cres.json()).length : null
  return {
    queue,
    sending: {
      enabled: settings.sending_enabled === 'true',
      hasAddress: (settings.postal_address || '').trim() !== '',
      signature: settings.signature_block || '',
      optout: settings.optout_line || '',
      sent7d,
    },
  }
}

function authorized(req) {
  const provided = req.headers.get('x-ops-key') || ''
  return OPS_PASSWORD !== '' && provided === OPS_PASSWORD
}

export default async (req) => {
  if (!SERVICE_KEY) {
    return json({ error: 'SUPABASE_SERVICE_ROLE_KEY is not configured on the server.' }, 500)
  }
  if (!OPS_PASSWORD) {
    return json({ error: 'OPS_PASSWORD is not configured on the server.' }, 500)
  }
  // Reads are just as sensitive as writes here (full lead book) — gate everything.
  if (!authorized(req)) return json({ error: 'Unauthorized' }, 401)

  const url = new URL(req.url)
  const method = req.method.toUpperCase()

  try {
    // ---- GET: leads list, or one lead's activity timeline -----------------
    if (method === 'GET') {
      // Email approval queue for the Approve tab.
      if (url.searchParams.get('queue') === '1') {
        return json({ ...(await fetchQueue()), fetchedAt: new Date().toISOString() })
      }
      // Activity summary for the Home tab: touches by type over the last 7 / 30 days
      // and all-time since the v2 reset (2026-10-18).
      if (url.searchParams.get('summary') === '1') {
        const since = '2026-10-18T00:00:00Z'
        const params = new URLSearchParams({
          select: 'activity_type,created_at',
          created_at: `gte.${since}`,
          order: 'created_at.desc',
        })
        const res = await fetch(`${REST}/aces_lead_activities?${params.toString()}`, {
          headers: supaHeaders({ Range: '0-4999', 'Range-Unit': 'items' }),
        })
        if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`)
        const acts = await res.json()
        const now = Date.now()
        const bucket = (days) =>
          acts.filter(
            (a) =>
              ['email', 'linkedin', 'call', 'text'].includes(a.activity_type) &&
              now - new Date(a.created_at).getTime() <= days * 86400000,
          ).length
        const sendsAll = acts.filter((a) => ['email', 'linkedin', 'call', 'text'].includes(a.activity_type)).length
        return json({ sends7d: bucket(7), sends30d: bucket(30), sendsAll, since })
      }
      // Every outreach touch and reply since the v2 reset, for the channel views.
      if (url.searchParams.get('touches') === '1') {
        const touches = await fetchAll(
          'aces_lead_activities',
          'id,lead_id,activity_type,channel,direction,step,created_at',
          'created_at.asc',
          { created_at: 'gte.2026-10-18T00:00:00Z', direction: 'in.(outbound,inbound)' },
        )
        return json({ touches })
      }
      const leadId = url.searchParams.get('lead_id')
      if (leadId) {
        const params = new URLSearchParams({
          select: 'id,lead_id,activity_type,description,channel,direction,step,created_at',
          lead_id: `eq.${leadId}`,
          order: 'created_at.desc',
        })
        const res = await fetch(`${REST}/aces_lead_activities?${params.toString()}`, {
          headers: supaHeaders(),
        })
        if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`)
        return json({ activities: await res.json() })
      }

      // v2 (Oct 2026): the 1,156 OSHA-era leads are tagged archived_v1 and
      // hidden unless ?archived=1 is passed. Default view is the new pipeline only.
      const includeArchived = url.searchParams.get('archived') === '1'
      const filters = includeArchived ? {} : { pipeline_stage: 'neq.archived_v1' }
      const leads = await fetchAll('aces_compliance_leads', LEAD_COLUMNS, 'created_at.desc', filters)
      return json({ leads, fetchedAt: new Date().toISOString(), includeArchived })
    }

    // ---- POST: add an activity (password-protected) -----------------------
    if (method === 'POST') {
      if (!authorized(req)) return json({ error: 'Unauthorized' }, 401)
      const body = await req.json().catch(() => ({}))
      const { lead_id, activity_type, description, channel, direction, step } = body
      if (!lead_id || !activity_type) {
        return json({ error: 'lead_id and activity_type are required.' }, 400)
      }

      const res = await fetch(`${REST}/aces_lead_activities`, {
        method: 'POST',
        headers: supaHeaders({
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        }),
        body: JSON.stringify({
          lead_id,
          activity_type,
          description: description || '',
          ...(channel ? { channel } : {}),
          ...(direction ? { direction } : {}),
          ...(step ? { step } : {}),
        }),
      })
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`)
      const inserted = (await res.json())[0] || null

      // Logging a real touch (call/email/meeting) advances the contact clock so
      // the "never contacted" and overdue lists stay accurate.
      if (['call', 'email', 'meeting', 'linkedin', 'text'].includes(activity_type)) {
        await fetch(`${REST}/aces_compliance_leads?id=eq.${lead_id}`, {
          method: 'PATCH',
          headers: supaHeaders({ 'Content-Type': 'application/json', Prefer: 'return=minimal' }),
          body: JSON.stringify({ last_contacted_at: new Date().toISOString() }),
        }).catch(() => {})
      }

      return json({ activity: inserted })
    }

    // ---- PUT: update lead fields (password-protected) ---------------------
    if (method === 'PUT') {
      if (!authorized(req)) return json({ error: 'Unauthorized' }, 401)
      const body = await req.json().catch(() => ({}))
      const { lead_id, fields } = body
      if (!lead_id || !fields || typeof fields !== 'object') {
        return json({ error: 'lead_id and fields are required.' }, 400)
      }

      const patch = {}
      for (const [k, v] of Object.entries(fields)) {
        if (EDITABLE_FIELDS.has(k)) patch[k] = v === '' ? null : v
      }
      if (Object.keys(patch).length === 0) {
        return json({ error: 'No editable fields supplied.' }, 400)
      }

      const res = await fetch(`${REST}/aces_compliance_leads?id=eq.${lead_id}`, {
        method: 'PATCH',
        headers: supaHeaders({
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        }),
        body: JSON.stringify(patch),
      })
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`)
      const updated = (await res.json())[0] || null
      return json({ lead: updated })
    }

    // ---- PATCH: tick or untick approve on queued emails --------------------
    if (method === 'PATCH') {
      if (!authorized(req)) return json({ error: 'Unauthorized' }, 401)
      const body = await req.json().catch(() => ({}))
      const ids = Array.isArray(body.queue_ids) ? body.queue_ids : body.queue_id ? [body.queue_id] : []
      if (typeof body.approve !== 'boolean') return json({ error: 'approve must be true or false.' }, 400)
      if (ids.length === 0 || ids.length > 50 || !ids.every((x) => UUID_RE.test(String(x)))) {
        return json({ error: 'queue_ids must be 1 to 50 valid ids.' }, 400)
      }
      const params = new URLSearchParams({
        id: `in.(${ids.join(',')})`,
        status: 'in.(pending,approved)',
        sent_at: 'is.null',
        channel: 'eq.email',
      })
      const res = await fetch(`${REST}/outreach_queue?${params.toString()}`, {
        method: 'PATCH',
        headers: supaHeaders({ 'Content-Type': 'application/json', Prefer: 'return=representation' }),
        // Only the approve box. A database trigger moves status pending <-> approved.
        body: JSON.stringify({ approve: body.approve }),
      })
      if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`)
      const rows = await res.json()
      return json({ updated: rows.map((r) => ({ id: r.id, status: r.status, approve: r.approve, approved_at: r.approved_at })) })
    }

    return json({ error: `Method ${method} not allowed.` }, 405)
  } catch (e) {
    return json({ error: String(e.message || e) }, 500)
  }
}

export const config = { path: '/api/crm' }
