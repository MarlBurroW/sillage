/** Types of plugin.js for the test. */
import type { Linter } from 'eslint'

export const scalesConfig: Linter.Config[]
export function guardedBy(figures: Record<string, Record<string, number>>): Linter.Config[]
