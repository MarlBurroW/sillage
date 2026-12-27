import type { ComponentProps } from 'react'
import type { AcpCheckStage, AcpFailure } from '@sillage/protocol'
import type { CheckOutcome } from '../../lib/acp-agents'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { Banner, ClampedBlock } from '../ui'

const FAILED: Record<AcpCheckStage, MessageKey> = {
  command: 'acp.check.failed.command',
  start: 'acp.check.failed.start',
  initialize: 'acp.check.failed.initialize',
  session: 'acp.check.failed.session',
}

const TONES: Record<CheckOutcome['outcome'], ComponentProps<typeof Banner>['tone']> = {
  ready: 'positive',
  sign_in: 'caution',
  protocol: 'critical',
  failed: 'critical',
}

/**
 * What starting an agent gave, in one sentence, then its cause as the machine and the agent put it:
 * in English, redacted by the server, and for administrators only.
 */
export function CheckResult({ check, failure = check.outcome === 'failed' ? check.failure : null }: {
  check: CheckOutcome
  /** What the agent kept of it, which says more than a sign-in or a version alone. */
  failure?: AcpFailure | null
}) {
  const t = useTranslate()
  const sentence = () => {
    switch (check.outcome) {
      case 'ready':
        return t('acp.check.ready')
      case 'sign_in':
        return t('acp.check.signIn')
      case 'protocol':
        return check.offered === null ? t('acp.check.protocol.other') : t('acp.check.protocol', { version: check.offered })
      case 'failed':
        return t(FAILED[check.failure.stage])
    }
  }
  return (
    <Banner tone={TONES[check.outcome]}>
      <span className="block">{sentence()}</span>
      {failure ? (
        <span className="mt-1 flex flex-col gap-1 font-mono text-xs whitespace-pre-wrap break-words">
          {failure.message}
          {failure.stderr ? (
            <details>
              <summary className="w-fit cursor-pointer py-1 font-sans phone:hit">{t('acp.check.output')}</summary>
              <ClampedBlock max="12rem" title={t('acp.check.output')}>{failure.stderr}</ClampedBlock>
            </details>
          ) : null}
        </span>
      ) : null}
    </Banner>
  )
}
