import { useMemo, useState } from 'react'
import { PickerDialog } from '../../components/ui'
import { useTranslate } from '../../lib/i18n'
import type { TurnMarker } from '../../lib/turns'

/**
 * The turns by name, for a thread with no room for a rail nor for arrows. Latest first: older ones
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
  const [current] = useState(currentTurn)
  const groups = useMemo(() => [{
    choices: turns.map((turn) => ({ value: turn.id, label: turn.user || t('minimap.turn.attachmentOnly'), detail: turn.assistant || undefined })).reverse(),
  }], [turns, t])
  return (
    <PickerDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('toolbar.tool.turns')} search={t('turns.search')}
      groups={groups} value={current ?? ''} onPick={onPick} />
  )
}
