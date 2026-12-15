import { useCallback, useEffect, useState } from 'react'
import { fetchQueue, setApproval } from '../lib/crm'
import { Card, SectionHeader } from './ui'
import { shortDate } from '../lib/format'

// Approve tab: the week's drafted emails in one place. Ticking approve only
// marks the email; the n8n Auto-Sender sends up to 5 approved emails each
// weekday at 7 AM, and only while sending is switched on.
export default function ApproveEmails() {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(null)
  const [openId, setOpenId] = useState(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      setData(await fetchQueue())
    } catch (e) {
      console.error(e)
      setError(e.message || 'Failed to load the email queue')
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  const apply = async (ids, approve, key) => {
    setBusy(key)
    setError(null)
    try {
      const updated = await setApproval(ids, approve)
      const byId = Object.fromEntries(updated.map((u) => [u.id, u]))
      setData((d) => ({ ...d, queue: d.queue.map((r) => (byId[r.id] ? { ...r, ...byId[r.id] } : r)) }))
    } catch (e) {
      setError(e.message || 'Could not save')
    } finally {
      setBusy(null)
    }
  }

  if (!data && !error) return <div className="py-24 text-center text-muted">Loading emails…</div>

  const queue = data?.queue || []
  const pending = queue.filter((r) => r.status === 'pending')
  const approved = queue.filter((r) => r.status === 'approved')
  const s = data?.sending || {}
  const live = s.enabled && s.hasAddress

  return (
    <div className="space-y-6">
      <SectionHeader
        right={
          <button className="btn" onClick={load} disabled={busy !== null}>
            Refresh
          </button>
        }
      >
        Approve outreach emails
      </SectionHeader>

      {error && (
        <div className="rounded-lg border border-bad/40 bg-bad/10 px-4 py-3 text-sm text-bad">{error}</div>
      )}

      {data && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            live ? 'border-ok/40 bg-ok/10 text-ok' : 'border-warn/40 bg-warn/10 text-warn'
          }`}
        >
          {live ? (
            <>
              <strong>Sending is on.</strong> Up to 5 approved emails go out each weekday at 7 AM, oldest
              approval first. Untick before then to hold one back.
            </>
          ) : (
            <>
              <strong>Sending is off.</strong> Approved emails wait here and nothing goes out
              {!s.hasAddress ? ' until the postal address is added to the signature and sending is switched on.' : ' until sending is switched on.'}
            </>
          )}
          {s.sent7d != null && <span className="ml-1 text-muted">Sent in the last 7 days: {s.sent7d}.</span>}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 md:max-w-md">
        <Card>
          <div className="text-xs font-semibold uppercase tracking-wider text-muted">Waiting for you</div>
          <div className="stat-num mt-2 text-accent">{pending.length}</div>
        </Card>
        <Card>
          <div className="text-xs font-semibold uppercase tracking-wider text-muted">Approved, not sent</div>
          <div className="stat-num mt-2">{approved.length}</div>
        </Card>
      </div>

      {pending.length > 1 && (
        <button
          className="btn"
          disabled={busy !== null}
          onClick={() => apply(pending.map((r) => r.id), true, 'all')}
        >
          {busy === 'all' ? 'Approving…' : `Approve all ${pending.length}`}
        </button>
      )}

      {queue.length === 0 && (
        <Card>
          <div className="text-sm text-muted">No emails waiting. New drafts from the lead agent show up here.</div>
        </Card>
      )}

      <div className="space-y-3">
        {queue.map((r) => {
          const open = openId === r.id
          const isApproved = r.status === 'approved'
          return (
            <Card key={r.id} className={isApproved ? 'border-ok/50' : ''}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <button
                  className="min-w-0 flex-1 text-left"
                  onClick={() => setOpenId(open ? null : r.id)}
                >
                  <div className="text-sm font-semibold text-ink">{r.business_name || '—'}</div>
                  <div className="text-xs text-muted">
                    To {r.recipient_name ? `${r.recipient_name} · ` : ''}
                    {r.recipient_email} · drafted {shortDate(r.created_at)}
                  </div>
                  <div className="mt-1 text-sm text-ink">
                    <span className="text-muted">Subject:</span> {r.email_subject}
                  </div>
                  <div className="mt-1 text-xs text-accent">{open ? 'Hide email' : 'Read email'}</div>
                </button>
                <div className="flex items-center gap-2">
                  {isApproved && <span className="pill bg-ok/15 text-ok">Approved</span>}
                  {isApproved ? (
                    <button
                      className="btn border-line/60 bg-transparent text-muted hover:bg-line/30"
                      disabled={busy !== null}
                      onClick={() => apply([r.id], false, r.id)}
                    >
                      {busy === r.id ? 'Saving…' : 'Undo'}
                    </button>
                  ) : (
                    <button className="btn" disabled={busy !== null} onClick={() => apply([r.id], true, r.id)}>
                      {busy === r.id ? 'Saving…' : 'Approve'}
                    </button>
                  )}
                </div>
              </div>
              {open && (
                <pre className="mt-4 whitespace-pre-wrap rounded-lg border border-line/60 bg-bg/60 p-4 font-sans text-sm leading-relaxed text-ink">
                  {r.email_body}
                  {s.signature ? `\n\n${s.signature}` : ''}
                </pre>
              )}
            </Card>
          )
        })}
      </div>
    </div>
  )
}
