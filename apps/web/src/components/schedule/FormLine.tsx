import { useId, type ComponentPropsWithRef, type ReactNode } from 'react'
import { InfoHint } from '../ui'

/** A short setting of a window that has no card: its name, what it means behind an icon, its control at the end. */
export function FormLine({ label, hint, children, ...props }: Omit<ComponentPropsWithRef<'div'>, 'children'> & { label: string; hint?: string; children: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} {...props} className="task-line">
      <span className="task-line-name"><span id={id}>{label}</span>{hint ? <InfoHint label={label}>{hint}</InfoHint> : null}</span>
      {children}
    </div>
  )
}
