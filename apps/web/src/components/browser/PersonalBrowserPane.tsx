import { CircleCheck, Globe, Laptop, Link2, LoaderCircle, Pause, Play, Unplug, WifiOff } from 'lucide-react'
import { Link } from 'react-router-dom'
import type { PersonalBrowserStatusDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useDisconnectPersonalBrowser, usePausePersonalBrowser, useReleaseBrowserDevice } from '../../lib/personal-browser'
import { PanelEmptyState } from '../panel/PanelEmptyState'
import { Banner, Button, IconButton, InfoHint, cx } from '../ui'
import { PersonalBrowserTools } from './PersonalBrowserTools'

export function PersonalBrowserPane({ conversationId, status, error }: {
  conversationId: string
  status: PersonalBrowserStatusDto
  error?: string
}) {
  const t = useTranslate()
  const pause = usePausePersonalBrowser(conversationId)
  const disconnect = useDisconnectPersonalBrowser(conversationId)
  const release = useReleaseBrowserDevice(conversationId)
  const browser = status.browser
  const failure = error ?? pause.error?.message ?? disconnect.error?.message ?? release.error?.message
  const state = error ? 'unknown' : !browser?.connected ? 'offline' : browser.paused ? 'paused' : browser.tabs.length ? 'ready' : 'noTabs'
  const StateIcon = state === 'offline' || state === 'unknown' ? WifiOff : state === 'paused' ? Pause : state === 'ready' ? CircleCheck : Globe

  return (
    <div data-personal-browser className="flex min-h-0 flex-1 flex-col">
      {failure ? <Banner tone="critical">{failure}</Banner> : null}
      {status.deviceDestination ? (
        <PanelEmptyState>
          <Laptop size={28} className={status.deviceDestination.active ? 'text-accent' : 'text-ink-faint'} />
          <p role="status" className="text-sm font-medium">{t(status.deviceDestination.active ? 'devices.controlled' : 'devices.ended')}</p>
          {status.deviceDestination.deviceName && <span className="text-xs text-ink-soft">{status.deviceDestination.deviceName}</span>}
          {status.deviceDestination.title && <span className="max-w-full truncate text-sm">{status.deviceDestination.title}</span>}
          <Button size="sm" variant="secondary" busy={release.isPending} onClick={() => release.mutate()}>{t('devices.release')}</Button>
          <Link to="/settings/navigateurs" className="text-sm text-accent hover:underline">{t('devices.manage')}</Link>
        </PanelEmptyState>
      ) : !browser ? (
        <PanelEmptyState>
          <Laptop size={32} strokeWidth={1.4} className="text-accent" />
          <div className="flex items-center gap-1.5">
            <h3 className="text-sm font-medium">{t('devices.title')}</h3>
            <InfoHint label={t('personalBrowser.about')}>{t('devices.availabilityHint')}</InfoHint>
          </div>
          <Link to="/settings/navigateurs" className="inline-flex items-center gap-2 text-sm font-medium text-accent hover:underline"><Link2 size={15} />{t('devices.manage')}</Link>
          <span className="text-xs text-ink-faint">{t('personalBrowser.compatibility')}</span>
        </PanelEmptyState>
      ) : (
        <>
          <div className="flex items-center gap-2 border-b border-line px-3 py-3">
            <Laptop size={19} className="shrink-0 text-ink-soft" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{browser.name}</p>
              <p role="status" className={cx('mt-0.5 flex items-center gap-1.5 text-xs', state === 'ready' ? 'text-positive' : state === 'paused' ? 'text-caution' : 'text-ink-faint')}>
                <StateIcon size={12} />{t(`personalBrowser.state.${state}`)}
              </p>
            </div>
            <IconButton size="sm" label={t(browser.paused ? 'personalBrowser.resume' : 'personalBrowser.pause')}
              disabled={Boolean(error) || !browser.connected || pause.isPending || disconnect.isPending}
              onClick={() => pause.mutate(!browser.paused)}>
              {pause.isPending ? <LoaderCircle size={16} className="motion-safe:animate-spin" /> : browser.paused ? <Play size={16} /> : <Pause size={16} />}
            </IconButton>
            <IconButton size="sm" label={t('personalBrowser.disconnect')} disabled={disconnect.isPending || pause.isPending}
              onClick={() => disconnect.mutate()}>
              <Unplug size={16} />
            </IconButton>
          </div>
          <PersonalBrowserTools status={status} />
          {browser.tabs.length ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <div className="flex items-center gap-1 px-3 py-2 text-xs text-ink-faint">
                <span>{t(browser.tabs.length === 1 ? 'personalBrowser.tabs.one' : 'personalBrowser.tabs.other', { count: browser.tabs.length })}</span>
                <InfoHint label={t('personalBrowser.tabs.help')}>{t('personalBrowser.tabs.description')}</InfoHint>
              </div>
              <ul aria-label={t('browser.tabs')} className="px-3 pb-3">
                {browser.tabs.map((tab) => (
                  <li key={tab.targetId} className="flex items-start gap-2.5 border-l-2 border-accent/40 px-3 py-2.5 [&+li]:mt-2">
                    <Globe size={15} className="mt-0.5 shrink-0 text-ink-faint" />
                    <div className="min-w-0">
                      <p className="truncate text-sm" title={tab.title || tab.url}>{tab.title || t('personalBrowser.untitledTab')}</p>
                      <p className="truncate text-xs text-ink-faint" title={tab.url}>{tab.url}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <PanelEmptyState>
              <Globe size={26} strokeWidth={1.4} className="text-ink-faint" />
              <p className="max-w-60 text-sm text-ink-soft">{t(browser.connected ? 'personalBrowser.selectTabs' : 'personalBrowser.reconnect')}</p>
            </PanelEmptyState>
          )}
          <div className="flex shrink-0 items-center gap-2 border-t border-line px-3 py-2 text-xs text-ink-faint">
            <Laptop size={14} className="shrink-0" />
            <span className="flex-1">{t('personalBrowser.watchLocally')}</span>
            <InfoHint label={t('personalBrowser.about')}>{t('personalBrowser.about.description')}</InfoHint>
          </div>
        </>
      )}
    </div>
  )
}

