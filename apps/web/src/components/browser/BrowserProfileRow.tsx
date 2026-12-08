import { ChevronDown, Globe, MonitorPlay, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { Fragment, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { BROWSER_PROFILE_DESCRIPTION_MAX, BROWSER_PROFILE_NAME_MAX, DEFAULT_SEARCH_ENGINE, SEARCH_ENGINES, type BrowserProfileDto, type BrowserProfileSiteDto } from '@sillage/protocol'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import { useUserSettings } from '../../lib/user-settings'
import {
  browserProfilePath,
  profileSaveFailure,
  useBrowserHistoryCount,
  useBrowserProfileSites,
  useBrowserStatus,
  useClearBrowserHistory,
  useCreateBrowserProfile,
  useDeleteBrowserProfile,
  useRefreshBrowserProfileSite,
  useUpdateBrowserProfile,
} from '../../lib/browsers'
import { useCurrentUser } from '../../lib/session'
import { Badge, Banner, Button, ConfirmDialog, Field, IconButton, cx } from '../ui'
import { FormDialog, SettingsRow } from '../settings/SettingsKit'
import { RemoveSiteDialog, SITE_STATUS, siteDetail, siteHost } from './BrowserProfileSites'
import { SiteIcon } from './SiteIcon'

/**
 * One browser profile (card #215), shared by Settings › Sillage browsers (personal profiles) and
 * the project page. Each page lists a single scope, so the row neither shows nor changes it.
 * Opening leads to the profile's own screen, where people sign in to sites; its followed sites
 * unfold under the row, from the count in its detail line.
 */
export function BrowserProfileRow({ profile }: { profile: BrowserProfileDto }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const remove = useDeleteBrowserProfile()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [unfolded, setUnfolded] = useState(false)
  const used = profile.lastUsedAt ? t('browserProfiles.used', { when: relativeDate(profile.lastUsedAt) }) : t('browserProfiles.neverUsed')
  const sites = profile.sites.total === 0 ? null : profile.sites.attention > 0
    ? t(profile.sites.attention > 1 ? 'browserProfiles.sitesAttention.other' : 'browserProfiles.sitesAttention.one', { count: profile.sites.attention, total: profile.sites.total })
    : t(profile.sites.total > 1 ? 'browserProfiles.sites.other' : 'browserProfiles.sites.one', { count: profile.sites.total })
  const parts: ReactNode[] = [
    profile.description || null,
    sites ? (
      <button type="button" aria-expanded={unfolded} onClick={() => setUnfolded((value) => !value)} data-browser-profile-sites-toggle
        className={cx('inline-flex items-center gap-0.5 rounded hover:text-ink focus-visible:outline-2 focus-visible:outline-accent', profile.sites.attention > 0 && 'text-critical')}>
        {sites}
        <ChevronDown size={12} className={cx('transition-transform', unfolded && 'rotate-180')} />
      </button>
    ) : null,
    used,
  ].filter(Boolean)

  return (
    <>
      <SettingsRow
        icon={<Globe size={16} />}
        title={<><span className="truncate">{profile.name}</span>{profile.running ? <Badge tone="accent">{t('browserProfiles.running')}</Badge> : null}</>}
        detail={parts.map((part, index) => <Fragment key={index}>{index > 0 ? ' · ' : null}{part}</Fragment>)}
      >
        <IconButton size="sm" label={t('browserProfiles.open')} onClick={() => navigate(browserProfilePath(profile.id))} data-browser-profile-open>
          <MonitorPlay size={15} />
        </IconButton>
        {profile.canEdit ? <>
          <IconButton size="sm" label={t('browserProfiles.edit')} onClick={() => setEditing(true)} data-browser-profile-edit>
            <Pencil size={15} />
          </IconButton>
          <IconButton size="sm" label={t('browserProfiles.delete')} onClick={() => setConfirming(true)}>
            <Trash2 size={15} />
          </IconButton>
        </> : null}
      </SettingsRow>
      {unfolded && sites ? <ProfileSitesPreview profile={profile} /> : null}
      {editing ? <BrowserProfileDialog projectId={profile.projectId} profile={profile} onClose={() => setEditing(false)} /> : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('browserProfiles.deleteTitle', { name: profile.name })}
        confirmLabel={t('browserProfiles.delete')}
        tone="critical"
        busy={remove.isPending}
        onConfirm={() => remove.mutate(profile.id, { onSuccess: () => setConfirming(false) })}
      >
        <p className="text-sm text-ink-soft">{t('browserProfiles.deleteBody')}</p>
      </ConfirmDialog>
    </>
  )
}

/**
 * A profile's followed sites under its row: each with its state, a check and, for its editor, the
 * removal (sign out); the full view, with frequencies and cookies, stays on the profile's screen.
 */
function ProfileSitesPreview({ profile }: { profile: BrowserProfileDto }) {
  const t = useTranslate()
  const { data } = useBrowserProfileSites(profile.id)
  return (
    <li className="bg-sunken/50 px-5 py-2" data-browser-profile-sites>
      <ul className="flex flex-col">
        {(data?.sites ?? []).map((site) => <PreviewSite key={site.id} profile={profile} site={site} />)}
      </ul>
      <Link to={`${browserProfilePath(profile.id)}?tab=sites`} className="mt-1 inline-block py-1 text-xs font-medium text-accent hover:underline">{t('browserProfiles.sites.manage')}</Link>
    </li>
  )
}

function PreviewSite({ profile, site }: { profile: BrowserProfileDto; site: BrowserProfileSiteDto }) {
  const t = useTranslate()
  const refresh = useRefreshBrowserProfileSite(profile.id)
  const [removing, setRemoving] = useState(false)
  const checking = site.refreshing || (refresh.isPending && refresh.variables === site.id)
  const status = SITE_STATUS[site.status]
  return (
    <li className="flex min-h-10 items-center gap-2.5 text-sm" data-browser-profile-site={site.domain}>
      <SiteIcon host={siteHost(site)} />
      <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-2">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium">{site.domain}</span>
          {checking ? null : <Badge tone={status.tone}>{t(status.label)}</Badge>}
        </span>
        <span className="truncate text-xs text-ink-faint">{siteDetail(t, site, checking, false)}</span>
      </span>
      <IconButton size="sm" label={t('browserSites.test')} disabled={checking} onClick={() => refresh.mutate(site.id)}>
        <RefreshCw size={14} className={cx(checking && 'animate-spin')} />
      </IconButton>
      {profile.canEdit ? <IconButton size="sm" label={t('browserSites.remove')} onClick={() => setRemoving(true)} data-browser-site-remove><Trash2 size={14} /></IconButton> : null}
      {removing ? <RemoveSiteDialog profileId={profile.id} site={site} onClose={() => setRemoving(false)} /> : null}
    </li>
  )
}

/** Creates a profile in a scope, or edits one: its name, the accounts it holds, its home page and history. */
export function BrowserProfileDialog({ projectId, profile, onClose }: { projectId: string | null; profile?: BrowserProfileDto; onClose: () => void }) {
  const t = useTranslate()
  const create = useCreateBrowserProfile()
  const update = useUpdateBrowserProfile()
  const save = profile ? update : create
  const [name, setName] = useState(profile?.name ?? '')
  // Descriptions were longer before they became a few words: cut, rather than refused at saving.
  const [description, setDescription] = useState((profile?.description ?? '').slice(0, BROWSER_PROFILE_DESCRIPTION_MAX))
  // Left empty, the home page is the account's search engine's: Google only for those who chose it.
  const engineHome = SEARCH_ENGINES[useUserSettings().data?.searchEngine ?? DEFAULT_SEARCH_ENGINE].home
  const [homeUrl, setHomeUrl] = useState(profile?.homeUrl ?? '')
  const failure = profileSaveFailure(save.error)
  const submit = () => {
    const body = { name: name.trim(), description: description.trim(), homeUrl: homeUrl.trim() || engineHome }
    if (!body.name) return
    if (profile) update.mutate({ id: profile.id, ...body }, { onSuccess: onClose })
    else create.mutate({ ...body, projectId }, { onSuccess: onClose })
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => { if (!open) onClose() }}
      title={profile ? t('browserProfiles.editTitle', { name: profile.name }) : t('browserProfiles.createTitle')}
      hint={t('browserProfiles.createHint')}
      submitLabel={t(profile ? 'browserProfiles.save' : 'browserProfiles.create')}
      busy={save.isPending}
      submitDisabled={!name.trim()}
      onSubmit={submit}
    >
      <Field
        label={t('browserProfiles.name')}
        value={name}
        onChange={(event) => setName(event.target.value)}
        maxLength={BROWSER_PROFILE_NAME_MAX}
        placeholder={t('browserProfiles.namePlaceholder')}
        error={failure === 'taken' ? t('browserProfiles.nameTaken') : undefined}
        autoFocus
        required
        data-browser-profile-name
      />
      <Field
        label={t('browserProfiles.description')}
        // Agents read it to choose between profiles (audit of card #234, n°28).
        hint={t('browserProfiles.description.hint')}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        maxLength={BROWSER_PROFILE_DESCRIPTION_MAX}
        placeholder={t('browserProfiles.descriptionPlaceholder')}
      />
      <Field
        label={t('browserProfiles.homeUrl')}
        value={homeUrl}
        onChange={(event) => setHomeUrl(event.target.value)}
        placeholder={engineHome}
        inputMode="url"
        spellCheck={false}
        error={failure === 'homeUrl' ? t('browserProfiles.homeUrl.invalid') : undefined}
        data-browser-profile-home
      />
      {profile ? <ProfileHistory profileId={profile.id} /> : null}
      {failure === 'failed' ? <Banner>{t('browserProfiles.saveFailed')}</Banner> : null}
    </FormDialog>
  )
}

/** The pages the profile remembers for its address bar, and the way to forget them. */
function ProfileHistory({ profileId }: { profileId: string }) {
  const t = useTranslate()
  const { data: count } = useBrowserHistoryCount(profileId)
  const clear = useClearBrowserHistory(profileId)
  const [confirming, setConfirming] = useState(false)
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-medium">{t('browserProfiles.history')}</span>
        <span className="text-xs text-ink-faint" data-browser-profile-history-count>{count === undefined ? '…' : t(count === 1 ? 'browserProfiles.history.count.one' : 'browserProfiles.history.count.other', { count })}</span>
      </span>
      <Button type="button" size="sm" variant="secondary" disabled={!count} onClick={() => setConfirming(true)} data-browser-profile-history-clear>{t('browserProfiles.history.clear')}</Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t('browserProfiles.history.clearTitle')}
        confirmLabel={t('browserProfiles.history.clear')}
        tone="critical"
        busy={clear.isPending}
        onConfirm={() => clear.mutate(undefined, { onSuccess: () => setConfirming(false) })}
      >
        <p>{t('browserProfiles.history.clearBody')}</p>
      </ConfirmDialog>
    </div>
  )
}

/** Profiles need the browser engine of the agent tools; say so where they are listed. */
export function BrowserEngineNotice() {
  const t = useTranslate()
  const { data: status } = useBrowserStatus()
  const { data: me } = useCurrentUser()
  if (!status || status.ready) return null
  return (
    <Banner tone="caution">
      {t('browserProfiles.noEngine')}{' '}
      {me?.isAdmin ? <Link to="/settings/outils-agents" className="font-medium underline">{t('browserProfiles.noEngine.link')}</Link> : t('browserProfiles.noEngine.askAdmin')}
    </Banner>
  )
}
