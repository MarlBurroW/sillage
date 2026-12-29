import { conversationPath, type BrowserDto } from '@sillage/protocol'
import { Eye, Globe, X } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { browserProfilePath, targetOf, useCloseBrowser } from '../../lib/browsers'
import { useTranslate } from '../../lib/i18n'
import { showBrowser } from '../../lib/panel'
import { useProjects } from '../../lib/projects'
import { ConfirmDialog, DataTable, IconButton, ListCard, RowCause, StateTile, TableName } from '../ui'
import { Whereabouts } from './Whereabouts'

const keyOf = (browser: BrowserDto) => browser.conversationId ?? browser.profile?.id ?? ''

/** Every open browser, agent's or profile's, on larger screens: `BrowsersList` on a phone. */
export function BrowsersCard({ browsers }: { browsers: BrowserDto[] }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const close = useCloseBrowser()
  const { data: projects = [] } = useProjects()
  // Closing a browser an agent works in ends its work there: asked first, as the panel does (audit of card #234, n°11).
  const [closing, setClosing] = useState<BrowserDto | null>(null)
  if (browsers.length === 0) return <StateTile icon={<Globe size={20} />} title={t('browsers.empty.title')} text={t('browsers.empty.description')} />

  const watch = (browser: BrowserDto) => {
    if (browser.profile) return void navigate(browserProfilePath(browser.profile.id))
    void navigate(conversationPath({ projectId: browser.projectId, id: browser.conversationId ?? '' }))
    showBrowser()
  }
  const refused = (browser: BrowserDto) => close.isError && JSON.stringify(close.variables) === JSON.stringify(targetOf(browser))
  const tabOf = (browser: BrowserDto) => browser.tabs.find((entry) => entry.targetId === browser.activeTargetId) ?? browser.tabs[0]
  return <>
    <ListCard content="bare" aria-label={t('services.tab.browsers')}>
      <DataTable<BrowserDto> tall head={false} label={t('services.tab.browsers')} name="name" rows={browsers} rowKey={keyOf} line={(browser) => ({ onOpen: () => watch(browser), data: { 'data-browser': keyOf(browser) } })}
        below={(browser) => (refused(browser) ? <RowCause tone="critical" live>{close.error?.message}</RowCause> : null)}
        columns={[
          { id: 'icon', label: t('desk.table.kind'), silent: true, width: '1rem', cell: () => <Globe size={16} aria-hidden="true" /> },
          { id: 'name', label: t('services.name'), width: 'minmax(0, 1.5fr)', cell: (browser) => { const tab = tabOf(browser); return <TableName name={tab?.title || tab?.url || t('browsers.blank')} detail={tab?.title ? tab.url : null} /> } },
          { id: 'tabs', label: t('browsers.tabs.label'), width: 'minmax(4.75rem, 0.3fr)', figures: true, from: 700, cell: (browser) => (browser.tabs.length > 1 ? t('browsers.tabs', { count: browser.tabs.length }) : t('browsers.tabs.one')) },
          {
            id: 'project', label: t('services.project'), width: 'minmax(0, 1fr)', from: 640,
            cell: (browser) => {
              const project = projects.find((entry) => entry.id === browser.projectId)
              return <Whereabouts project={project} projectId={project?.id ?? null} name={project?.name ?? null} conversationId={browser.profile ? null : browser.conversationId}
                source={browser.profile ? t('browsers.profile', { name: browser.profile.name }) : browser.conversationTitle || t('services.conversation')} />
            },
          },
          {
            id: 'agent', label: t('browsers.agent.label'), width: 'minmax(8.75rem, 0.5fr)', from: 820,
            cell: (browser) => <span className={browser.agentConnected ? undefined : 'text-ink-faint'}>{browser.profile && browser.agentConnected
              ? t(browser.agentConversationIds.length > 1 ? 'browsers.agents.other' : 'browsers.agents.one', { count: browser.agentConversationIds.length })
              : t(browser.agentConnected ? 'browsers.agent.active' : 'browsers.agent.idle')}</span>,
          },
          {
            id: 'keys', label: t('desk.table.keys'), silent: true, keys: 2, align: 'end',
            cell: (browser) => <>
              <IconButton size="sm" label={t('browsers.watch')} onClick={() => watch(browser)}><Eye size={16} /></IconButton>
              <IconButton size="sm" label={t('browser.close')} disabled={close.isPending} onClick={() => { if (browser.agentConnected) setClosing(browser); else close.mutate(targetOf(browser)) }}><X size={16} /></IconButton>
            </>,
          },
        ]} />
    </ListCard>
    <ConfirmDialog open={closing !== null} onOpenChange={(open) => { if (!open) setClosing(null) }} title={t('browser.closeInUse.title')} confirmLabel={t('browser.closeInUse.confirm')} tone="critical" busy={close.isPending}
      onConfirm={() => { if (closing) close.mutate(targetOf(closing), { onSuccess: () => setClosing(null) }) }}>
      <p>{t('browser.closeInUse.body')}</p>
    </ConfirmDialog>
  </>
}
