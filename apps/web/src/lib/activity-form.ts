import { createPreference } from './preference'

/**
 * How a phone shows Activity: what waits and what works as a list, or the wall of cards of the larger
 * screens. Chosen for this device, whose size is the reason to choose.
 */
export const activityForm = createPreference({ key: 'sillage.activity.phone', values: ['list', 'wall'], fallback: 'list' })
