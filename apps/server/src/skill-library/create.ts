import type { AppContext } from '../context.js'
import type { SessionManager } from '../sessions/session-manager.js'
import { SkillSources } from './sources.js'
import { SkillLibrary } from './store.js'

/** The library and the sources it installs from, built together and shared by the skills page and agents' proposals. */
export interface SkillLibraryServices {
  library: SkillLibrary
  sources: SkillSources
}

/**
 * Sources read the library to install skills; the library reads source catalogs to detect
 * updates, so sources come first. Writes reload the skills of open sessions.
 */
export function createSkillLibrary(ctx: AppContext, sessions: Pick<SessionManager, 'reloadSkillLibrary'>): SkillLibraryServices {
  const sources = new SkillSources(ctx.db, ctx.config.paths.skillSourcesCache)
  const library = new SkillLibrary(ctx.db, ctx.config.paths.skillLibrary, (projectId) => sessions.reloadSkillLibrary(projectId), sources)
  return { library, sources }
}
