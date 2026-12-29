import { Globe, Lock } from 'lucide-react'
import type { SelectOption } from '../ui'
import { useTranslate } from '../../lib/i18n'
import type { ProjectVisibility } from '../../lib/new-project'

/** Who sees a project, as every page that asks says it. */
export function useVisibilityOptions(): SelectOption<ProjectVisibility>[] {
  const t = useTranslate()
  return [
    {
      value: 'private',
      label: t('project.visibility.private'),
      icon: <Lock size={15} />,
      hint: t('project.visibility.private.hint'),
    },
    {
      value: 'shared',
      label: t('project.visibility.shared'),
      icon: <Globe size={15} />,
      hint: t('project.visibility.shared.hint'),
    },
  ]
}
