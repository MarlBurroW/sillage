import { SlidersHorizontal, UserRound } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { FEATURE_GROUPS, FEATURE_IDS, WELCOME_PROFILES, featureExists, featureSpec, type FeatureGroup, type FeatureId, type WelcomeProfile } from '@sillage/protocol'
import { FEATURE_ICONS, FEATURE_SETTINGS } from '../components/features/feature-meta'
import { FeatureSetupDialog, SetupLink, useSetupDone } from '../components/features/FeatureSetup'
import { SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { Banner, Select, Switch, Tabs } from '../components/ui'
import { Tooltip } from '../components/ui/Tooltip'
import { ProfileIcon } from '../components/welcome/ProfileIcon'
import { ApiRequestError } from '../lib/api'
import { useFeatures, useUpdateFeatures } from '../lib/features'
import { useTranslate } from '../lib/i18n'
import { useInstance } from '../lib/instance'
import { useCurrentUser } from '../lib/session'
import { useUpdateOnboarding, useUserSettings } from '../lib/user-settings'
import { visibleSections } from './SettingsPage'

/**
 * What this account shows (the protocol's `features.ts`), one group per tab. Switches apply at
 * once; turning on a feature that still needs something opens what sets it up.
 */
export function FeaturesSettingsPage() {
  const t = useTranslate()
  const [group, setGroup] = useState<FeatureGroup>('spaces')
  const features = useFeatures()
  const update = useUpdateFeatures()
  const { data: instance } = useInstance()
  const { data: user } = useCurrentUser()
  // A link to a section this person cannot open would lead nowhere.
  const sections = new Set(visibleSections(Boolean(user?.isAdmin), instance?.capabilities).map((section) => section.to))
  const ids = FEATURE_IDS.filter((id) => featureSpec(id).group === group && featureExists(id, instance?.capabilities))
  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader title={t('features.title')} description={t('features.description')} hint={t('features.hint')} />
      {update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
      <ProfileRow />
      <Tabs label={t('features.title')} value={group} onChange={setGroup} pinned={false}
        tabs={FEATURE_GROUPS.map((value) => ({ value, label: t(`features.group.${value}`) }))}>
        <SettingsGroup>
          {ids.map((id) => {
            const section = FEATURE_SETTINGS[id]
            return (
              <FeatureRow key={id} id={id} on={features(id)} section={section && sections.has(section) ? section : undefined}
                onSwitch={(on) => update.mutate({ [id]: on })} />
            )
          })}
        </SettingsGroup>
      </Tabs>
    </div>
  )
}

/**
 * The answer to the welcome conversation's first question, chosen again here (the fourth audit
 * found nothing in Settings led back to it): it presets the switches below, and for someone who is
 * not technical it also keeps drafts, the composer and threads simple.
 */
function ProfileRow() {
  const t = useTranslate()
  const { data: settings } = useUserSettings()
  const updateOnboarding = useUpdateOnboarding()
  if (!settings) return null
  return (
    <SettingsGroup>
      <SettingsRow icon={<UserRound size={16} />} title={t('features.profile')} hint={t('features.profile.hint')}>
        <Select<WelcomeProfile>
          // Also the control's accessible name, beside its row's title.
          placeholder={t('features.profile.choose')}
          value={settings.onboarding.answers.profile}
          onChange={(profile) => updateOnboarding.mutate({ ...settings.onboarding, answers: { ...settings.onboarding.answers, profile } })}
          options={WELCOME_PROFILES.map((profile) => ({
            value: profile,
            label: t(`welcome.profile.${profile}` as const),
            hint: t(`welcome.profile.${profile}.hint` as const),
            icon: <ProfileIcon profile={profile} size={14} />,
          }))}
          className="w-72 max-w-full"
        />
      </SettingsRow>
    </SettingsGroup>
  )
}

function FeatureRow({ id, on, section, onSwitch }: { id: FeatureId; on: boolean; section: string | undefined; onSwitch: (on: boolean) => void }) {
  const t = useTranslate()
  const setup = featureSpec(id).setup
  const done = useSetupDone(setup)
  const [setting, setSetting] = useState(false)
  const Icon = FEATURE_ICONS[id]
  const label = t(`features.${id}`)
  return (
    <SettingsRow icon={<Icon size={16} />} title={label} hint={t(`features.${id}.hint`)}
      detail={on && setup && done === false ? (
        <SetupLink onClick={() => setSetting(true)} data-feature-setup={id}>{t('features.setup.todo')}</SetupLink>
      ) : null}>
      {section ? (
        <Tooltip label={t('features.settings', { feature: label })}>
          <Link to={`/settings/${section}`} aria-label={t('features.settings', { feature: label })}
            className="inline-flex size-11 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-surface-high hover:text-ink md:size-8 pointer-coarse:size-11">
            <SlidersHorizontal size={15} />
          </Link>
        </Tooltip>
      ) : null}
      <span data-feature-switch={id}>
        <Switch checked={on} label={label} onCheckedChange={(next) => {
          onSwitch(next)
          // What it needs, asked for at the moment it is wanted.
          if (next && setup && done === false) setSetting(true)
        }} />
      </span>
      {setup ? <FeatureSetupDialog setup={setup} title={label} open={setting} onOpenChange={setSetting} /> : null}
    </SettingsRow>
  )
}
