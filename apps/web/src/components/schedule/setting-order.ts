import type { SettingGroup } from '../chat/ComposerSettings'

/**
 * What an automation settles on its agent: what one meets every day first, in the order it is
 * thought of (which model, how hard, what it may do, on whose account), then the rest of what the
 * CLI has, kept folded. The groups themselves come from the composer's one table.
 */
const DAILY = new Set(['model', 'effort', 'permission', 'approval', 'permission-edit', 'permission-bash'])

export function settingOrder(groups: readonly SettingGroup[]) {
  const account = groups.filter((group) => group.key === 'account')
  const daily = groups.filter((group) => group.fixed || DAILY.has(group.key))
  return { daily: [...daily, ...account], others: groups.filter((group) => group.key !== 'account' && !daily.includes(group)) }
}

export const chosenOption = (group: SettingGroup) => group.options.find((option) => option.value === group.value)

/** What the value that stands takes away, for one that removes a safeguard. */
export function cautionOf(group: SettingGroup): string | undefined {
  const option = chosenOption(group)
  return option?.tone === 'caution' ? option.hint : undefined
}

/** What is set otherwise than a new conversation would start with. */
export function settingsMoved(groups: readonly SettingGroup[], start: readonly SettingGroup[]): { label: string; value: string }[] {
  return groups.flatMap((group) => {
    const before = start.find((entry) => entry.key === group.key)
    return !before || before.value === group.value ? [] : [{ label: group.label, value: chosenOption(group)?.label ?? group.value }]
  })
}
