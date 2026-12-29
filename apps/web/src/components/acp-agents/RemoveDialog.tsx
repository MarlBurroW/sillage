import { useNavigate } from 'react-router-dom'
import type { AcpAgentDto } from '@sillage/protocol'
import { OTHER_AGENTS_PATH, isInstalling, useRemoveAcpAgent } from '../../lib/acp-agents'
import { ApiRequestError } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Banner, ConfirmDialog, RowCause } from '../ui'

/** Asks before an agent goes, or says what holds it. */
export function RemoveDialog({ agent, onClose }: { agent: AcpAgentDto; onClose: () => void }) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const navigate = useNavigate()
  const { mutate, isPending, error } = useRemoveAcpAgent()
  const busy = agent.runningTurns > 0
  const installing = isInstalling(agent)
  // The turns of that moment, which `agent` counts from then on. Without any, "wait for it to finish" would not say
  // what it waits for.
  const held = error instanceof ApiRequestError && error.code === 'agent_busy' ? error.params : null
  const waits = busy || installing
  const stopped = busy ? t('error.agent_busy', { agent: agent.name, turns: agent.runningTurns })
    : installing ? t('acp.remove.inUse', { agent: agent.name })
      : error && !held?.turns ? held ? t('acp.remove.inUse', { agent: agent.name }) : error.message : null
  return (
    <ConfirmDialog open onOpenChange={onClose} title={t('acp.remove.confirm', { agent: agent.name })} confirmLabel={t('acp.remove.action')} tone="critical"
      busy={isPending} confirmDisabled={busy || installing} onConfirm={() => mutate(agent.key, { onSuccess: () => { void navigate(OTHER_AGENTS_PATH) } })}>
      <p>{t('acp.remove.body')}</p>
      <p>{t(agent.source === 'registry' ? 'acp.remove.deleted.registry' : 'acp.remove.deleted')}</p>
      {!stopped ? null : phone ? <Banner tone={waits ? 'caution' : 'critical'}>{stopped}</Banner> : <RowCause live tone={waits ? 'caution' : 'critical'}>{stopped}</RowCause>}
    </ConfirmDialog>
  )
}
