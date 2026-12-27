import { PanelLeftOpen } from 'lucide-react'
import { useLocation } from 'react-router-dom'
import { useTranslate } from '../lib/i18n'
import { hasColumn, routeSpace } from '../lib/nav-space'
import { setNavColumnFolded, useNavColumnFolded } from '../lib/sidebar'
import { IconButton } from './ui'

/**
 * The way back to a folded column, first in the header of each page: at its leading corner, where
 * the column was. Nothing in a space without a list; a phone has no column, and its pages the
 * chevron of their `ScreenHeader`.
 */
export function NavColumnUnfoldButton() {
  const t = useTranslate()
  const folded = useNavColumnFolded()
  const space = routeSpace(useLocation().pathname)
  if (!folded || !space || !hasColumn(space)) return null
  return (
    <IconButton label={t('shell.column.unfold')} onClick={() => setNavColumnFolded(false)} data-nav-unfold>
      <PanelLeftOpen size={18} />
    </IconButton>
  )
}
