import type { ReactNode } from 'react'
import { useTranslate } from '../../lib/i18n'
import type { PanelTab } from '../../lib/panel'
import { useRovingFocus } from '../../lib/roving-focus'
import { KeyTip, Tooltip } from '../ui'

export interface PanelTool {
  tab: PanelTab
  icon: ReactNode
  label: string
  /** Zero draws nothing. */
  badge: number
  /** What that figure counts, said after the name. */
  state: string
}

/** The tools of the panel at its left: one Tab stop, ↑ and ↓ from one to the next. */
export function PanelRail({ tools, active, onChoose }: { tools: PanelTool[]; active: PanelTab; onChoose: (tab: PanelTab) => void }) {
  const t = useTranslate()
  const rail = useRovingFocus({ axis: 'y', current: '[aria-pressed=true]' })
  return (
    <nav ref={rail} aria-label={t('panel.tools')} data-panel-rail="" className="tool-rail">
      {tools.map((tool) => (
        // Over the page rather than under itself, where the next tool stands.
        <Tooltip key={tool.tab} side="left" label={<KeyTip label={tool.label} detail={tool.badge > 0 ? tool.state : undefined} />}>
          <button type="button" className="desk-key" aria-pressed={tool.tab === active} data-tool={tool.tab} onClick={() => onChoose(tool.tab)}
            // Its figure comes with what it counts: « MCP, 2 à voir ».
            aria-label={tool.badge > 0 ? `${tool.label}, ${tool.state}` : tool.label}>
            {tool.icon}
            {tool.badge > 0 ? <span aria-hidden="true" className="desk-key-count">{tool.badge > 99 ? '99+' : tool.badge}</span> : null}
          </button>
        </Tooltip>
      ))}
    </nav>
  )
}
