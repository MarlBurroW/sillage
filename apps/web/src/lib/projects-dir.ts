import { useInstance } from './instance'
import { useUserSettings } from './user-settings'

/**
 * Where a new project goes when nothing else was said: the folder the last creation used, else
 * `projects` in the home of the account running Sillage. A first project then needs only a name,
 * and the sample project the same place. Empty until both readings are in, so that a form does not
 * take the home default and then miss the remembered folder.
 */
export function useProjectsDirSuggestion(): string {
  const { data: settings } = useUserSettings()
  const { data: instance } = useInstance()
  if (!settings || !instance) return ''
  if (settings.projectsDir) return settings.projectsDir
  const home = instance.homeDir?.replace(/[\\/]+$/, '')
  if (!home) return ''
  // A Windows home keeps its own separator.
  return `${home}${home.includes('\\') && !home.includes('/') ? '\\' : '/'}projects`
}
