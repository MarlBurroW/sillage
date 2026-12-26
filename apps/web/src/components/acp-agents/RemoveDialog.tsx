import { useNavigate } from 'react-router-dom'
import type { AcpAgentDto } from '@sillage/protocol'
import { OTHER_AGENTS_PATH, isInstalling, useRemoveAcpAgent } from '../../lib/acp-agents'
import { ApiRequestError } from '../../lib/api'
import { useTranslate } from '../../lib/i18n'
import { Banner, ConfirmDialog } from '../ui'

/** Asks before an agent goes, or says what holds it. */
export function RemoveDialog({ agent, onClose }: { agent: AcpAgentDto; onClose: () => void }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { mutate, isPending, error } = useRemoveAcpAgent()
  const busy = agent.runningTurns > 0
  const installing = isInstalling(agent)
  // The turns of that moment, which `agent` counts from then on. Without any, "wait for it to finish" would not say
  // what it waits for.
  const held = error instanceof ApiRequestError && error.code === 'agent_busy' ? error.params : null
  return (
    <ConfirmDialog open onOpenChange={onClose} title={t('acp.remove.confirm', { agent: agent.name })} confirmLabel={t('acp.remove.action')} tone="critical"
      busy={isPending} confirmDisabled={busy || installing} onConfirm={() => mutate(agent.key, { onSuccess: () => { void navigate(OTHER_AGENTS_PATH) } })}>
      <p>{t('acp.remove.body')}</p>
      <p>{t(agent.source === 'registry' ? 'acp.remove.deleted.registry' : 'acp.remove.deleted')}</p>
      {busy ? <Banner tone="caution">{t('error.agent_busy', { agent: agent.name, turns: agent.runningTurns })}</Banner>
        : installing ? <Banner tone="caution">{t('acp.remove.inUse', { agent: agent.name })}</Banner>
          : error && !held?.turns ? <Banner>{held ? t('acp.remove.inUse', { agent: agent.name }) : error.message}</Banner> : null}
    </ConfirmDialog>
  )
}
