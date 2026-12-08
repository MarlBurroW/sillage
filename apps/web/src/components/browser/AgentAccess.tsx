import type { BrowserAgentAccessDto } from '@sillage/protocol'
import { useBrowserAgentAccess, useGiveBrowserAccess, useInstallBrowser } from '../../lib/browsers'
import { useTranslate, type MessageKey } from '../../lib/i18n'
import { Banner, Button, InfoHint } from '../ui'

/**
 * Whether the conversation's agent can act in the browser this panel shows (card #234). The
 * panel offered a browser to people whose agent had no tools to reach it, and nothing said so:
 * they signed in, asked the agent, and it went to another browser. Here the state stays in view,
 * with the one control that fixes it when there is one.
 */

/** What stands between the agent and this browser; null when nothing does. */
export type AgentAccessProblem = 'apply' | 'installing' | 'no_engine' | 'install_failed' | 'strict_mcp' | 'family_off'

export function accessProblem(access: BrowserAgentAccessDto | undefined): AgentAccessProblem | null {
  if (!access) return null
  if (!access.available) return access.reason
  // Its CLI runs without them: they came after it started.
  return access.warm && access.given === false ? 'apply' : null
}

const LABEL: Record<AgentAccessProblem, MessageKey> = {
  apply: 'browser.access.apply',
  installing: 'browser.access.installing',
  no_engine: 'browser.access.noEngine',
  install_failed: 'browser.access.failed',
  strict_mcp: 'browser.access.strict',
  family_off: 'browser.access.off',
}

const HINT: Record<AgentAccessProblem, MessageKey> = {
  apply: 'browser.access.apply.hint',
  installing: 'browser.access.installing.hint',
  no_engine: 'browser.access.noEngine.hint',
  install_failed: 'browser.access.failed.hint',
  strict_mcp: 'browser.access.strict.hint',
  family_off: 'browser.access.off.hint',
}

/** The banner, when something stands between the agent and this browser. */
export function AgentAccessBanner({ conversationId }: { conversationId: string }) {
  const t = useTranslate()
  const { data: access } = useBrowserAgentAccess(conversationId)
  const give = useGiveBrowserAccess(conversationId)
  const install = useInstallBrowser()
  const problem = accessProblem(access)
  if (!access || !problem) return null

  const action = problem === 'apply' && access.canApply
    ? <Button size="sm" variant="secondary" busy={give.isPending} onClick={() => give.mutate()} data-browser-give-access>{t('browser.access.apply.action')}</Button>
    : problem === 'no_engine' && access.canInstall
      ? <Button size="sm" variant="secondary" busy={install.isPending} onClick={() => install.mutate()} data-browser-install-engine>{t('browser.access.noEngine.action')}</Button>
      : problem === 'install_failed' && access.canInstall
        ? <Button size="sm" variant="secondary" busy={install.isPending} onClick={() => install.mutate()}>{t('browser.access.failed.action')}</Button>
        : null
  // Who may fix it when this viewer cannot: said in the hint rather than with a dead button.
  const hint = [
    t(HINT[problem]),
    problem === 'install_failed' && access.error ? access.error : null,
    problem === 'apply' && !access.canApply ? t('browser.access.apply.ownerOnly') : null,
    (problem === 'no_engine' || problem === 'install_failed') && !access.canInstall ? t('browser.access.adminOnly') : null,
  ].filter((part) => part !== null).join(' ')

  return (
    // Left-aligned even inside the centred empty state.
    <div className="w-full text-left" data-browser-agent-access={problem}>
      <Banner tone={problem === 'install_failed' ? 'critical' : problem === 'installing' ? 'info' : 'caution'}>
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          {/* The icon follows the last word rather than wrapping alone onto a line of its own. */}
          <span>
            {t(LABEL[problem])}
            <span className="ml-0.5 inline-flex align-middle"><InfoHint label={t('browser.access.why')}>{hint}</InfoHint></span>
          </span>
          {action}
        </span>
      </Banner>
    </div>
  )
}
