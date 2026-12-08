import { conversationPath, type BrowserDto } from '@sillage/protocol'
import { Eye, Globe, X } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { browserProfilePath, targetOf, useCloseBrowser } from '../../lib/browsers'
import { useTranslate } from '../../lib/i18n'
import { showBrowser } from '../../lib/panel'
import { useProjects } from '../../lib/projects'
import { Badge, Banner, ConfirmDialog, EmptyState, IconButton } from '../ui'

/** Every open browser, agent's or profile's: where it came from, what it shows, and a way to watch or close it. */
export function BrowsersList({ browsers }: { browsers: BrowserDto[] }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const close = useCloseBrowser()
  const { data: projects = [] } = useProjects()
  // Closing a browser an agent works in ends its work there: asked first, as the panel does (audit of card #234, n°11).
  const [closing, setClosing] = useState<BrowserDto | null>(null)

  if (browsers.length === 0) {
    return <EmptyState icon={<Globe size={22} />} title={t('browsers.empty.title')} description={t('browsers.empty.description')} />
  }

  return (
    <div className="flex flex-col gap-3">
      {close.error ? <Banner>{close.error.message}</Banner> : null}
      <ul className="flex flex-col gap-2">
        {browsers.map((browser) => {
          const tab = browser.tabs.find((entry) => entry.targetId === browser.activeTargetId) ?? browser.tabs[0]
          const project = projects.find((entry) => entry.id === browser.projectId)
          const open = () => {
            if (browser.profile) {
              navigate(browserProfilePath(browser.profile.id))
              return
            }
            navigate(conversationPath({ projectId: browser.projectId, id: browser.conversationId ?? '' }))
            showBrowser()
          }
          const origin = browser.profile ? t('browsers.profile', { name: browser.profile.name }) : browser.conversationTitle || t('services.conversation')
          return (
            <li key={browser.conversationId ?? browser.profile?.id} className="flex items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2.5">
              <Globe size={16} className="shrink-0 text-ink-faint" />
              <button type="button" onClick={open} className="min-w-0 flex-1 text-left">
                <span className="block truncate text-sm font-medium hover:text-accent">{tab?.title || tab?.url || t('browsers.blank')}</span>
                <span className="block truncate text-xs text-ink-faint">
                  {[project?.name, origin].filter(Boolean).join(' · ')}
                </span>
                {tab?.url ? <span className="block truncate font-mono text-[11px] text-ink-faint">{tab.url}</span> : null}
              </button>
              <div className="hidden shrink-0 items-center gap-2 sm:flex">
                {browser.tabs.length > 1 ? <Badge>{t('browsers.tabs', { count: browser.tabs.length })}</Badge> : null}
                {browser.profile && !browser.agentConnected ? null : (
                  <Badge tone={browser.agentConnected ? 'accent' : undefined}>
                    {browser.profile ? t(browser.agentConversationIds.length > 1 ? 'browsers.agents.other' : 'browsers.agents.one', { count: browser.agentConversationIds.length }) : t(browser.agentConnected ? 'browsers.agent.active' : 'browsers.agent.idle')}
                  </Badge>
                )}
              </div>
              <IconButton label={t('browsers.watch')} onClick={open}><Eye size={16} /></IconButton>
              <IconButton label={t('browser.close')} disabled={close.isPending}
                onClick={() => { if (browser.agentConnected) setClosing(browser); else close.mutate(targetOf(browser)) }}>
                <X size={16} />
              </IconButton>
            </li>
          )
        })}
      </ul>
      <ConfirmDialog
        open={closing !== null}
        onOpenChange={(open) => { if (!open) setClosing(null) }}
        title={t('browser.closeInUse.title')}
        confirmLabel={t('browser.closeInUse.confirm')}
        tone="critical"
        busy={close.isPending}
        onConfirm={() => { if (closing) close.mutate(targetOf(closing), { onSuccess: () => setClosing(null) }) }}
      >
        <p>{t('browser.closeInUse.body')}</p>
      </ConfirmDialog>
    </div>
  )
}
