import type { AcpAgentDto, CliInstallStateDto } from '@sillage/protocol'
import { translateError, useTranslate } from '../../lib/i18n'
import { AgentInstallProgress } from '../AgentInstallProgress'
import { Banner, ClampedBlock } from '../ui'

type Failed = Extract<CliInstallStateDto, { status: 'failed' }>

/** An installation on its way, or why the last one did not go through; nothing once it did. */
export function InstallProgress({ agent: { name, installState } }: { agent: AcpAgentDto }) {
  const t = useTranslate()
  switch (installState.status) {
    case 'idle':
      return null
    case 'queued':
      return <p role="status" className="text-sm text-ink-soft">{t('cliUpdates.waitingInstall')}</p>
    case 'failed':
      return <Failure failed={installState} />
    case 'running': {
      const { version, stage, current } = installState
      const detail = stage === 'check' ? t('acp.install.checking')
        : stage === 'scripts' && current ? t('acp.install.scripts.running', { packages: current })
          // A package, a size or a line of uv: each says by itself what it is.
          : current ?? t('acp.install.starting')
      return <AgentInstallProgress label={name} version={version} progress={installState} detail={detail} />
    }
  }
}

/** In one sentence, then as npm, uv, the agent or the server put it: in English, and redacted by the server. */
function Failure({ failed: { code, error, params } }: { failed: Failed }) {
  const t = useTranslate()
  const cause = code ? params?.reason : error
  return (
    <Banner>
      <span className="block break-words">{code ? translateError(code, error, params) : t('acp.install.failed')}</span>
      {cause ? <ClampedBlock max="12rem" title={t('acp.install.failed')} className="mt-1 font-mono text-xs break-words whitespace-pre-wrap">{cause}</ClampedBlock> : null}
    </Banner>
  )
}
