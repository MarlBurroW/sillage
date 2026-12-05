import { Globe, MonitorPlay, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { BROWSER_PROFILE_DESCRIPTION_MAX, BROWSER_PROFILE_NAME_MAX, type BrowserProfileDto } from '@sillage/protocol'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import {
  browserProfilePath,
  profileSaveFailure,
  useBrowserStatus,
  useCreateBrowserProfile,
  useDeleteBrowserProfile,
  useUpdateBrowserProfile,
} from '../../lib/browsers'
import { useCurrentUser } from '../../lib/session'
import { Badge, Banner, ConfirmDialog, Field, IconButton } from '../ui'
import { FormDialog, SettingsRow } from '../settings/SettingsKit'

/**
 * One browser profile (card #215), shared by Settings › Browser (personal profiles) and the project
 * page. Each page lists a single scope, so the row neither shows nor changes it. Opening leads to
 * the profile's own screen, where people sign in to sites.
 */
export function BrowserProfileRow({ profile }: { profile: BrowserProfileDto }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const remove = useDeleteBrowserProfile()
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const used = profile.lastUsedAt ? t('browserProfiles.used', { when: relativeDate(profile.lastUsedAt) }) : t('browserProfiles.neverUsed')
  const sites = profile.sites.total === 0 ? null : profile.sites.attention > 0
    ? t(profile.sites.attention > 1 ? 'browserProfiles.sitesAttention.other' : 'browserProfiles.sitesAttention.one', { count: profile.sites.attention, total: profile.sites.total })
    : t(profile.sites.total > 1 ? 'browserProfiles.sites.other' : 'browserProfiles.sites.one', { count: profile.sites.total })

  return (
    <>
      <SettingsRow
        icon={<Globe size={16} />}
        title={<><span className="truncate">{profile.name}</span>{profile.running ? <Badge tone="accent">{t('browserProfiles.running')}</Badge> : null}</>}
        detail={[profile.description, sites, used].filter(Boolean).join(' · ')}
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

/** Creates a profile in a scope, or edits one: its name and the accounts it holds. */
export function BrowserProfileDialog({ projectId, profile, onClose }: { projectId: string | null; profile?: BrowserProfileDto; onClose: () => void }) {
  const t = useTranslate()
  const create = useCreateBrowserProfile()
  const update = useUpdateBrowserProfile()
  const save = profile ? update : create
  const [name, setName] = useState(profile?.name ?? '')
  const [description, setDescription] = useState(profile?.description ?? '')
  const failure = profileSaveFailure(save.error)
  const submit = () => {
    const body = { name: name.trim(), description: description.trim() }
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
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        maxLength={BROWSER_PROFILE_DESCRIPTION_MAX}
        placeholder={t('browserProfiles.descriptionPlaceholder')}
      />
      {failure === 'failed' ? <Banner>{t('browserProfiles.saveFailed')}</Banner> : null}
    </FormDialog>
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
