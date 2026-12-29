import { panelComesFrom } from '../../lib/panel'
import { lazyPage, Nothing } from '../LazyPage'

/**
 * The side panel, for every page that has one. Its editor bundles CodeMirror: with the first screen, it
 * would charge every opening for a panel many never open. Fetched once the app is at rest, and as one
 * reaches for its key before that.
 */
export const SidePanel = lazyPage(() => import('./SidePanel').then((module) => ({ default: module.SidePanel })), { frame: Nothing, ready: true })

panelComesFrom(SidePanel.preload)
