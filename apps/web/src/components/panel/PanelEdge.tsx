import { useEffect, useState, type RefObject } from 'react'
import { useTranslate } from '../../lib/i18n'
import { setDockedPanelWidth, setPanelWidth } from '../../lib/panel'
import { otherWidth, widthBeside, widthOver } from '../../lib/panel-width'
import { rootScale } from '../../lib/root-scale'
import { Grip } from '../ui'

/**
 * The panel's edge, taken to change its width. It measures by itself: a width read by the panel would
 * render all its tools at each step of the pointer.
 */
export function PanelEdge({ panel, docked }: { panel: RefObject<HTMLElement | null>; docked: boolean }) {
  const t = useTranslate()
  const [{ width, page }, setSizes] = useState({ width: 0, page: 0 })
  useEffect(() => {
    const node = panel.current
    const row = node?.parentElement
    if (!node || !row) return
    const read = () => setSizes({ width: node.offsetWidth / rootScale(), page: row.clientWidth / rootScale() })
    read()
    const sizes = new ResizeObserver(read)
    sizes.observe(node)
    sizes.observe(row)
    return () => sizes.disconnect()
  }, [panel])

  const { min, max } = docked ? widthBeside(page, width) : widthOver(page, width)
  // It stands on its right edge: its width is how far the pointer is from there.
  const widthAt = (clientX: number) => ((panel.current?.getBoundingClientRect().right ?? window.innerWidth) - clientX) / rootScale()
  const first = widthOver(page, null).width
  return (
    <Grip label={t('panel.resize.aria')} value={width} min={min} max={max} widthAt={widthAt} data-panel-edge=""
      reset={docked ? otherWidth(width, page) : first}
      onChange={(next, settled) => { if (docked) setDockedPanelWidth(next, page, settled); else setPanelWidth(next === first ? null : next, settled) }}
      className="-left-1" />
  )
}
