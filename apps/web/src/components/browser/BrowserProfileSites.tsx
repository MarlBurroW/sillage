import { CircleAlert, CircleCheck, CircleDashed, CircleX, Globe, Pencil, Plus, RefreshCw, ShieldAlert, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { BROWSER_SITE_INTERVALS, type BrowserProfileDto, type BrowserProfileSiteDto, type BrowserSiteStatus } from '@sillage/protocol'
import { relativeDate } from '../../lib/dates'
import { type MessageKey, useTranslate } from '../../lib/i18n'
import {
  siteSaveFailure,
  useAddBrowserProfileSite,
  useBrowserProfileSites,
  useBrowserSiteCookies,
  useDeleteBrowserProfileSite,
  useRefreshBrowserProfileSite,
  useUpdateBrowserProfileSite,
} from '../../lib/browsers'
import { Badge, Banner, Button, ConfirmDialog, EmptyState, Field, IconButton, InfoHint, Select, cx } from '../ui'
import { FormDialog, SettingsGroup, SettingsRow } from '../settings/SettingsKit'

/**
 * The sites followed in a browser profile (card #215): for each, whether the profile is still
 * signed in, when Sillage last checked, when the session expires, and a button to check now.
 * Sillage visits each on its schedule; the visit itself keeps sliding sessions alive.
 */

const STATUS: Record<BrowserSiteStatus, { tone: 'positive' | 'critical' | 'caution' | 'neutral'; label: MessageKey; icon: typeof CircleCheck }> = {
  signed_in: { tone: 'positive', label: 'browserSites.status.signed_in', icon: CircleCheck },
  signed_out: { tone: 'critical', label: 'browserSites.status.signed_out', icon: CircleX },
  challenge: { tone: 'caution', label: 'browserSites.status.challenge', icon: ShieldAlert },
  error: { tone: 'caution', label: 'browserSites.status.error', icon: CircleAlert },
  unknown: { tone: 'neutral', label: 'browserSites.status.unknown', icon: CircleDashed },
}

const INTERVAL_LABELS: Record<number, MessageKey> = {
  0: 'browserSites.interval.0',
  6: 'browserSites.interval.6',
  12: 'browserSites.interval.12',
  24: 'browserSites.interval.24',
  72: 'browserSites.interval.72',
  168: 'browserSites.interval.168',
}

/** Codes of the server's refusals, worded here. */
function failureLabel(error: unknown): MessageKey | null {
  const code = siteSaveFailure(error)
  if (!code) return null
  return code === 'browser_site_taken' ? 'browserSites.error.taken' : code === 'browser_site_other_host' ? 'browserSites.error.otherHost' : code === 'browser_site_invalid' ? 'browserSites.error.invalid' : 'browserSites.error.failed'
}

export function BrowserProfileSites({ profile }: { profile: BrowserProfileDto }) {
  const t = useTranslate()
  const { data } = useBrowserProfileSites(profile.id)
  const [adding, setAdding] = useState(false)
  const sites = data?.sites ?? []

  return (
    <div className="flex flex-col gap-4" data-browser-sites>
      <div className="flex items-center gap-2">
        <h2 className="flex items-center gap-1 text-sm font-semibold">
          {t('browserSites.title')}
          <InfoHint label={t('browserSites.title')} size={13}>{t('browserSites.about')}</InfoHint>
        </h2>
        <span className="flex-1" />
        {profile.canEdit ? <Button size="sm" icon={<Plus size={14} />} onClick={() => setAdding(true)} data-browser-site-add>{t('browserSites.add')}</Button> : null}
      </div>
      {data === undefined ? null : sites.length === 0 ? (
        <EmptyState icon={<Globe size={22} />} title={t('browserSites.empty')} description={t(profile.canEdit ? 'browserSites.empty.owner' : 'browserSites.empty.member')} />
      ) : (
        <SettingsGroup title={t('browserSites.followed')} count={sites.length}>
          {sites.map((site) => <SiteRow key={site.id} profile={profile} site={site} />)}
        </SettingsGroup>
      )}
      {adding ? <AddSiteDialog profileId={profile.id} suggestions={data?.suggestions ?? []} onClose={() => setAdding(false)} /> : null}
    </div>
  )
}

function SiteRow({ profile, site }: { profile: BrowserProfileDto; site: BrowserProfileSiteDto }) {
  const t = useTranslate()
  const refresh = useRefreshBrowserProfileSite(profile.id)
  const remove = useDeleteBrowserProfileSite(profile.id)
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const checking = site.refreshing || (refresh.isPending && refresh.variables === site.id)
  const status = STATUS[site.status]
  const Icon = checking ? RefreshCw : status.icon

  const detail = checking ? t('browserSites.checking') : site.lastRefreshAt === null ? t('browserSites.never') : [
    t('browserSites.checked', { when: relativeDate(site.lastRefreshAt) }),
    site.status === 'signed_in'
      ? site.sessionOnly ? t('browserSites.sessionOnly') : site.expiresAt ? t('browserSites.expires', { when: relativeDate(site.expiresAt) }) : null
      : site.lastSignedInAt ? t('browserSites.lastSignedIn', { when: relativeDate(site.lastSignedInAt) }) : null,
    t(INTERVAL_LABELS[site.intervalHours] ?? 'browserSites.interval.24'),
  ].filter(Boolean).join(' · ')

  return (
    <>
      <SettingsRow
        icon={<Icon size={16} className={cx(checking && 'animate-spin', !checking && site.status === 'signed_in' && 'text-positive', !checking && site.status === 'signed_out' && 'text-critical', !checking && (site.status === 'challenge' || site.status === 'error') && 'text-caution')} />}
        title={<><span className="truncate">{site.domain}</span>{checking ? null : <Badge tone={status.tone}>{t(status.label)}</Badge>}</>}
        hintLabel={site.domain}
        // The daemon's own words on what went wrong: technical, so behind the icon.
        hint={site.statusDetail && site.status !== 'signed_in' && !checking ? site.statusDetail : undefined}
        detail={detail}
      >
        <IconButton size="sm" label={t('browserSites.test')} disabled={checking} onClick={() => refresh.mutate(site.id)} data-browser-site-test>
          <RefreshCw size={15} className={cx(checking && 'animate-spin')} />
        </IconButton>
        {profile.canEdit ? <>
          <IconButton size="sm" label={t('browserSites.edit')} onClick={() => setEditing(true)} data-browser-site-edit><Pencil size={15} /></IconButton>
          <IconButton size="sm" label={t('browserSites.remove')} onClick={() => setConfirming(true)}><Trash2 size={15} /></IconButton>
        </> : null}
      </SettingsRow>
      {editing ? <EditSiteDialog profileId={profile.id} site={site} onClose={() => setEditing(false)} /> : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('browserSites.removeTitle', { domain: site.domain })}
        confirmLabel={t('browserSites.remove')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => remove.mutate(site.id, { onSuccess: () => setConfirming(false) })}
      >
        <p className="text-sm text-ink-soft">{t('browserSites.removeBody')}</p>
      </ConfirmDialog>
    </>
  )
}

function AddSiteDialog({ profileId, suggestions, onClose }: { profileId: string; suggestions: string[]; onClose: () => void }) {
  const t = useTranslate()
  const add = useAddBrowserProfileSite(profileId)
  const [url, setUrl] = useState('')
  const failure = failureLabel(add.error)
  const submit = (value = url) => {
    if (value.trim()) add.mutate(value.trim(), { onSuccess: onClose })
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('browserSites.addTitle')}
      hint={t('browserSites.addHint')}
      submitLabel={t('browserSites.add')}
      busy={add.isPending}
      submitDisabled={!url.trim()}
      onSubmit={() => submit()}
    >
      <Field
        label={t('browserSites.url')}
        value={url}
        onChange={(event) => setUrl(event.target.value)}
        placeholder="github.com"
        error={failure ? t(failure) : undefined}
        autoFocus
        required
        data-browser-site-url
      />
      {suggestions.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-ink-faint">{t('browserSites.suggestions')}</span>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((host) => (
              <button key={host} type="button" disabled={add.isPending} onClick={() => submit(host)}
                className="rounded-full border border-line bg-sunken px-2.5 py-1 text-xs text-ink-soft hover:border-accent hover:text-accent">
                {host}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </FormDialog>
  )
}

const AUTO = '__auto__'

function EditSiteDialog({ profileId, site, onClose }: { profileId: string; site: BrowserProfileSiteDto; onClose: () => void }) {
  const t = useTranslate()
  const update = useUpdateBrowserProfileSite(profileId)
  const cookies = useBrowserSiteCookies(profileId, site.id, true)
  const [url, setUrl] = useState(site.url)
  const [cookie, setCookie] = useState(site.sessionCookieChosen && site.sessionCookie ? site.sessionCookie : AUTO)
  const [frequency, setFrequency] = useState(String(site.intervalHours))
  const failure = failureLabel(update.error)
  // The chosen cookie stays offered even when the profile no longer holds it (signed out).
  const names = [...new Set([...(cookies.data ?? []).map((entry) => entry.name), ...(site.sessionCookie ? [site.sessionCookie] : [])])].sort()

  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('browserSites.editTitle', { domain: site.domain })}
      submitLabel={t('browserSites.save')}
      busy={update.isPending}
      onSubmit={() => update.mutate({ id: site.id, url, sessionCookie: cookie === AUTO ? null : cookie, intervalHours: Number(frequency) }, { onSuccess: onClose })}
    >
      <Field label={t('browserSites.page')} value={url} onChange={(event) => setUrl(event.target.value)} error={failure ? t(failure) : undefined} />
      <Select<string>
        label={t('browserSites.cookie')}
        value={cookie}
        onChange={setCookie}
        options={[
          // The detected cookie, named so the person sees what automatic detection settled on.
          { value: AUTO, label: !site.sessionCookieChosen && site.sessionCookie ? `${t('browserSites.cookie.auto')} (${site.sessionCookie})` : t('browserSites.cookie.auto') },
          ...names.map((name) => {
            const entry = cookies.data?.find((candidate) => candidate.name === name)
            return { value: name, label: name, hint: entry ? entry.expiresAt ? t('browserSites.expires', { when: relativeDate(entry.expiresAt) }) : t('browserSites.sessionOnly') : t('browserSites.cookie.absent') }
          }),
        ]}
      />
      {cookies.isLoading ? <p className="text-xs text-ink-faint">{t('browserSites.cookie.loading')}</p> : null}
      {cookies.error ? <Banner tone="caution">{t('browserSites.cookie.failed')}</Banner> : null}
      <Select<string>
        label={t('browserSites.frequency')}
        value={frequency}
        onChange={setFrequency}
        options={BROWSER_SITE_INTERVALS.map((hours) => ({ value: String(hours), label: t(INTERVAL_LABELS[hours] ?? 'browserSites.interval.24') }))}
      />
    </FormDialog>
  )
}
