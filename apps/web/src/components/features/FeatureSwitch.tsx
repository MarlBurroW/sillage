import { featureExists, type FeatureId } from '@sillage/protocol'
import type { ReactNode } from 'react'
import { useFeatures, useUpdateFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { useInstance } from '../../lib/instance'
import { SettingsGroup, SettingsRow } from '../settings/SettingsKit'
import { Switch } from '../ui'
import { FEATURE_ICONS } from './feature-meta'

/**
 * A feature's switch at the top of its own settings section. The section stays in Settings while
 * the feature is off, so this is where it comes back, beside what it needs. `children`: the lines that
 * go with it, in the same card.
 */
export function FeatureSwitch({ children, ...props }: { id: FeatureId; title?: string; hint?: string; children?: ReactNode }) {
  const { data: instance } = useInstance()
  if (!featureExists(props.id, instance?.capabilities) && !children) return null
  return (
    <SettingsGroup>
      <FeatureSwitchRow {...props} />
      {children}
    </SettingsGroup>
  )
}

/** The line alone, for a card with others. `title` and `hint` where the page says it better than the list of features. */
export function FeatureSwitchRow({ id, title, hint }: { id: FeatureId; title?: string; hint?: string }) {
  const t = useTranslate()
  const features = useFeatures()
  const update = useUpdateFeatures()
  const { data: instance } = useInstance()
  if (!featureExists(id, instance?.capabilities)) return null
  const Icon = FEATURE_ICONS[id]
  const label = title ?? t(`features.${id}`)
  return (
    <SettingsRow icon={<Icon size={16} />} title={label} hint={hint ?? t(`features.${id}.hint`)} save={update}>
      <span data-feature-switch={id}>
        <Switch checked={features(id)} label={label} disabled={update.isPending} onCheckedChange={(on) => update.mutate({ [id]: on })} />
      </span>
    </SettingsRow>
  )
}
