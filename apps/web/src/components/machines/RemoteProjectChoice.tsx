import { Monitor } from 'lucide-react'
import { activityTone } from '../../lib/activity'
import { useTranslate } from '../../lib/i18n'
import type { RemoteProject } from '../../lib/machines'
import { scoreMatch } from '../../lib/search'
import { useNavModel } from '../nav/nav-model'
import { RailToggleButton } from '../nav/RailToggle'
import { countsLabel } from '../nav/shared'
import { cx } from '../ui'
import { RemoteProjectMark } from './RemoteProjectMark'

export function useRemoteChoices(needle: string, filter: 'all' | 'kept' | 'others' = 'all') {
  const { remote } = useNavModel()
  const matches = remote.projects.filter(p => (filter === 'all' || (filter === 'kept') === p.kept) &&
    (!needle || scoreMatch(p.name + ' ' + p.link.name, needle) !== null))
  return { ...remote, matches, empty: !matches.length && !remote.pending && !remote.failures.length && !remote.error }
}

export function RemoteProjectChoice({ project, open, small }: {
  project: RemoteProject; open: (project: RemoteProject) => void; small?: boolean
}) {
  const t = useTranslate()
  const tone = activityTone(project.counts)
  const name = t('machines.projectOn', { name: project.name, machine: project.link.name })
  return (
    <div data-project-row data-remote-choice={project.root} className={cx('flex items-center gap-1 rounded-md pr-1.5 focus-within:bg-surface-high hover:bg-surface-high', !small && 'py-1')}>
      <button type="button" data-project-choice onClick={() => open(project)}
        className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-md px-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent">
        <RemoteProjectMark project={project} size={small ? 26 : 32} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-13 font-medium">{project.name}</span>{' '}
          <span className="truncate text-xs text-ink-soft">{project.link.name}</span>
        </span>
        {tone ? <><span aria-hidden className={cx('nav-inline-dot', `nav-tone-${tone}`)} />
          <span className="sr-only">{countsLabel(project.counts, t)}</span></> : null}
      </button>
      <RailToggleButton id={project.space} name={name} kept={project.kept} toggle={project.toggle} />
    </div>
  )
}

export function RemoteChoiceStatus() {
  const t = useTranslate()
  const { remote } = useNavModel()
  return <>
    {remote.pending ? <p role="status" className="p-2 text-xs text-ink-soft">{t('machines.loading')}</p> : null}
    {remote.pinError ? <p role="alert" className="p-2 text-xs text-critical">{remote.pinError.message}</p> : null}
    {remote.error ? <button type="button" className="p-2 text-left text-xs text-ink-soft" onClick={() => { void remote.retry() }}>{t('machines.loadError')} · {t('machines.retry')}</button> : null}
    {remote.failures.map(({ link, error, retry }) => (
      <div key={link.id} className="flex items-center gap-2 p-2 text-xs">
        <Monitor aria-hidden size={16} className="shrink-0 text-ink-soft" />
        <span className="min-w-0 flex-1"><span className="block truncate">{link.name}</span><span className="text-ink-soft">{error.message}</span></span>
        <button type="button" className="shrink-0 p-1 text-accent hover:underline" onClick={retry}>{t('machines.retry')}</button>
      </div>
    ))}
  </>
}
