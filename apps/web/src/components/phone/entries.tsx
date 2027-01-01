import { MessagesSquare, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { countsLabel } from '../nav/shared'
import { useNavModel } from '../nav/nav-model'
import { RAIL_ENTRY } from '../nav/rail-entries'
import { sessionsPath } from '../../lib/back-target'
import { useFeatures } from '../../lib/features'
import { translate, useTranslate } from '../../lib/i18n'
import { isDiscussionSpace, type NavSpace } from '../../lib/nav-space'
import { toggleRadio, useRadio, useRadioStation } from '../../lib/radio'
import { isSupervisionSpace, supervisionTarget } from '../../lib/supervision'
import { THEME_LABELS, useTheme } from '../../lib/theme'
import type { RailEntryKey } from '../../lib/toolbars'

/** An entry the account may pin: what the bar and « Plus » say of it, and what it does. */
export interface PhoneEntry {
  key: RailEntryKey
  label: string
  /** The space it opens. Without one it acts on the spot. */
  to?: string
  act?: () => void
  /** Opens a panel over the page rather than acting at once. */
  opens?: boolean
  current: boolean
  /** Waiting for an answer: an amber count. */
  waiting: number
  /** Something there is new or at work: a dot. */
  tone: 'unread' | 'running' | null
  /** In words, for the row of « Plus » and for who does not see the marks. */
  state?: string
  icon: ReactNode
}

/** Drawn on their own in the bar, one bubble would say « a session » as well as « discussions ». */
const iconOf = (key: RailEntryKey): LucideIcon => (key === 'discussions' ? MessagesSquare : RAIL_ENTRY[key].icon)

/** For the window that chooses and orders them. */
export function describePhoneEntry(key: RailEntryKey) {
  const Icon = iconOf(key)
  return { name: translate(RAIL_ENTRY[key].name), icon: <Icon size={18} /> }
}

/** The entries this server offers, by key. `openAppearance` shows the panel of quick settings. */
export function usePhoneEntries(space: NavSpace | null, openAppearance: () => void): Map<RailEntryKey, PhoneEntry> {
  const t = useTranslate()
  const features = useFeatures()
  const { activity, pulls, benchmarks, automations, activeAutomations } = useNavModel()
  const radio = useRadio()
  const { data: station } = useRadioStation()
  const [theme] = useTheme()
  const supervision = supervisionTarget(features)

  const entries = new Map<RailEntryKey, PhoneEntry>()
  const add = (key: RailEntryKey, entry: Omit<PhoneEntry, 'key' | 'label' | 'icon' | 'waiting' | 'tone' | 'current'> & Partial<Pick<PhoneEntry, 'label' | 'icon' | 'waiting' | 'tone' | 'current'>>) => {
    const Icon = iconOf(key)
    entries.set(key, { key, label: t(RAIL_ENTRY[key].name), icon: <Icon aria-hidden />, waiting: 0, tone: null, current: false, ...entry })
  }
  const counted = (counts: { awaiting: number; running: number; unread: number }) => ({
    waiting: counts.awaiting,
    tone: counts.unread > 0 ? 'unread' as const : counts.running > 0 ? 'running' as const : null,
    state: countsLabel(counts, t, true) || undefined,
  })

  add('discussions', { to: sessionsPath(null), current: isDiscussionSpace(space), ...counted(activity.personal) })
  if (features('pullRequests')) add('pulls', {
    to: '/pulls', current: space === 'pulls', waiting: pulls,
    state: pulls === 0 ? t('pulls.rail.quiet') : t(pulls > 1 ? 'pulls.rail.many' : 'pulls.rail.one', { count: pulls }),
  })
  if (features('benchmarks')) add('benchmarks', { to: '/benchmarks', current: space === 'benchmarks', ...counted(benchmarks) })
  // Followed pull requests alone have no run to count.
  if (features('schedules')) {
    const counts = counted(automations)
    const enabled = activeAutomations > 0 ? t(activeAutomations > 1 ? 'phoneNav.automations.many' : 'phoneNav.automations.one', { count: activeAutomations }) : undefined
    add('automations', { to: '/automations', current: space === 'automations', ...counts, state: counts.state ?? enabled })
  }
  else if (features('pullRequestWatch')) add('automations', { to: '/automations', current: space === 'automations', state: t('pr.watches') })
  if (features('radio')) {
    const { icon: Radio } = RAIL_ENTRY.radio
    add('radio', {
      act: toggleRadio,
      label: radio === 'off' ? t('radio.title') : station?.title ?? t('radio.title'),
      state: t(`phoneNav.radio.${radio}`),
      waiting: radio === 'blocked' ? 1 : 0,
      icon: <Radio aria-hidden className={radio === 'off' ? undefined : radio === 'tuning' ? 'animate-pulse text-accent' : 'text-accent'} />,
    })
  }
  if (supervision) add('supervision', { to: `/${supervision}`, current: isSupervisionSpace(space) })
  add('appearance', { act: openAppearance, opens: true, state: t(THEME_LABELS[theme]) })
  return entries
}
