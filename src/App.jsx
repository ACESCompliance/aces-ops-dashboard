import { useCallback, useEffect, useState } from 'react'
import Login from './components/Login'
import TopBar from './components/TopBar'
import MetricsRow from './components/MetricsRow'
import AuditActivity from './components/AuditActivity'
import LeadPipeline from './components/LeadPipeline'
import GeoBreakdown from './components/GeoBreakdown'
import WorkflowHealth from './components/WorkflowHealth'
import WebsiteRequests from './components/WebsiteRequests'
import AppHealth from './components/AppHealth'
import ActionsGenerated from './components/ActionsGenerated'
import CRM from './components/crm/CRM'
import Home from './components/Home'
import SitesList from './components/SitesList'
import SiteProfile from './components/SiteProfile'
import AuditsList from './components/AuditsList'
import AuditDetail from './components/AuditDetail'
import Trends from './components/Trends'
import Outreach from './components/Outreach'
import ApproveEmails from './components/ApproveEmails'
import { SectionHeader } from './components/ui'
import { isAuthed } from './lib/auth'
import { fetchData } from './lib/api'
import { derive } from './lib/derive'
import { useRoute, href } from './lib/router'

// v2 (Oct 2026): Home + CRM are the business. Everything from the OSHA-audit era
// lives under "v1 Archive" — kept for reference, not for daily work.
const TABS = [
  { key: '', label: 'Home' },
  { key: 'crm', label: 'CRM' },
  { key: 'approve', label: 'Approve Emails' },
  { key: 'legacy', label: 'v1 Archive' },
]
const LEGACY_SECTIONS = new Set(['legacy', 'sites', 'audits', 'trends', 'outreach'])
const LEGACY_SUBNAV = [
  { key: 'legacy', label: 'Overview' },
  { key: 'sites', label: 'Sites' },
  { key: 'audits', label: 'Audits' },
  { key: 'trends', label: 'Trends' },
  { key: 'outreach', label: 'Email Queue' },
]

export default function App() {
  const [authed, setAuthed] = useState(isAuthed())
  const route = useRoute()
  const [data, setData] = useState(null)
  const [fetchedAt, setFetchedAt] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const raw = await fetchData()
      setData(derive(raw))
      setFetchedAt(raw.fetchedAt)
    } catch (e) {
      console.error(e)
      setError(e.message || 'Failed to load data')
    } finally {
      setLoading(false)
    }
  }, [])

  const onLegacy = LEGACY_SECTIONS.has(route[0] || '')
  useEffect(() => {
    if (authed && onLegacy && !data) refresh()
  }, [authed, onLegacy, data, refresh])

  if (!authed) return <Login onSuccess={() => setAuthed(true)} />

  const section = route[0] || ''
  const id = route[1] || null
  const activeTab = LEGACY_SECTIONS.has(section) ? 'legacy' : ['crm', 'approve'].includes(section) ? section : ''
  const isLegacy = LEGACY_SECTIONS.has(section)

  return (
    <div className="min-h-screen">
      <TopBar onRefresh={refresh} loading={loading} fetchedAt={fetchedAt} />

      {/* Primary navigation */}
      <nav className="sticky top-[57px] z-[5] border-b border-line/60 bg-bg/80 backdrop-blur">
        <div className="mx-auto flex max-w-[1400px] gap-1 px-4 md:px-6">
          {TABS.map((t) => (
            <a
              key={t.key}
              href={href(t.key)}
              className={`relative px-4 py-3 text-sm font-semibold no-underline transition-colors ${
                activeTab === t.key ? 'text-accent' : 'text-muted hover:text-ink'
              }`}
            >
              {t.label}
              {activeTab === t.key && (
                <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-accent" />
              )}
            </a>
          ))}
        </div>
      </nav>

      <main className="mx-auto max-w-[1400px] space-y-8 px-4 py-6 md:px-6">
        {error && (
          <div className="rounded-lg border border-bad/40 bg-bad/10 px-4 py-3 text-sm text-bad">
            <strong>Couldn’t load data:</strong> {error}
            <div className="mt-1 text-xs text-muted">
              Make sure the Netlify function has SUPABASE_SERVICE_ROLE_KEY set. Locally, run with{' '}
              <code>netlify dev</code>.
            </div>
          </div>
        )}

        {section === '' && <Home />}
        {section === 'crm' && <CRM />}
        {section === 'approve' && <ApproveEmails />}

        {isLegacy && (
          <>
            <div className="rounded-lg border border-line/60 bg-panel/60 px-4 py-3 text-xs text-muted">
              <strong className="text-ink">v1 Archive.</strong> OSHA-audit era data (warehouse leads,
              audits, cold-email queue). Kept for reference; nothing here drives the current practice.
            </div>
            <div className="inline-flex flex-wrap rounded-lg border border-line/60 bg-panel/60 p-1">
              {LEGACY_SUBNAV.map((t) => (
                <a
                  key={t.key}
                  href={href(t.key)}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium no-underline transition-colors ${
                    section === t.key ? 'bg-accent/20 text-accent' : 'text-muted hover:text-ink'
                  }`}
                >
                  {t.label}
                </a>
              ))}
            </div>
          </>
        )}

        {isLegacy && !data && loading && (
          <div className="py-24 text-center text-muted">Loading archive…</div>
        )}

        {isLegacy && data && (
          <>
            {section === 'sites' && !id && <SitesList sites={data.detail.sites} />}
            {section === 'sites' && id && <SiteProfile site={data.detail.siteById[id]} />}
            {section === 'audits' && !id && (
              <AuditsList audits={data.detail.audits} sites={data.detail.sites} />
            )}
            {section === 'audits' && id && <AuditDetail audit={data.detail.auditById[id]} />}
            {section === 'trends' && <Trends trends={data.trends} sites={data.detail.sites} />}
            {section === 'outreach' && <Outreach o={data.outreach} />}

            {section === 'legacy' && (
              <>
                <section>
                  <SectionHeader>Metrics (v1)</SectionHeader>
                  <MetricsRow m={data.metrics} outreach={data.outreach} />
                </section>
                <section>
                  <SectionHeader>Audit Activity</SectionHeader>
                  <AuditActivity a={data.auditActivity} />
                </section>
                <section>
                  <SectionHeader>Lead Pipeline (v1 leads)</SectionHeader>
                  <LeadPipeline p={data.leadPipeline} />
                </section>
                <section>
                  <SectionHeader>Geographic Breakdown</SectionHeader>
                  <GeoBreakdown geo={data.geo} />
                </section>
                <section>
                  <SectionHeader>n8n Workflow Health</SectionHeader>
                  <WorkflowHealth w={data.workflow} />
                </section>
                <section>
                  <SectionHeader>Website · Consultation Requests</SectionHeader>
                  <WebsiteRequests website={data.website} />
                </section>
                <section>
                  <SectionHeader>App Health Monitor</SectionHeader>
                  <AppHealth health={data.health} workflow={data.workflow} fetchedAt={fetchedAt} />
                </section>
                <section>
                  <SectionHeader>Actions Generated</SectionHeader>
                  <ActionsGenerated actions={data.actions} />
                </section>
              </>
            )}
          </>
        )}

        <footer className="pt-4 text-center text-xs text-muted">
          ACES Compliance Systems · buying your time back · founder dashboard
        </footer>
      </main>
    </div>
  )
}
