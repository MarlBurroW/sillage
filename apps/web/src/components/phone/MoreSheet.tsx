import { CircleUserRound, Settings } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useCliUpdateNotice } from '../../lib/agents'
import { useTranslate } from '../../lib/i18n'
import type { NavSpace } from '../../lib/nav-space'
import { useUpdateNotice } from '../../lib/system'
import { RAIL_ENTRY_GROUP, useRailEntries } from '../../lib/toolbars'
import { useNavModel } from '../nav/nav-model'
import { ToolbarSettings } from '../toolbar/ToolbarSettings'
import { ListGroup, ListRow } from '../ui'
import { CountDot } from '../ui/feedback'
import { focusMovedOn } from '../ui/Menu'
import * as Sheet from '../ui/Sheet'
import { describePhoneEntry, usePhoneEntries, type PhoneEntry } from './entries'

/**
 * What the bottom bar has no room for, and the two places one seldom goes. « Edit » chooses and
 * orders what stands in the bar, with the setting the rail of a computer has: one account, one choice.
 */
export function MoreSheet({ open, onOpenChange, entries, space, onSelect }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** What the bar leaves out. */
  entries: PhoneEntry[]
  space: NavSpace | null
  /** Goes to the root of a space. */
  onSelect: (to: string, current: boolean) => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { user } = useNavModel()
  const appUpdate = useUpdateNotice()
  const cliUpdate = useCliUpdateNotice()
  const { items, save } = useRailEntries()
  const available = usePhoneEntries(space, () => {})
  const [editing, setEditing] = useState(false)
  const leave = (action: () => void) => () => {
    onOpenChange(false)
    action()
  }
  const row = (entry: PhoneEntry) => (
    <ListRow key={entry.key} icon={entry.icon} title={entry.label} value={entry.state} chevron={entry.to !== undefined || entry.opens}
      data-more-entry={entry.key} aria-current={entry.current ? 'page' : undefined}
      trailing={entry.waiting > 0 ? <CountDot count={entry.waiting} className="static" /> : undefined}
      // The radio answers on the spot: its row says so, and the sheet stays.
      onClick={entry.act && !entry.opens ? entry.act : leave(() => (entry.act ? entry.act() : onSelect(entry.to!, entry.current)))} />
  )
  const groups = (['spaces', 'tools'] as const).map((group) => entries.filter((entry) => (entry.key === 'supervision' ? 'spaces' : RAIL_ENTRY_GROUP[entry.key]) === group))

  return (
    <>
      <Sheet.Root open={open} onOpenChange={onOpenChange}>
        <Sheet.Content data-more-sheet
          // Opened by a state rather than by a trigger, it has nothing of its own to give the focus back to.
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            if (!focusMovedOn()) document.querySelector<HTMLElement>('[data-tab=more]')?.focus({ preventScroll: true })
          }}>
          <Sheet.Header title={t('toolbar.more')} action={<Sheet.Action onClick={() => setEditing(true)}>{t('phoneNav.edit')}</Sheet.Action>} />
          <Sheet.Body className="flex flex-col gap-3">
            {groups.map((group, index) => (group.length > 0 ? <ListGroup key={index}>{group.map(row)}</ListGroup> : null))}
            <ListGroup>
              <ListRow icon={<Settings />} title={t('phoneNav.settings')} value={appUpdate || cliUpdate ? t('about.badge.updateAvailable') : undefined} chevron
                data-more-entry="settings" aria-current={space === 'settings' ? 'page' : undefined}
                onClick={leave(() => onSelect('/settings', space === 'settings'))} />
              <ListRow icon={<CircleUserRound />} title={t('phoneNav.account')} value={user?.displayName || user?.username} chevron
                data-more-entry="account" onClick={leave(() => { void navigate('/settings/compte') })} />
            </ListGroup>
          </Sheet.Body>
        </Sheet.Content>
      </Sheet.Root>
      <ToolbarSettings open={editing} onOpenChange={setEditing} title={t('phoneNav.edit.title')} fixed={t('phoneNav.edit.fixed')}
        items={items.filter((item) => available.has(item.key))} describe={describePhoneEntry}
        save={(next) => save(next ? [...next, ...items.filter((item) => !available.has(item.key))] : null)} />
    </>
  )
}
