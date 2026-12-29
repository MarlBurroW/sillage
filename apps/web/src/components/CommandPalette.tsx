import { usePhoneLayout } from '../lib/viewport'
import { DeskPalette } from './palette/DeskPalette'
import { PhonePalette } from './palette/PhonePalette'
import { usePalette } from './palette/use-palette'

/** The search and its commands (`usePalette`), under the look of a phone or of a computer. */
export function CommandPalette({ open, onOpenChange }: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const phone = usePhoneLayout()
  const palette = usePalette({ open, onOpenChange, desk: !phone })
  const Look = phone ? PhonePalette : DeskPalette
  return <Look open={open} onOpenChange={onOpenChange} palette={palette} />
}
