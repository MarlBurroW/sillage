import { Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { Pressable, type PressableProps } from './Pressable'
import { Tooltip } from './Tooltip'
import { cx } from './cx'

/**
 * The one action of a phone screen, a « + » most of the time. Put directly in a `Screen`, it floats
 * in the corner under the thumb and the list keeps clear of it; anywhere else it stands where it is.
 */
export function RoundButton({ label, icon, className, ...props }: PressableProps & {
  /** Its name, which holding a finger on it shows. */
  label: string
  icon?: ReactNode
}) {
  return (
    <Tooltip label={label}>
      <Pressable {...props} aria-label={label} data-press="none" className={cx('round-button', className)}>
        {icon ?? <Plus aria-hidden />}
      </Pressable>
    </Tooltip>
  )
}
