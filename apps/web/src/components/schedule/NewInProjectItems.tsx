import type { ProjectDto } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { ProjectMark } from '../ProjectMark'
import { MenuItem, MenuLabel } from '../ui'

/**
 * The projects a new automation can go to, in the menus of the Automations page and column. A task
 * always belongs to one: its runs work in that project's folder. Kept apart from the page so the
 * column does not pull the lazily loaded page into the main bundle.
 */
export function NewInProjectItems({ projects, onSelect }: { projects: readonly ProjectDto[]; onSelect: (project: ProjectDto) => void }) {
  const t = useTranslate()
  return (
    <>
      <MenuLabel>{t('schedule.new.inProject')}</MenuLabel>
      {projects.map((entry) => (
        <MenuItem key={entry.id} icon={<ProjectMark project={entry} size={16} />} onSelect={() => onSelect(entry)}>
          {entry.name}
        </MenuItem>
      ))}
    </>
  )
}
