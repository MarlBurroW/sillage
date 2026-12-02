import { Link } from 'react-router-dom'
import type { PersonalBrowserStatusDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useInstallPersonalBrowserTools } from '../../lib/personal-browser'
import { useBrowserStatus } from '../../lib/browsers'
import { useCurrentUser } from '../../lib/session'
import { useProjects } from '../../lib/projects'
import { Banner, Button, InfoHint } from '../ui'

/** Readiness is distinct from extension connectivity: pairing does not install or enable tools. */
export function PersonalBrowserTools({ status }: { status: PersonalBrowserStatusDto }) {
  const t = useTranslate()
  const { data: user } = useCurrentUser()
  const { data: installed } = useBrowserStatus()
  const { data: projects } = useProjects()
  const canConfigure = status.projectId ? projects?.find(project => project.id === status.projectId)?.isOwner === true : user?.isAdmin === true
  const install = useInstallPersonalBrowserTools()
  const settings = status.projectId ? `/p/${status.projectId}?section=agents` : '/settings/outils-agents'
  if (status.toolsInstalled && status.toolsEnabled) return null
  return (
    <div className="flex shrink-0 flex-col gap-2 border-b border-line px-3 py-2 text-xs" data-personal-browser-tools>
      {!status.toolsInstalled ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex-1 text-ink-soft">{t(installed?.installing ? 'personalBrowser.tools.installing' : 'personalBrowser.tools.missing')}</span>
          {user?.isAdmin ? <Button size="sm" variant="secondary" busy={install.isPending || installed?.installing} onClick={() => install.mutate()}>{t('agentTools.browser.install')}</Button>
            : <InfoHint label={t('personalBrowser.tools.missing')}>{t('personalBrowser.tools.admin')}</InfoHint>}
        </div>
      ) : null}
      {!status.toolsEnabled ? (
        <div className="flex items-center gap-2">
          <span className="flex-1 text-ink-soft">{t('personalBrowser.tools.disabled')}</span>
          {canConfigure ? <Link to={settings} className="rounded px-2 py-2 font-medium text-accent hover:underline focus-visible:outline-2 focus-visible:outline-accent">{t('personalBrowser.tools.settings')}</Link> : null}
          <InfoHint label={t('personalBrowser.tools.disabled')}>{t('personalBrowser.tools.enableHint')}</InfoHint>
        </div>
      ) : null}
      {install.error || installed?.error ? <Banner tone="critical">{install.error?.message ?? installed?.error}</Banner> : null}
    </div>
  )
}
