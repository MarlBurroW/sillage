import { CalendarClock, FlaskConical, Gauge, GitPullRequestArrow, MessageSquare, Palette, Radio, type LucideIcon } from 'lucide-react'
import { translate, type MessageKey } from '../../lib/i18n'
import type { RailEntryKey } from '../../lib/toolbars'

/** How the entries an account keeps in view or puts in « More » look and are named, in the rail and in a phone's bar. */
export const RAIL_ENTRY: Record<RailEntryKey, { icon: LucideIcon; name: MessageKey }> = {
  discussions: { icon: MessageSquare, name: 'discussions.title' },
  pulls: { icon: GitPullRequestArrow, name: 'pulls.title' },
  benchmarks: { icon: FlaskConical, name: 'benchmark.title' },
  automations: { icon: CalendarClock, name: 'schedule.title' },
  radio: { icon: Radio, name: 'radio.title' },
  supervision: { icon: Gauge, name: 'supervision.title' },
  appearance: { icon: Palette, name: 'settings.appearance.title' },
}

/** For the window that chooses and orders them. */
export function describeRailEntry(key: RailEntryKey) {
  const { icon: Icon, name } = RAIL_ENTRY[key]
  return { name: translate(name), icon: <Icon size={18} /> }
}
