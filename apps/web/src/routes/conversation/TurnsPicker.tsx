import { useMemo, useState } from 'react'
import { PickerDialog } from '../../components/ui'
import { useTranslate } from '../../lib/i18n'
import type { TurnMarker } from '../../lib/turns'
import { usePhoneLayout } from '../../lib/viewport'
import { KeyPanel } from './KeyPanel'

/**
 * The turns by name: under their key on a larger screen, in a sheet on a phone, whose thread has no
 * room for a rail nor for arrows. Latest first: older ones
 * still arriving from the server then join the end of the list, under what is being read.
 */
export function TurnsPicker({ turns, currentTurn, onPick, onClose }: {
  turns: TurnMarker[]
  /** The turn being read. */
  currentTurn: () => string | null
  onPick: (id: string) => void
  onClose: () => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [current] = useState(currentTurn)
  const groups = useMemo(() => [{
    choices: turns.map((turn) => ({ value: turn.id, label: turn.user || t('minimap.turn.attachmentOnly'), detail: turn.assistant || undefined })).reverse(),
  }], [turns, t])
  if (!phone) {
    return (
      <KeyPanel tool="turns" title={t('toolbar.tool.turns')} search={t('turns.search')} current={current} empty={t('common.picker.empty')}
        onPick={(id) => { onPick(id); onClose() }} onClose={onClose}
        lines={turns.map((turn, index) => ({
          value: turn.id, words: `${turn.user} ${turn.assistant}`, name: turn.user || t('minimap.turn.attachmentOnly'), detail: turn.assistant || undefined,
          icon: <span className="turn-number">{index + 1}</span>,
        })).reverse()} />
    )
  }
  return (
    <PickerDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('toolbar.tool.turns')} search={t('turns.search')}
      groups={groups} value={current ?? ''} onPick={onPick} />
  )
}
