import { ArchiveRestore, Bot, Plus, ShieldCheck, Terminal } from 'lucide-react'
import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { AcpRemovedAgentDto } from '@sillage/protocol'
import { AgentIcon } from '../components/AgentIcon'
import { AgentList } from '../components/acp-agents/AgentList'
import { CommandDialog } from '../components/acp-agents/CommandDialog'
import { InstallDialog } from '../components/acp-agents/InstallDialog'
import { RegistryDialog } from '../components/acp-agents/RegistryDialog'
import { HeaderAction, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { Button, EmptyState, Tabs } from '../components/ui'
import { LoadError } from '../components/ui/Loading'
import { useAcpAgents } from '../lib/acp-agents'
import { formatDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { useCurrentUser } from '../lib/session'

/** The agents an administrator adds beyond the built-in CLIs (docs/ACP-AGENTS.md), and those removed since. */
export function OtherAgentsPage() {
  const t = useTranslate()
  const { data: me } = useCurrentUser()
  const isAdmin = me?.isAdmin === true
  const { data, error, refetch } = useAcpAgents(isAdmin)
  const [params, setParams] = useSearchParams()
  /** How an agent is being added, or a removed one brought back. */
  const [adding, setAdding] = useState<{ from: 'registry' | 'command'; removed?: AcpRemovedAgentDto } | null>(null)
  const close = () => setAdding(null)

  if (!isAdmin) {
    return <EmptyState icon={<ShieldCheck size={22} />} title={t('secrets.adminOnly.title')} description={t('acp.settings.adminOnly')} />
  }

  const added = !data ? null : data.agents.length > 0
    ? <AgentList agents={data.agents} />
    : <EmptyState icon={<Bot size={22} />} title={t('acp.list.empty.title')} description={t('acp.list.empty.description')} />
  const tab = params.get('section') === 'removed' ? 'removed' : 'added'
  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader title={t('acp.settings.title')} description={t('acp.settings.description')} hint={t('acp.settings.hint')}
        action={<>
          <HeaderAction icon={<Plus size={15} />} label={t('acp.list.registry')} onClick={() => setAdding({ from: 'registry' })} />
          <HeaderAction variant="secondary" icon={<Terminal size={15} />} label={t('acp.list.add')} onClick={() => setAdding({ from: 'command' })} />
        </>} />
      {error && !data ? <LoadError layout="page" retry={refetch} /> : null}
      {data && data.removed.length > 0 ? (
        <Tabs label={t('acp.settings.title')} pinned="phone" value={tab} onChange={(next) => setParams(next === 'added' ? {} : { section: next }, { replace: true })}
          tabs={[{ value: 'added', label: t('acp.list.added') }, { value: 'removed', label: t('acp.list.removed') }]}>
          {tab === 'added' ? added : (
            <SettingsGroup>
              {data.removed.map((agent) => (
                <SettingsRow key={agent.key} icon={<AgentIcon agent={agent.key} size={18} />} title={agent.name}
                  detail={<span className="block whitespace-normal">
                    {t('acp.list.removedOn', { date: formatDate(agent.removedAt) })}
                    <span className="block">{t('acp.list.uses', { conversations: agent.conversations, tokens: agent.tokens, schedules: agent.schedules })}</span>
                  </span>}>
                  <Button size="sm" variant="secondary" icon={<ArchiveRestore size={14} />} onClick={() => setAdding({ from: agent.registryId ? 'registry' : 'command', removed: agent })}>{t('acp.list.restore')}</Button>
                </SettingsRow>
              ))}
            </SettingsGroup>
          )}
        </Tabs>
      ) : added}
      {adding?.from === 'command' ? <CommandDialog removed={adding.removed} onClose={close} /> : null}
      {adding?.from === 'registry' ? adding.removed?.registryId
        ? <InstallDialog registryId={adding.removed.registryId} removed={adding.removed} onClose={close} onCommand={() => setAdding({ ...adding, from: 'command' })} />
        : <RegistryDialog onClose={close} /> : null}
    </div>
  )
}
