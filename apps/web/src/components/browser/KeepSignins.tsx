import { useState } from 'react'
import { BROWSER_PROFILE_NAME_MAX, type ConversationBrowserProfilesDto } from '@sillage/protocol'
import { useKeepSignins } from '../../lib/browsers'
import { useTranslate } from '../../lib/i18n'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Field, InfoHint, Select } from '../ui'
import { BrowserFailure } from './BrowserErrorBanner'
import { SiteIcon } from './SiteIcon'

const NEW_PROFILE = '__new__'

/**
 * Keeps sign-ins made in a conversation's own browser in a profile, new or existing, from the
 * panel itself (card #234): the person signed in there, and had to go to the settings, create a
 * profile, open its browser and sign in again. The sites come checked; the conversation then works
 * in that profile, on the page it showed, its agent signed in.
 */
export function KeepSigninsDialog({ conversationId, sites, profiles, onClose }: {
  conversationId: string
  sites: Array<{ domain: string; url: string }>
  profiles: ConversationBrowserProfilesDto['profiles']
  onClose: () => void
}) {
  const t = useTranslate()
  const keep = useKeepSignins(conversationId)
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(sites.map((site) => site.domain)))
  const [target, setTarget] = useState<string>(NEW_PROFILE)
  const [name, setName] = useState('')
  const creating = target === NEW_PROFILE
  const ready = chosen.size > 0 && (!creating || name.trim().length > 0)
  const toggle = (domain: string, on: boolean) => setChosen((current) => {
    const next = new Set(current)
    if (on) next.add(domain)
    else next.delete(domain)
    return next
  })

  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('browser.keep.title')}
      hint={t('browser.keep.hint')}
      submitLabel={t('browser.keep.submit')}
      busy={keep.isPending}
      submitDisabled={!ready}
      // Awaited rather than given `onSuccess`: the panel moves to the profile's browser meanwhile,
      // remounting this dialog, and a mutation's own callbacks die with the first mount.
      onSubmit={() => {
        keep.mutateAsync({ domains: [...chosen], profileId: creating ? null : target, newProfileName: creating ? name.trim() : null })
          .then(onClose, () => { /* The banner below says it failed. */ })
      }}
    >
      <fieldset className="flex flex-col gap-1.5" data-keep-signins-sites>
        <legend className="mb-1 text-sm font-medium text-ink-soft">{t('browser.keep.sites')}</legend>
        {sites.map((site) => (
          <label key={site.domain} className="flex items-center gap-2 text-sm text-ink">
            <input type="checkbox" checked={chosen.has(site.domain)} onChange={(event) => toggle(site.domain, event.target.checked)} />
            <SiteIcon host={site.domain} size={14} />
            <span className="truncate">{site.domain}</span>
          </label>
        ))}
      </fieldset>
      <div className="flex items-end gap-1">
        <div className="min-w-0 flex-1">
          <Select<string>
            label={t('browser.keep.target')}
            value={target}
            onChange={setTarget}
            options={[
              { value: NEW_PROFILE, label: t('browser.keep.new') },
              ...profiles.map((profile) => ({ value: profile.id, label: profile.name, hint: profile.sites.slice(0, 3).join(', ') || undefined })),
            ]}
          />
        </div>
        <InfoHint label={t('browser.keep.target')}>{t('browser.keep.projectHint')}</InfoHint>
      </div>
      {creating ? (
        <Field
          label={t('browser.keep.name')}
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={BROWSER_PROFILE_NAME_MAX}
          placeholder={t('browserProfiles.namePlaceholder')}
          autoFocus
          data-keep-signins-name
        />
      ) : null}
      {keep.isError ? <BrowserFailure error={keep.error}><Banner>{t('browser.keep.failed')}</Banner></BrowserFailure> : null}
    </FormDialog>
  )
}
