import type { ProjectDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { ProjectMark } from '../ProjectMark'
import { MenuItem, MenuLabel, MenuSeparator } from '../ui'
import { AutomationGroupMark } from './AutomationGroupMark'

/**
 * Where a new automation can go, in the menus of the Automations page and column: a personal task,
 * outside every project and run in its own folder, or one of the projects, whose folder its runs
 * work in. Kept apart from the page so the column does not pull the lazily loaded page into the
 * main bundle.
 */
export function NewAutomationItems({ projects, onSelect }: { projects: readonly ProjectDto[]; onSelect: (project: ProjectDto | null) => void }) {
  const t = useTranslate()
  return (
    <>
      <MenuItem icon={<AutomationGroupMark project={null} size={16} />} hint={t('schedule.new.personalHint')} onSelect={() => onSelect(null)}>
        {t('schedule.new.personal')}
      </MenuItem>
      {projects.length > 0 ? <>
        <MenuSeparator />
        <MenuLabel>{t('schedule.new.inProject')}</MenuLabel>
        {projects.map((entry) => (
          <MenuItem key={entry.id} icon={<ProjectMark project={entry} size={16} />} onSelect={() => onSelect(entry)}>
            {entry.name}
          </MenuItem>
        ))}
      </> : null}
    </>
  )
}
