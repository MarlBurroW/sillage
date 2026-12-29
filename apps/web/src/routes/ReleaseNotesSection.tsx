import { useState } from 'react'
import { ChevronRight, Download, ExternalLink, ScrollText, Sparkles } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { releaseVersion, type ReleaseHistoryEntry } from '@sillage/protocol'
import { Markdown } from '../components/chat/Markdown'
import { ReleaseNote } from '../components/ReleaseNote'
import { HeaderAction, SettingsGroup, SettingsHeader, SettingsRow } from '../components/settings/SettingsKit'
import { Badge, Button, Card, CardBody, ListCard, ListCards, PageNotice, PageState, Switch, Tag, buttonClass } from '../components/ui'
import { formatListDate } from '../lib/dates'
import { useTranslate } from '../lib/i18n'
import { releaseSummary } from '../lib/release-notes'
import { useReleaseHistory } from '../lib/system'
import { useUpdateWhatsNew, useUserSettings } from '../lib/user-settings'
import { usePhoneLayout } from '../lib/viewport'
import { openWhatsNew } from '../lib/whats-new'

/**
 * Open at first: what an update would bring, then what the installed version brought. A
 * development build places itself nowhere, so only the latest release opens.
 */
function opensFirst(release: ReleaseHistoryEntry, index: number): boolean {
  return release.relation === 'newer' || release.relation === 'installed' || (release.relation === null && index === 0)
}

/**
 * Every recent version's notes, readable before updating and at any time after. The update
 * itself stays on the About page, which knows how this installation updates.
 */
export function ReleaseNotesSection() {
  return usePhoneLayout() ? <PhoneReleaseNotes /> : <DeskReleaseNotes />
}

/** Which releases are unfolded: those the reader flipped away from their initial state are kept, not the state itself. */
function useUnfolded() {
  const [flipped, setFlipped] = useState<ReadonlySet<string>>(new Set())
  const flip = (tag: string) =>
    setFlipped((current) => {
      const next = new Set(current)
      if (!next.delete(tag)) next.add(tag)
      return next
    })
  return { flip, isOpen: (release: ReleaseHistoryEntry, index: number) => opensFirst(release, index) !== flipped.has(release.tag) }
}

const RELEASES_URL = 'https://github.com/MarlBurroW/sillage/releases'
const bareVersion = (tag: string) => tag.replace(/^v/, '')

/** A line per release, its own first sentence for a title, the notes under it. */
function DeskReleaseNotes() {
  const t = useTranslate()
  const query = useReleaseHistory()
  const { data } = query
  const { flip, isOpen } = useUnfolded()
  const { data: settings } = useUserSettings()
  const update = useUpdateWhatsNew()
  const whatsNew = settings?.whatsNew
  const installed = data?.version ? releaseVersion(data.version) : null
  const latest = data?.releases[0]
  return (
    <>
      <SettingsHeader title={t('settings.section.releaseNotes')} description={t('settings.section.releaseNotes.description')} hint={t('releaseNotes.description')}
        keys={installed ? [{ id: 'news', icon: <Sparkles size={18} />, label: t('whatsNew.settings.replay.short', { version: installed.replace(/\.\d+$/, '') }), onSelect: () => openWhatsNew({ from: null, to: installed }) }] : []}
        notice={data?.updateAvailable && latest ? (
          <PageNotice tone="info" icon={<Download size={16} className="text-accent" />} action={<Link to="/settings/a-propos" className={buttonClass({ size: 'low', variant: 'secondary' })}>{t('releaseNotes.update.open')}</Link>}>
            {t('releaseNotes.available', { version: bareVersion(latest.tag) })}
          </PageNotice>
        ) : undefined} />
      <ListCards>
        <ListCard aria-label={t('settings.section.releaseNotes')}>
          <SettingsRow icon={<Sparkles size={16} />} title={t('whatsNew.settings.show')} save={update}>
            <Switch label={t('whatsNew.settings.show')} checked={whatsNew?.showAfterUpdate ?? true} disabled={!whatsNew} onCheckedChange={(showAfterUpdate) => whatsNew && update.mutate({ ...whatsNew, showAfterUpdate })} />
          </SettingsRow>
        </ListCard>
        <PageState query={query} rows={8} failed={t('releaseNotes.loadError')} icon={<ScrollText size={22} />}
          empty={data?.releases.length === 0 && {
            title: t(data.checkError ? 'releaseNotes.loadError' : 'releaseNotes.empty'),
            text: data.checkError ? t(data.checkError === 'rate_limited' ? 'releaseNotes.error.rateLimited' : 'releaseNotes.error.network') : undefined,
            action: <Button size="sm" variant="secondary" onClick={() => void query.refetch()}>{t('editor.retry')}</Button>,
          }}>
          {({ releases }) => (
            <ListCard title={t('releaseNotes.versions')}>
              {releases.map((release, index) => {
                const open = isOpen(release, index)
                const id = `release-${release.tag}`
                return (
                  <li key={release.tag}>
                    <article aria-label={release.name}>
                      <h3>
                        <button type="button" className="desk-release" aria-expanded={open} aria-controls={id} onClick={() => flip(release.tag)}>
                          <ChevronRight size={16} aria-hidden="true" />
                          <b>{bareVersion(release.tag)}</b>
                          <span className="min-w-0 flex-1 truncate">{open ? null : releaseSummary(release.body)}</span>
                          {release.relation === 'newer' ? <Tag tone="accent">{t('releaseNotes.badge.newer')}</Tag> : release.relation === 'installed' ? <Tag tone="positive">{t('releaseNotes.badge.installed')}</Tag> : null}
                          {/* Notes bundled with the app carry no date. */}
                          {release.publishedAt ? <time dateTime={release.publishedAt}>{formatListDate(Date.parse(release.publishedAt))}</time> : null}
                        </button>
                      </h3>
                      <div id={id} hidden={!open} className="desk-release-notes">
                        {open ? <>
                          <Markdown text={release.body} />
                          <a href={release.htmlUrl} target="_blank" rel="noreferrer" data-ghost="low" className={buttonClass({ size: 'low', variant: 'ghost', className: 'mt-2' })}><ExternalLink size={14} aria-hidden="true" />{t('releaseNotes.onGithub')}</a>
                        </> : null}
                      </div>
                    </article>
                  </li>
                )
              })}
              {/* GitHub returns the most recent releases only: the rest of the history lives there. */}
              <li><a href={RELEASES_URL} target="_blank" rel="noreferrer" className="desk-more">{t('releaseNotes.older')}<ExternalLink size={14} aria-hidden="true" /></a></li>
            </ListCard>
          )}
        </PageState>
      </ListCards>
    </>
  )
}

