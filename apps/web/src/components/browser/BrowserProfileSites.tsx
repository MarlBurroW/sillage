import { Download, FileUp, Globe, LoaderCircle, Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react'
import { useId, useRef, useState, type ChangeEvent } from 'react'
import { BROWSER_COOKIE_IMPORT_MAX, BROWSER_SITE_INTERVALS, type BrowserCookieImportResultDto, type BrowserProfileDto, type BrowserProfileSiteDto, type BrowserSiteStatus } from '@sillage/protocol'
import { relativeDate } from '../../lib/dates'
import { type MessageKey, useTranslate } from '../../lib/i18n'
import {
  siteSaveFailure,
  useAddBrowserProfileSite,
  useBrowserProfileSites,
  useBrowserSiteCookies,
  useDeleteBrowserProfileSite,
  useExportBrowserCookies,
  useImportBrowserCookies,
  useRefreshBrowserProfileSite,
  useUpdateBrowserProfileSite,
} from '../../lib/browsers'
import { fieldAttributes } from '../../lib/field-kind'
import { upperFirst } from '../../lib/format'
import { usePhoneLayout } from '../../lib/viewport'
import { Badge, Banner, Button, CheckBox, ConfirmDialog, EmptyState, Field, FieldError, FieldLabel, IconButton, InfoHint, PageNotice, RowCause, Select, TextArea, cx } from '../ui'
import { FormDialog, SettingsGroup, SettingsRow } from '../settings/SettingsKit'
import { BrowserFailure } from './BrowserErrorBanner'
import { SiteIcon } from './SiteIcon'

/**
 * The sites followed in a browser profile (card #215): for each, whether the profile is still
 * signed in, when Sillage last checked, when the session expires, and a button to check now.
 * Sillage visits each on its schedule; the visit itself keeps sliding sessions alive.
 */

export const SITE_STATUS: Record<BrowserSiteStatus, { tone: 'positive' | 'critical' | 'caution' | 'neutral'; label: MessageKey }> = {
  signed_in: { tone: 'positive', label: 'browserSites.status.signed_in' },
  signed_out: { tone: 'critical', label: 'browserSites.status.signed_out' },
  challenge: { tone: 'caution', label: 'browserSites.status.challenge' },
  error: { tone: 'caution', label: 'browserSites.status.error' },
  unknown: { tone: 'neutral', label: 'browserSites.status.unknown' },
}

/** Statuses that need the person, marked wherever the site appears. */
export function siteNeedsPerson(site: BrowserProfileSiteDto): boolean {
  return site.status === 'signed_out' || site.status === 'challenge' || site.status === 'error'
}

type Translate = ReturnType<typeof useTranslate>

const INTERVAL_LABELS: Record<number, MessageKey> = {
  0: 'browserSites.interval.0',
  6: 'browserSites.interval.6',
  12: 'browserSites.interval.12',
  24: 'browserSites.interval.24',
  72: 'browserSites.interval.72',
  168: 'browserSites.interval.168',
}

/**
 * What a site's line says under its name: the check under way, else when it was checked and until
 * when the session lasts (or when it was last seen signed in), and with `frequency` how often.
 */
export function siteDetail(t: Translate, site: BrowserProfileSiteDto, checking: boolean, frequency = true): string {
  if (checking) return t('browserSites.checking')
  if (site.lastRefreshAt === null) return t('browserSites.never')
  return [
    t('browserSites.checked', { when: relativeDate(site.lastRefreshAt) }),
    site.status === 'signed_in'
      ? site.sessionOnly ? t('browserSites.sessionOnly') : site.expiresAt ? t('browserSites.expires', { when: relativeDate(site.expiresAt) }) : null
      : site.lastSignedInAt ? t('browserSites.lastSignedIn', { when: relativeDate(site.lastSignedInAt) }) : null,
    frequency ? t(INTERVAL_LABELS[site.intervalHours] ?? 'browserSites.interval.24') : null,
  ].filter(Boolean).join(' · ')
}

/** The same on larger screens, where the check of a site says how often it comes back. */
export function deskSiteDetail(t: Translate, site: BrowserProfileSiteDto, checking: boolean): string {
  if (checking) return t('browserSites.checking')
  const often = t(site.intervalHours === 0 ? 'browserSites.desk.onDemand' : 'browserSites.desk.visits', { often: t(INTERVAL_LABELS[site.intervalHours] ?? 'browserSites.interval.24') })
  return [siteDetail(t, site, false, false).replaceAll(' · ', ', '), often].join(', ')
}

/** The site's host for its icon: where its page is visited, `www.` included. */
export function siteHost(site: Pick<BrowserProfileSiteDto, 'url' | 'domain'>): string {
  try {
    return new URL(site.url).host
  } catch {
    return site.domain
  }
}

/** Codes of the server's refusals, worded here. */
export function siteFailureLabel(error: unknown): MessageKey | null {
  const code = siteSaveFailure(error)
  if (!code) return null
  return code === 'browser_site_taken' ? 'browserSites.error.taken' : code === 'browser_site_other_host' ? 'browserSites.error.otherHost' : code === 'browser_site_invalid' ? 'browserSites.error.invalid' : 'browserSites.error.failed'
}

export function BrowserProfileSites({ profile }: { profile: BrowserProfileDto }) {
  const t = useTranslate()
  const { data } = useBrowserProfileSites(profile.id)
  const [adding, setAdding] = useState(false)
  const [importing, setImporting] = useState(false)
  const exporter = useExportBrowserCookies(profile)
  const sites = data?.sites ?? []

  return (
    <div className="flex flex-col gap-4" data-browser-sites>
      <div className="flex items-center gap-1">
        <h2 className="flex items-center gap-1 text-sm font-semibold">
          {t('browserSites.title')}
          <InfoHint label={t('browserSites.title')} size={13}>{t('browserSites.about')}</InfoHint>
        </h2>
        <span className="flex-1" />
        {profile.canEdit ? <>
          {/* Whoever holds these cookies holds the accounts: the profile's editor only. */}
          <IconButton size="sm" label={t('browserCookies.import')} onClick={() => setImporting(true)} data-browser-cookies-import><Upload size={15} /></IconButton>
          <IconButton size="sm" label={t('browserCookies.export')} disabled={exporter.isPending} onClick={() => exporter.mutate()} data-browser-cookies-export>
            {exporter.isPending ? <LoaderCircle size={15} className="motion-safe:animate-spin" /> : <Download size={15} />}
          </IconButton>
          <Button size="sm" icon={<Plus size={14} />} onClick={() => setAdding(true)} data-browser-site-add>{t('browserSites.add')}</Button>
        </> : null}
      </div>
      {exporter.error ? <BrowserFailure error={exporter.error}><Banner tone="critical">{t('browserCookies.export.failed')}</Banner></BrowserFailure> : null}
      {/* Signed in somewhere already: the detected sites below say so, not an empty state above them. */}
      {data === undefined || (sites.length === 0 && profile.canEdit && data.detected.length > 0) ? null : sites.length === 0 ? (
        <EmptyState icon={<Globe size={22} />} title={t('browserSites.empty')} description={t(profile.canEdit ? 'browserSites.empty.owner' : 'browserSites.empty.member')} />
      ) : (
        <SettingsGroup title={t('browserSites.followed')} count={sites.length}>
          {sites.map((site) => <SiteRow key={site.id} profile={profile} site={site} />)}
        </SettingsGroup>
      )}
      {profile.canEdit && (data?.detected.length ?? 0) > 0 ? <DetectedSites profileId={profile.id} hosts={data?.detected ?? []} /> : null}
      {adding ? <AddSiteDialog profileId={profile.id} suggestions={data?.detected ?? []} onClose={() => setAdding(false)} /> : null}
      {importing ? <ImportCookiesDialog profileId={profile.id} onClose={() => setImporting(false)} /> : null}
    </div>
  )
}

/**
 * Hosts whose cookies look like a sign-in but are not followed: common sites follow by themselves,
 * these wait for a click, a cookie name being only a guess.
 */
function DetectedSites({ profileId, hosts }: { profileId: string; hosts: Array<{ domain: string; url: string }> }) {
  const t = useTranslate()
  const add = useAddBrowserProfileSite(profileId)
  return (
    <SettingsGroup title={t('browserSites.detected')} count={hosts.length} hint={t('browserSites.detected.hint')}>
      {hosts.map((host) => (
        <SettingsRow key={host.domain} icon={<SiteIcon host={siteHost(host)} />} title={<span className="truncate">{host.domain}</span>}>
          <Button size="sm" variant="secondary" icon={<Plus size={14} />} busy={add.isPending && add.variables === host.url} onClick={() => add.mutate(host.url)} data-browser-site-follow>
            {t('browserSites.follow')}
          </Button>
        </SettingsRow>
      ))}
    </SettingsGroup>
  )
}

function SiteRow({ profile, site }: { profile: BrowserProfileDto; site: BrowserProfileSiteDto }) {
  const t = useTranslate()
  const refresh = useRefreshBrowserProfileSite(profile.id)
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const checking = site.refreshing || (refresh.isPending && refresh.variables === site.id)
  const status = SITE_STATUS[site.status]

  return (
    <>
      <SettingsRow
        icon={<SiteIcon host={siteHost(site)} />}
        title={<><span className="truncate">{site.domain}</span>{checking ? null : <Badge tone={status.tone}>{t(status.label)}</Badge>}</>}
        hintLabel={site.domain}
        // The daemon's own words on what went wrong: technical, so behind the icon.
        hint={site.statusDetail && site.status !== 'signed_in' && !checking ? site.statusDetail : undefined}
        detail={siteDetail(t, site, checking)}
      >
        <IconButton size="sm" label={t('browserSites.test')} disabled={checking} onClick={() => refresh.mutate(site.id)} data-browser-site-test>
          <RefreshCw size={15} className={cx(checking && 'motion-safe:animate-spin')} />
        </IconButton>
        {profile.canEdit ? <>
          <IconButton size="sm" label={t('browserSites.edit')} onClick={() => setEditing(true)} data-browser-site-edit><Pencil size={15} /></IconButton>
          <IconButton size="sm" label={t('browserSites.remove')} onClick={() => setRemoving(true)} data-browser-site-remove><Trash2 size={15} /></IconButton>
        </> : null}
      </SettingsRow>
      {editing ? <EditSiteDialog profileId={profile.id} site={site} onClose={() => setEditing(false)} /> : null}
      {removing ? <RemoveSiteDialog profileId={profile.id} site={site} onClose={() => setRemoving(false)} /> : null}
    </>
  )
}

/**
 * Removing a site signs the profile out of it by default (cookies and stored data deleted), which
 * is what people mean by removing an account. Unticked, the profile stays signed in and only the
 * checks stop: for a site an agent still needs, such as the Google account other sites sign in with.
 */
export function RemoveSiteDialog({ profileId, site, onClose }: { profileId: string; site: BrowserProfileSiteDto; onClose: () => void }) {
  const t = useTranslate()
  const remove = useDeleteBrowserProfileSite(profileId)
  const [signOut, setSignOut] = useState(true)
  const phone = usePhoneLayout()
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('browserSites.removeTitle', { domain: site.domain })}
      confirmLabel={t(signOut ? 'browserSites.remove.signOut' : 'browserSites.remove.unfollow')}
      tone="critical"
      busy={remove.isPending}
      onConfirm={() => remove.mutate({ id: site.id, signOut }, { onSuccess: onClose })}
    >
      <p>{t(signOut ? 'browserSites.removeBody.signOut' : 'browserSites.removeBody')}</p>
      {phone ? <label className="flex items-center gap-2 text-ink">
        <input type="checkbox" checked={signOut} onChange={(event) => setSignOut(event.target.checked)} className="size-4 accent-[var(--color-accent)]" data-browser-site-sign-out />
        {t('browserSites.remove.signOutToggle')}
      </label> : <CheckBox checked={signOut} onChange={setSignOut} data-browser-site-sign-out="">{t('browserSites.remove.signOutToggle')}</CheckBox>}
      {remove.error ? <BrowserFailure error={remove.error}><PageNotice box tone="critical">{t('browserSites.remove.failed')}</PageNotice></BrowserFailure> : null}
    </ConfirmDialog>
  )
}

