import { featureExists, type FeatureId } from '@sillage/protocol'
import { useFeatures, useUpdateFeatures } from '../../lib/features'
import { useTranslate } from '../../lib/i18n'
import { useInstance } from '../../lib/instance'
import { SettingsGroup, SettingsRow } from '../settings/SettingsKit'
import { Switch } from '../ui'
import { FEATURE_ICONS } from './feature-meta'

/**
 * A feature's switch at the top of its own settings section. The section stays in Settings while
 * the feature is off, so this is where it comes back, beside what it needs.
 */
export function FeatureSwitch({ id }: { id: FeatureId }) {
  const t = useTranslate()
  const features = useFeatures()
  const update = useUpdateFeatures()
  const { data: instance } = useInstance()
  if (!featureExists(id, instance?.capabilities)) return null
  const Icon = FEATURE_ICONS[id]
  return (
    <SettingsGroup>
      <SettingsRow icon={<Icon size={16} />} title={t(`features.${id}`)} hint={t(`features.${id}.hint`)}>
        <span data-feature-switch={id}>
          <Switch checked={features(id)} label={t(`features.${id}`)} disabled={update.isPending} onCheckedChange={(on) => update.mutate({ [id]: on })} />
        </span>
      </SettingsRow>
    </SettingsGroup>
  )
}