function PhoneReleaseNotes() {
  const t = useTranslate()
  const navigate = useNavigate()
  const { data, isPending } = useReleaseHistory()
  const { flip, isOpen } = useUnfolded()
  const releases = data?.releases ?? []
  const latest = releases[0]

  return (
    <div className="flex flex-col gap-4">
      <SettingsHeader
        title={t('settings.section.releaseNotes')}
        description={t('settings.section.releaseNotes.description')}
        hint={t('releaseNotes.description')}
        action={<ReplayWhatsNew installed={data?.version ?? null} />}
      />

      <WhatsNewSetting />

      {data?.updateAvailable && latest ? (
        <Card>
          {/* Wraps rather than sitting beside the text: on a phone the text column got three words wide. */}
          <CardBody className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
            <div className="min-w-0 flex-1 basis-64">
              <h3 className="text-[0.9375rem] leading-tight font-semibold">
                {t('releaseNotes.update.title', { version: latest.tag.replace(/^v/, '') })}
              </h3>
              <p className="mt-1 text-sm text-ink-faint">{t('releaseNotes.update.description', { version: data.version })}</p>
            </div>
            <Button variant="secondary" onClick={() => navigate('/settings/a-propos')}>
              {t('releaseNotes.update.open')}
            </Button>
          </CardBody>
        </Card>
      ) : null}

      {isPending ? (
        <p className="text-sm text-ink-faint">{t('releaseNotes.loading')}</p>
      ) : releases.length === 0 ? (
        <p className="text-sm text-ink-faint">
          {data?.checkError === 'rate_limited'
            ? t('releaseNotes.error.rateLimited')
            : data?.checkError
              ? t('releaseNotes.error.network')
              : t('releaseNotes.empty')}
        </p>
      ) : (
        <Card>
          <CardBody className="flex flex-col gap-3">
            {releases.map((release, index) => (
              <ReleaseNote
                key={release.tag}
                release={release}
                open={isOpen(release, index)}
                onToggle={() => flip(release.tag)}
                badge={
                  release.relation === 'newer' ? (
                    <Badge tone="accent">{t('releaseNotes.badge.newer')}</Badge>
                  ) : release.relation === 'installed' ? (
                    <Badge tone="positive">{t('releaseNotes.badge.installed')}</Badge>
                  ) : null
                }
              />
            ))}
          </CardBody>
        </Card>
      )}

      {/* GitHub returns the most recent releases only: the rest of the history lives there. */}
      {releases.length > 0 ? (
        <a
          href="https://github.com/MarlBurroW/sillage/releases"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 self-start text-sm text-ink-faint hover:text-ink"
        >
          {t('releaseNotes.older')}
          <ExternalLink size={13} />
        </a>
      ) : null}
    </div>
  )
}

/** The window shown after an update, replayed for the installed version. */
function ReplayWhatsNew({ installed }: { installed: string | null }) {
  const t = useTranslate()
  const version = installed ? releaseVersion(installed) : null
  if (!version) return null
  return (
    <HeaderAction variant="secondary" icon={<Sparkles size={14} />} label={t('whatsNew.settings.replay', { version: version.replace(/\.\d+$/, '') })}
      onClick={() => openWhatsNew({ from: null, to: version })} />
  )
}

/** Whether that window opens after an update, for this account. */
function WhatsNewSetting() {
  const t = useTranslate()
  const { data: settings } = useUserSettings()
  const update = useUpdateWhatsNew()
  const state = settings?.whatsNew
  return (
    <SettingsGroup>
      <SettingsRow icon={<Sparkles size={16} />} title={t('whatsNew.settings.show')}>
        {state ? (
          <Switch
            label={t('whatsNew.settings.show')}
            checked={state.showAfterUpdate}
            onCheckedChange={(showAfterUpdate) => update.mutate({ ...state, showAfterUpdate })}
          />
        ) : null}
      </SettingsRow>
    </SettingsGroup>
  )
}
