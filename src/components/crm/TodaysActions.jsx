import { leadName, hasDraft, stageOf, messageStep, STAGE_BY_KEY, CLOSED_STAGES } from '../../lib/crm'
import { daysSince } from '../../lib/format'

// Today's Actions (outreach overhaul, 2026-12-06). Cold first emails are paced:
// this view only shows as many new first emails as today's limit allows. Due
// follow-ups always show (no limit since Dec 14). Warm contacts have no limit.
export default function TodaysActions({ leads, onSelect, allowance }) {
  const now = Date.now()
  const a = allowance || { paused: true, left: 0, daily: 0, weekly: 0, week: 0, sent: { today: 0, week: 0 } }
  const isWarm = (l) => l.warm_or_cold === 'warm'

  const due = leads
    .filter((l) => {
      const t = l.next_followup_at ? new Date(l.next_followup_at).getTime() : NaN
      return !isNaN(t) && t <= now && !CLOSED_STAGES.has(stageOf(l))
    })
    .sort((x, y) => new Date(x.next_followup_at) - new Date(y.next_followup_at))

  const fresh = leads
    .filter((l) => stageOf(l) === 'captured' && !l.last_contacted_at && hasDraft(l))
    .sort((x, y) => new Date(x.created_at || 0) - new Date(y.created_at || 0))

  const coldDue = due.filter((l) => !isWarm(l))
  const coldFresh = fresh.filter((l) => !isWarm(l))
  const coldWaiting = [...coldDue, ...coldFresh]
  const queue = a.paused ? [] : [...coldDue, ...coldFresh.slice(0, a.left)]
  const warmList = [...due.filter(isWarm), ...fresh.filter(isWarm)]

  const note = a.paused
    ? `${coldWaiting.length} cold draft${coldWaiting.length === 1 ? ' is' : 's are'} waiting. They show up here a few at a time once sending restarts.`
    : `Ramp week ${a.week}: ${a.daily} first emails a day, ${a.weekly} a week. Sent ${a.sent.today} of ${a.daily} today and ${a.sent.week} of ${a.weekly} this week. Follow-ups have no limit.`

  return (
    <div className="space-y-4">
      {a.paused && (
        <div className="card" style={{ borderColor: '#F59E0B88' }}>
          <div className="text-sm font-semibold text-ink">Cold email is on hold</div>
          <div className="mt-1 text-sm text-muted">
            No cold email goes out until DKIM is on and the inbox test comes back clean (outreach overhaul, Dec 6). Then it restarts at 5 a day, building to a cap of 15.
            Warm contacts, partners and clients are fine to email.
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ActionCard
          title={a.paused ? 'Cold email · on hold' : `Cold email · ${a.left} first emails left today`}
          count={queue.length}
          accent="#16A34A"
          note={note}
          empty={
            a.paused
              ? 'Nothing to send while cold email is on hold.'
              : a.left <= 0
                ? "You've reached today's limit for first emails, and no follow-ups are due."
                : 'Nothing drafted yet. The morning lead run adds more.'
          }
        >
          {queue.map((l) => {
            const od = l.next_followup_at ? daysSince(l.next_followup_at) : null
            return (
              <Row key={l.id} lead={l} onSelect={onSelect}>
                <span className="text-right">
                  <span className="block whitespace-nowrap text-xs font-semibold text-ink">{messageStep(l).title}</span>
                  {od !== null && (
                    <span className="block whitespace-nowrap text-[11px] text-muted">
                      {od > 0 ? `due ${od}d ago` : 'due today'}
                    </span>
                  )}
                </span>
              </Row>
            )
          })}
        </ActionCard>

        <ActionCard
          title="Warm contacts · no limit"
          count={warmList.length}
          accent="#F07316"
          empty="No warm contacts waiting."
        >
          {warmList.map((l) => (
            <Row key={l.id} lead={l} onSelect={onSelect}>
              <span className="whitespace-nowrap text-[11px] text-muted">
                {messageStep(l).title}
                {hasDraft(l) ? ' · drafted' : ' · awaiting draft'}
              </span>
            </Row>
          ))}
        </ActionCard>
      </div>
    </div>
  )
}

function ActionCard({ title, count, accent, empty, note, children }) {
  const hasItems = Array.isArray(children) ? children.length > 0 : Boolean(children)
  return (
    <div className="card">
      <div className="mb-3 flex items-center justify-between">
        <div className="text-sm font-semibold text-ink">{title}</div>
        <span
          className="rounded-full px-2 py-0.5 text-xs font-bold"
          style={{ backgroundColor: `${accent}22`, color: accent }}
        >
          {count}
        </span>
      </div>
      {note && <div className="-mt-1 mb-3 text-xs text-muted">{note}</div>}
      {hasItems ? (
        <div className="max-h-80 space-y-1 overflow-y-auto pr-1">{children}</div>
      ) : (
        <div className="py-8 text-center text-sm text-muted">{empty}</div>
      )}
    </div>
  )
}

function Row({ lead, onSelect, children }) {
  const name = leadName(lead)
  const stage = STAGE_BY_KEY[stageOf(lead)]
  return (
    <button
      onClick={() => onSelect(lead)}
      className="flex w-full items-center justify-between gap-3 rounded-lg border border-line/40 bg-panel2/30 px-3 py-2 text-left transition-colors hover:border-accent/50 hover:bg-panel2/60"
    >
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-ink">{lead.business_name}</div>
        <div className="truncate text-xs text-muted">
          {[name || null, lead.city].filter(Boolean).join(' · ') || '—'}
          {stage && (
            <span className="ml-2" style={{ color: stage.color }}>
              {stage.label}
            </span>
          )}
        </div>
      </div>
      {children}
    </button>
  )
}