const COOKIES_SAMPLE = '[{ "name": "…", "value": "…", "domain": ".example.com" }]'

/** The cookies of a file, in either format people have: a list (Cookie-Editor), or Playwright's state. */
function cookiesOf(text: string): unknown[] | null {
  try {
    const value = JSON.parse(text) as unknown
    const list = Array.isArray(value) ? value : value && typeof value === 'object' && Array.isArray((value as { cookies?: unknown }).cookies) ? (value as { cookies: unknown[] }).cookies : null
    return list && list.length > 0 ? list : null
  } catch {
    return null
  }
}

/** Cookies from a file into the profile: a session moved from another browser or tool. */
export function ImportCookiesDialog({ profileId, onClose }: { profileId: string; onClose: () => void }) {
  const t = useTranslate()
  const importer = useImportBrowserCookies(profileId)
  const [text, setText] = useState('')
  const [result, setResult] = useState<BrowserCookieImportResultDto | null>(null)
  // The name of the file read, beside its button: the field under it shows what is in it.
  const [file, setFile] = useState('')
  const picker = useRef<HTMLInputElement>(null)
  const phone = usePhoneLayout()
  const id = useId()
  const cookies = text.trim() ? cookiesOf(text) : null
  const tooMany = (cookies?.length ?? 0) > BROWSER_COOKIE_IMPORT_MAX
  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0]
    if (chosen) void chosen.text().then((content) => { setText(content); setFile(chosen.name) })
    // The same file again, once changed; on a phone the field itself shows its name.
    if (!phone) event.target.value = ''
  }

  if (result) {
    return (
      <ConfirmDialog open onOpenChange={(open) => { if (!open) onClose() }} title={t('browserCookies.import.title')} confirmLabel={t('browserCookies.import.done')} showCancel={false} onConfirm={onClose}>
        <p data-browser-cookies-imported>{t('browserCookies.import.result', { imported: result.imported, skipped: result.skipped })}</p>
        {result.followed.length ? <p>{t('browserCookies.import.followed', { sites: result.followed.join(', ') })}</p> : null}
      </ConfirmDialog>
    )
  }
  const refused = text.trim() && !cookies ? t('browserCookies.import.unreadable') : tooMany ? t('browserCookies.import.tooMany', { max: BROWSER_COOKIE_IMPORT_MAX }) : null
  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t('browserCookies.import.title')}
      hint={t('browserCookies.import.hint')}
      submitLabel={cookies ? t('browserCookies.import.submit', { count: cookies.length }) : t('browserCookies.import')}
      busy={importer.isPending}
      submitDisabled={!cookies || tooMany}
      missing={!text.trim() && { text: t('browserCookies.desk.missing'), field: `${id}-text` }}
      onSubmit={() => { if (cookies) importer.mutate(cookies, { onSuccess: setResult }) }}
    >
      {phone ? <>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{t('browserCookies.import.file')}</span>
          <input type="file" accept=".json,application/json" onChange={pick} className="text-sm text-ink-soft file:mr-3 file:rounded-md file:border file:border-line file:bg-sunken file:px-2.5 file:py-1 file:text-ink" data-browser-cookies-file />
        </label>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium">{t('browserCookies.import.paste')}</span>
          <textarea
            {...fieldAttributes('code')}
            value={text}
            onChange={(event) => setText(event.target.value)}
            rows={5}
            placeholder={COOKIES_SAMPLE}
            className="min-h-24 rounded-md border border-line bg-sunken px-2.5 py-2 font-mono text-xs text-ink focus:border-accent focus:outline-none"
            data-browser-cookies-text
          />
        </label>
        {refused ? <Banner tone="caution">{refused}</Banner> : null}
      </> : <>
        <div>
          <FieldLabel htmlFor={`${id}-file`}>{t('browserCookies.import.file')}</FieldLabel>
          <input ref={picker} type="file" accept=".json,application/json" hidden onChange={pick} data-browser-cookies-file="" />
          <span className="flex min-w-0 items-center gap-3">
            <Button id={`${id}-file`} size="sm" variant="secondary" type="button" icon={<FileUp size={16} />} onClick={() => picker.current?.click()}>{t('browserCookies.desk.choose')}</Button>
            <span role="status" className="min-w-0 truncate text-13 text-ink-soft">{file}</span>
          </span>
        </div>
        <div>
          <FieldLabel htmlFor={`${id}-text`}>{t('browserCookies.import.paste')}</FieldLabel>
          <TextArea code id={`${id}-text`} value={text} rows={6} invalid={refused !== null} aria-describedby={refused ? `${id}-refused` : undefined}
            onChange={(event) => { setText(event.target.value); setFile('') }} placeholder={COOKIES_SAMPLE} data-browser-cookies-text="" />
          {refused ? <FieldError id={`${id}-refused`}>{refused}</FieldError> : null}
        </div>
      </>}
      {importer.error ? <BrowserFailure error={importer.error}><PageNotice box tone="critical">{t('browserCookies.import.failed')}</PageNotice></BrowserFailure> : null}
    </FormDialog>
  )
}

