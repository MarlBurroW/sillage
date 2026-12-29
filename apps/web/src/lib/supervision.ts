import type { FeatureId } from '@sillage/protocol'
import type { NavSpace } from './nav-space'

/**
 * Monitoring: one rail entry for three pages that watch rather than act, each a tab. They keep
 * their own address, their own feature switch and their own space, so links and the palette still
 * lead straight to one.
 */
export const SUPERVISION_TABS = ['consumption', 'resources', 'services'] as const satisfies readonly (FeatureId & NavSpace)[]
export type SupervisionTab = (typeof SUPERVISION_TABS)[number]

/** On larger screens, in the order one looks: what runs, what it costs the machine, what it costs. */
export const DESK_TABS: readonly SupervisionTab[] = ['services', 'resources', 'consumption']

/** Per browser tab, like the place a space reopens: another window may watch another page. */
const LAST_TAB_KEY = 'sillage.supervisionTab'

function lastTab(): SupervisionTab | null {
  try {
    const stored = sessionStorage.getItem(LAST_TAB_KEY)
    return (SUPERVISION_TABS as readonly (string | null)[]).includes(stored) ? stored as SupervisionTab : null
  } catch {
    return null
  }
}

/** The tab last shown, which the rail entry reopens. */
export function rememberSupervisionTab(tab: SupervisionTab): void {
  try {
    sessionStorage.setItem(LAST_TAB_KEY, tab)
  } catch {
    // Storage refused (private mode, quota): the entry opens the first tab instead.
  }
}

export function supervisionTabs(featureOn: (id: FeatureId) => boolean): SupervisionTab[] {
  return SUPERVISION_TABS.filter((tab) => featureOn(tab))
}

/** Where the rail entry leads: the tab last shown if still on, else the first; none when all are off. */
export function supervisionTarget(featureOn: (id: FeatureId) => boolean): SupervisionTab | null {
  const tabs = supervisionTabs(featureOn)
  const last = lastTab()
  return last && tabs.includes(last) ? last : tabs[0] ?? null
}

export function isSupervisionSpace(space: NavSpace | null): boolean {
  return (SUPERVISION_TABS as readonly (NavSpace | null)[]).includes(space)
}
