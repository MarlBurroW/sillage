import { Settings, SlidersHorizontal, UserRound } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { FEATURE_GROUPS, FEATURE_IDS, WELCOME_PROFILES, featureExists, featureSpec, type FeatureGroup, type FeatureId, type WelcomeProfile } from '@sillage/protocol'
import { FEATURE_ICONS, FEATURE_SETTINGS } from '../components/features/feature-meta'
import { FeatureSetupDialog, SetupLink, useSetupDone } from '../components/features/FeatureSetup'
import { useSettingsTab } from '../components/settings/settings-tab'
import { SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { Banner, Button, IconLink, MenuChoices, Select, Switch, Tabs } from '../components/ui'
import { Tooltip } from '../components/ui/Tooltip'
import { ProfileIcon } from '../components/welcome/ProfileIcon'
import { ApiRequestError } from '../lib/api'
import { useFeatures, useUpdateFeatures } from '../lib/features'
import { useTranslate } from '../lib/i18n'
import { useInstance } from '../lib/instance'
import { useCurrentUser } from '../lib/session'
import { useUpdateOnboarding, useUserSettings } from '../lib/user-settings'
import { usePhoneLayout } from '../lib/viewport'
import { visibleSections } from './SettingsPage'

/**
 * What this account shows (the protocol's `features.ts`), one group per tab. Switches apply at
 * once; turning on a feature that still needs something opens what sets it up.
 */
export function FeaturesSettingsPage() {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const [group, setGroup] = useSettingsTab<FeatureGroup>(FEATURE_GROUPS)
  const profile = useProfile()
  const features = useFeatures()
  const update = useUpdateFeatures()
  const { data: instance } = useInstance()
  const { data: user } = useCurrentUser()
  // A link to a section this person cannot open would lead nowhere.
  const sections = new Set(visibleSections(Boolean(user?.isAdmin), instance?.capabilities).map((section) => section.to))
  const ids = FEATURE_IDS.filter((id) => featureSpec(id).group === group && featureExists(id, instance?.capabilities))
  return (
    <div className={phone ? 'flex flex-col gap-4' : undefined}>
      <SettingsHeader title={t('features.title')} description={t('features.description')} hint={phone ? t('features.hint') : <><p>{t('features.hint')}</p><p className="mt-2">{t('features.profile.hint')}</p></>}
        primary={profile && {
          icon: profile.value ? <ProfileIcon profile={profile.value} size={16} /> : <UserRound size={16} />, variant: 'secondary',
          label: profile.value ? t('features.profile.now', { profile: t(`welcome.profile.${profile.value}` as const) }) : t('features.profile.choose'),
          menu: <MenuChoices label={t('features.profile')} value={profile.value} onChange={profile.choose} options={profile.options} />,
        }} />
      {phone && update.error instanceof ApiRequestError ? <Banner tone="critical">{update.error.message}</Banner> : null}
      {phone ? <ProfileRow /> : null}
      <Tabs label={t('features.title')} value={group} onChange={setGroup} pinned="phone"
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

/** The profile, its choices and what each means. Null until the account's settings are there. */
function useProfile() {
  const t = useTranslate()
  const { data: settings } = useUserSettings()
  const updateOnboarding = useUpdateOnboarding()
  if (!settings) return null
  return {
    value: settings.onboarding.answers.profile,
    choose: (profile: WelcomeProfile) => updateOnboarding.mutate({ ...settings.onboarding, answers: { ...settings.onboarding.answers, profile } }),
    options: WELCOME_PROFILES.map((profile) => ({
      value: profile,
      label: t(`welcome.profile.${profile}` as const),
      hint: t(`welcome.profile.${profile}.hint` as const),
      icon: <ProfileIcon profile={profile} size={14} />,
    })),
  }
}

/**
 * The answer to the welcome conversation's first question, chosen again here (the fourth audit
 * found nothing in Settings led back to it): it presets the switches below, and for someone who is
 * not technical it also keeps drafts, the composer and threads simple.
 */
function ProfileRow() {
  const t = useTranslate()
  const profile = useProfile()
  if (!profile) return null
  return (
    <SettingsGroup>
      <SettingsRow icon={<UserRound size={16} />} title={t('features.profile')} hint={t('features.profile.hint')}>
        <Select<WelcomeProfile>
          // Also the control's accessible name, beside its row's title.
          placeholder={t('features.profile.choose')}
          value={profile.value}
          onChange={profile.choose}
          options={profile.options}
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
  // Its own, so that « Saved » is said on this line alone.
  const save = useUpdateFeatures()
  const phone = usePhoneLayout()
  const switched = (next: boolean) => {
    if (phone) onSwitch(next)
    else save.mutate({ [id]: next })
    // What it needs, asked for at the moment it is wanted.
    if (next && setup && done === false) setSetting(true)
  }
  const todo = on && setup && done === false
  return (
    <SettingsRow icon={<Icon size={16} />} title={label} hint={t(`features.${id}.hint`)} save={save}
      detail={phone && todo ? (
        <SetupLink onClick={() => setSetting(true)} data-feature-setup={id}>{t('features.setup.todo')}</SetupLink>
      ) : null}>
      {phone ? section ? (
        <Tooltip label={t('features.settings', { feature: label })}>
          <Link to={`/settings/${section}`} aria-label={t('features.settings', { feature: label })}
            className="inline-flex size-11 items-center justify-center rounded-md text-ink-faint transition-colors hover:bg-surface-high hover:text-ink">
            <SlidersHorizontal size={15} />
          </Link>
        </Tooltip>
      ) : null : <>
        {todo ? <Tooltip label={t('features.setup.todo.why')}><Button size="low" variant="secondary" className="mr-1" onClick={() => setSetting(true)} data-feature-setup={id}>{t('features.setup.todo')}</Button></Tooltip> : null}
        {section ? <IconLink size="sm" to={`/settings/${section}`} label={t('features.settings', { feature: label })}><Settings size={16} /></IconLink> : null}
      </>}
      <span data-feature-switch={id} className="roomy:ml-1 roomy:flex">
        <Switch checked={on} label={label} onCheckedChange={switched} />
      </span>
      {setup ? <FeatureSetupDialog setup={setup} title={label} open={setting} onOpenChange={setSetting} /> : null}
    </SettingsRow>
  )
}
