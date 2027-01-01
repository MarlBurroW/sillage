import { MonitorOff, RefreshCw, Settings2 } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { followKey } from '../../lib/machine-follow'
import { useNavModel } from '../nav/nav-model'
import { Menu, MenuItem, MenuLabel, MenuSeparator, ScreenButton, type BarKey } from '../ui'

/** One place to see which sources are missing, even if the project rail is folded.
 * Leave a healthy wall alone, including when a link is just catching up. */
export function useActivityLinks(): BarKey | null {
  const { remote, feeds } = useNavModel()
  const t = useTranslate()
  const navigate = useNavigate()
  const client = useQueryClient()
  const failures = [...remote.failures, ...feeds.flatMap((feed, i) => feed.error ? [{
    link: remote.sources[i]!.link, error: feed.error, retry: () => { void client.refetchQueries({ queryKey: followKey(feed.id) }) },
  }] : [])]
  if (!failures.length && !remote.error && !remote.legacy.length) return null
  return {
    id: 'machines', label: t('machines.incomplete'), icon: <MonitorOff size={18} className="text-caution" />,
    menu: <>
      <MenuLabel>{t('machines.incomplete')}</MenuLabel>
      {remote.error && <MenuItem icon={<RefreshCw size={16} />} onSelect={() => { void remote.retry() }}>{t('machines.loadError')}</MenuItem>}
      {failures.map(({ link, error, retry }) =>
        <MenuItem key={link.id} icon={<RefreshCw size={16} />} onSelect={retry} hint={t('machines.retry')}>
          <span className="min-w-0 max-w-56">
            <bdi className="block truncate">{link.name}</bdi>
            <span className="block whitespace-normal text-xs text-ink-soft">{error.message}</span>
          </span>
        </MenuItem>)}
      {remote.legacy.map(link => <MenuItem key={link.id} onSelect={() => navigate('/settings/machines')}>
        <span className="min-w-0 max-w-56">
          <bdi className="block truncate">{link.name}</bdi>
          <span className="block whitespace-normal text-xs text-ink-soft">{t('machines.upgradeForActivity')}</span>
        </span>
      </MenuItem>)}
      <MenuSeparator />
      <MenuItem icon={<Settings2 size={16} />} onSelect={() => navigate('/settings/machines')}>{t('features.machines')}</MenuItem>
    </>,
  }
}

export function PhoneActivityLinks() {
  const key = useActivityLinks()
  return key ? <Menu trigger={<ScreenButton label={key.label}>{key.icon}</ScreenButton>}>{key.menu}</Menu> : null
}
