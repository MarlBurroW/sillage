import { remoteLocation } from './remote-path'
import { routeSpace } from './nav-space'

/**
 * Where one stands on a phone: a space has one root, the bottom bar shows it, and every other page
 * has one page above it, where the chevron leads. The same addresses open on larger screens, whose
 * navigation stands beside the page instead (`components/phone/PhoneList.tsx` sends them on).
 */

/** The page above. */
export interface Above { to: string }

/** The phone's list of a project's sessions, or of the discussions outside any project. */
export function sessionsPath(projectId: string | null): string {
  return projectId === null ? '/discussions' : `/p/${projectId}/sessions`
}

/** The list of projects when there is none to show the sessions of. */
export const PROJECTS_PATH = '/projects'

/** What is not a root, and the page each one was opened from. First match wins. */
const UNDER: [RegExp, (id: string) => string][] = [
  [/^\/p\/([\w-]+)\/schedules\/[^/]+$/, (id) => `/p/${id}/schedules`],
  [/^\/p\/([\w-]+)\/pulls\/[^/]+$/, (id) => `/p/${id}/pulls`],
  [/^\/p\/([\w-]+)(?!\/sessions\/?$)(?:\/.*)?$/, (id) => sessionsPath(id)],
  [/^\/(discussions|notifications|pulls|automations|benchmarks|settings)\/.+$/, (space) => `/${space}`],
  [/^\/(skills)\/.+$/, () => '/settings/skills'],
  [/^\/(browser-profiles)\/.+$/, () => '/settings/navigateurs-sillage'],
  [/^\/(decisions)$/, () => '/wall'],
  [/^\/(projects)\/new$/, () => PROJECTS_PATH],
]

/**
 * What stands above a page, or null at the root of a space, which has no chevron. A question about
 * the address alone: where one came from is `chevronPops`.
 */
export function backTarget(pathname: string): Above | null {
  const remote = remoteLocation(pathname)
  if (remote && (remote.sessionId || remote.draft)) return { to: remote.root }
  if (remote && !remote.projectId) return { to: '/discussions' }
  for (const [page, above] of UNDER) {
    const found = page.exec(pathname)
    if (found) return { to: above(found[1] ?? '') }
  }
  return null
}

/** Whether a page is the root of a space, with the bottom bar under it. */
export function isRoot(pathname: string): boolean {
  return (routeSpace(pathname) !== null || pathname === PROJECTS_PATH) && backTarget(pathname) === null
}

/** How many pages stand above this one: 0 at a root. */
export function depthOf(pathname: string): number {
  let depth = 0
  for (let above = backTarget(pathname); above; above = backTarget(above.to)) depth += 1
  return depth
}

/**
 * Whether the chevron goes back to the page behind this one. It does whatever that page is, as in
 * any app; not to this same page under another filter, where nothing would seem to happen, nor down
 * into one that stands under this one, which was just left for it.
 */
export function chevronPops(behind: string | null, here: string): boolean {
  if (!behind) return false
  const path = behind.split('?', 1)[0]!
  if (path === '/' || path === here) return false
  return backTarget(path)?.to !== here
}
