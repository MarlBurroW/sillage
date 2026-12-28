import { PanelLeftOpen } from 'lucide-react'
import { showNavColumn } from '../lib/column-slide'
import { useTranslate } from '../lib/i18n'
import { hasColumn, useShownSpace } from '../lib/nav-space'
import { ariaKeys, shortcutKeys } from '../lib/shortcuts'
import { useNavColumnFolded } from '../lib/sidebar'
import { KeyTip, Tooltip } from './ui/Tooltip'

/**
 * The way back to a folded column, first in the bar of each page: at its leading corner, where the
 * column was, under the key that folded it. Nothing in a space without a list; a phone has no
 * column, and its pages the chevron of their `ScreenHeader`.
 */
export function NavColumnUnfoldButton() {
  const t = useTranslate()
  const folded = useNavColumnFolded()
  const space = useShownSpace()
  if (!folded || !space || !hasColumn(space)) return null
  const label = t('shell.column.unfold')
  return (
    <Tooltip label={<KeyTip label={label} shortcut={shortcutKeys('toggleColumn')} />} side="bottom">
      <button type="button" data-nav-unfold="" aria-label={label} aria-keyshortcuts={ariaKeys('toggleColumn')} onClick={() => showNavColumn(true)} className="nav-unfold hit">
        <PanelLeftOpen size={16} />
      </button>
    </Tooltip>
  )
}