export function AddSiteDialog({ profileId, suggestions, onClose }: { profileId: string; suggestions: Array<{ domain: string; url: string }>; onClose: () => void }) {
  const t = useTranslate()
  const add = useAddBrowserProfileSite(profileId)
  const [url, setUrl] = useState('')
  const phone = usePhoneLayout()
  const failure = siteFailureLabel(add.error)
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
      missing={!url.trim() && { text: t('browserSites.desk.missing'), field: 'browser-site' }}
      initialFocus="field"
      onSubmit={() => submit()}
    >
      <Field
        label={t('browserSites.url')}
        name="browser-site"
        kind="url"
        value={url}
        onChange={(event) => setUrl(event.target.value)}
        placeholder="github.com"
        error={failure ? t(failure) : undefined}
        autoFocus
        required
        data-browser-site-url
      />
      {suggestions.length === 0 ? null : !phone ? (
        <div>
          <FieldLabel>{t('browserSites.suggestions')}</FieldLabel>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((host) => (
              <Button key={host.domain} type="button" size="low" variant="secondary" icon={<SiteIcon host={siteHost(host)} size={14} />} disabled={add.isPending} onClick={() => setUrl(host.url)}>{host.domain}</Button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-ink-faint">{t('browserSites.suggestions')}</span>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((host) => (
              <button key={host.domain} type="button" disabled={add.isPending} onClick={() => submit(host.url)}
                className="flex items-center gap-1.5 rounded-full border border-line bg-sunken px-2.5 py-1 text-xs text-ink-soft hover:border-accent hover:text-accent">
                <SiteIcon host={siteHost(host)} size={13} />
                {host.domain}
              </button>
            ))}
          </div>
        </div>
      )}
    </FormDialog>
  )
}

