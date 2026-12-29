import type { ProjectDto } from '@sillage/protocol'
import { Check, Folder, Layers } from 'lucide-react'
import { useTranslate } from '../../lib/i18n'
import { Menu, MenuItem, MenuSeparator, StripButton } from '../ui'
import { AutomationGroupMark } from './AutomationGroupMark'

/** The filter of a strip: every project, the personal ones where there are some, or one project. */
export function ProjectFilter({ value, groups, onChange }: {
  value: string | null
  groups: readonly { key: string; project: ProjectDto | null }[]
  onChange: (value: string | null) => void
}) {
  const t = useTranslate()
  const name = (project: ProjectDto | null) => project?.name ?? t('schedule.personal')
  const chosen = groups.find((group) => group.key === value)
  return (
    <Menu align="start" scrollable trigger={
      <StripButton opens icon={chosen ? <AutomationGroupMark project={chosen.project} size={16} /> : <Folder size={14} />} aria-label={t('automations.filter.project')}
        label={t('automations.project.all')} value={chosen ? name(chosen.project) : null} data-automation-filter="" />
    }>
      <MenuItem icon={<Layers size={16} />} onSelect={() => onChange(null)}><span className="flex-1">{t('automations.project.all')}</span>{value === null ? <Check size={16} className="text-accent" /> : null}</MenuItem>
      <MenuSeparator />
      {groups.map((group) => (
        <MenuItem key={group.key} icon={<AutomationGroupMark project={group.project} size={16} />} onSelect={() => onChange(group.key)}>
          <span className="min-w-0 flex-1 truncate">{name(group.project)}</span>{group.key === value ? <Check size={16} className="text-accent" /> : null}
        </MenuItem>
      ))}
    </Menu>
  )
}
