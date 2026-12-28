import { createContext } from 'react'

/**
 * What a row of a form (`FieldRow`) gives the control at its right: its name, what is said under it,
 * and whether it is wrong. A control with a name of its own keeps it.
 */
export interface FieldPlace {
  id: string
  labelledBy: string
  describedBy?: string
  invalid: boolean
}

export const FieldContext = createContext<FieldPlace | null>(null)