const AUTO = '__auto__'

export function EditSiteDialog({ profileId, site, onClose }: { profileId: string; site: BrowserProfileSiteDto; onClose: () => void }) {
  const t = useTranslate()
  const update = useUpdateBrowserProfileSite(profileId)
  const cookies = useBrowserSiteCookies(profileId, site.id, true)
  const [url, setUrl] = useState(site.url)
  const [cookie, setCookie] = useState(site.sessionCookieChosen && site.sessionCookie ? site.sessionCookie : AUTO)
  const [frequency, setFrequency] = useState(String(site.intervalHours))
  const failure = siteFailureLabel(update.error)
  const phone = usePhoneLayout()
  // The chosen cookie stays offered even when the profile no longer holds it (signed out).
  const names = [...new Set([...(cookies.data ?? []).map((entry) => entry.name), ...(site.sessionCookie ? [site.sessionCookie] : [])])].sort()

  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={t(phone ? 'browserSites.editTitle' : 'browserSites.desk.editTitle', { domain: site.domain })}
      submitLabel={t('browserSites.save')}
      busy={update.isPending}
      onSubmit={() => update.mutate({ id: site.id, url, sessionCookie: cookie === AUTO ? null : cookie, intervalHours: Number(frequency) }, { onSuccess: onClose })}
    >
      <Field label={t('browserSites.page')} explain={phone ? undefined : t('browserSites.desk.page.hint')} kind="url" value={url} onChange={(event) => setUrl(event.target.value)} error={failure ? t(failure) : undefined} />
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
      {cookies.isLoading ? <p className="text-xs roomy:-mt-2 text-ink-faint">{t('browserSites.cookie.loading')}</p> : null}
      {cookies.error ? <BrowserFailure error={cookies.error}>{phone ? <Banner tone="caution">{t('browserSites.cookie.failed')}</Banner> : <div className="-mt-2"><RowCause>{t('browserSites.cookie.failed')}</RowCause></div>}</BrowserFailure> : null}
      <Select<string>
        label={t('browserSites.frequency')}
        value={frequency}
        onChange={setFrequency}
        options={BROWSER_SITE_INTERVALS.map((hours) => {
          const often = t(!phone && hours === 0 ? 'browserSites.desk.onDemandShort' : INTERVAL_LABELS[hours] ?? 'browserSites.interval.24')
          return { value: String(hours), label: phone ? often : upperFirst(often) }
        })}
      />
    </FormDialog>
  )
}
