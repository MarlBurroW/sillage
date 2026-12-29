import { CircleCheck } from 'lucide-react'
import type { ComponentProps } from 'react'
import type { AcpCheckStage, AcpFailure } from '@sillage/protocol'
import type { CheckOutcome } from '../../lib/acp-agents'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Banner, ClampedBlock, RowCause } from '../ui'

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

/** What a check gave, in one sentence. */
export const checkSentence = (check: CheckOutcome, t: ReturnType<typeof useTranslate>): string => {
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

/**
 * The same on larger screens, under the line or the form it is about. `standing`: under a line that
 * already says what a sign-in would; only what the agent said about it is left to tell.
 */
export function CheckCause({ check, failure = check.outcome === 'failed' ? check.failure : null, standing = false }: { check: CheckOutcome; failure?: AcpFailure | null; standing?: boolean }) {
  const t = useTranslate()
  const told = standing && check.outcome === 'sign_in'
  if (told && !failure) return null
  return (
    <RowCause live={!standing} tone={check.outcome === 'sign_in' ? 'caution' : check.outcome === 'ready' ? 'info' : 'critical'}
      icon={check.outcome === 'ready' ? <CircleCheck size={14} aria-hidden="true" className="text-positive" /> : undefined}
      output={failure?.stderr ? { text: failure.stderr, label: t('acp.check.output') } : undefined}>
      {told ? null : <span className="block">{checkSentence(check, t)}</span>}
      {failure ? <span className="block font-mono text-xs break-words whitespace-pre-wrap">{failure.message}</span> : null}
    </RowCause>
  )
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
  const phone = usePhoneLayout()
  if (!phone) return <CheckCause check={check} failure={failure} />
  const said = checkSentence(check, t)
  return (
    <Banner tone={TONES[check.outcome]}>
      <span className="block">{said}</span>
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
