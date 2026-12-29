import type { BrowserProfileDto, BrowserProfileSiteDto } from '@sillage/protocol'
import { Cookie, Ellipsis, Globe, Plus, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useAddBrowserProfileSite, useBrowserProfileSites, useRefreshBrowserProfileSite } from '../../lib/browsers'
import { useTranslate } from '../../lib/i18n'
import { Button, ContextMenuItem, ContextMenuSeparator, IconButton, ListCard, ListCards, ListRow, Menu, MenuItem, MenuSeparator, PageState, RowCause, Tag, cx } from '../ui'
import { BrowserFailure } from './BrowserErrorBanner'
import { EditSiteDialog, RemoveSiteDialog, SITE_STATUS, deskSiteDetail, siteFailureLabel, siteHost, siteNeedsPerson } from './BrowserProfileSites'
import { SiteIcon } from './SiteIcon'

/** Those that wait for the person come first, the one that lost its session before the others. */
const RANK = { signed_out: 0, challenge: 1, error: 2, signed_in: 3, unknown: 3 } as const

/**
 * The followed sites of a browser profile on larger screens, a tab of its page: each with its state
 * and when it was checked, then those the profile looks signed in to that nobody follows.
 */
export function DeskProfileSites({ profile, onOpen, onAdd }: {
  profile: BrowserProfileDto
  /** Shows a page in the profile's browser, to sign in there. */
  onOpen: (url: string) => void
  onAdd: () => void
}) {
  const t = useTranslate()
  const query = useBrowserProfileSites(profile.id)
  const detected = profile.canEdit ? query.data?.detected ?? [] : []
  const none = query.data?.sites.length === 0
  return (
    <ListCards data-browser-sites="">
      <PageState query={query} rows={4} tall failed={t('browserSites.desk.failed')} icon={<Globe size={22} />}
        // Signed in somewhere already: the detected sites below say so, not an empty state above them.
        empty={none && detected.length === 0 && {
          title: t('browserSites.empty'), text: t(profile.canEdit ? 'browserSites.empty.owner' : 'browserSites.empty.member'),
          action: profile.canEdit ? <Button size="sm" icon={<Plus size={16} />} onClick={onAdd} data-browser-site-add="">{t('browserSites.add')}</Button> : undefined,
        }}>
        {({ sites }) => <>
          {sites.length > 0 ? (
            <ListCard aria-label={t('browserSites.title')}>
              {[...sites].sort((a, b) => RANK[a.status] - RANK[b.status]).map((site) => <SiteRow key={site.id} profile={profile} site={site} onOpen={onOpen} />)}
            </ListCard>
          ) : null}
          {detected.length > 0 ? <Detected profileId={profile.id} hosts={detected} /> : null}
        </>}
      </PageState>
    </ListCards>
  )
}

function SiteRow({ profile, site, onOpen }: { profile: BrowserProfileDto; site: BrowserProfileSiteDto; onOpen: (url: string) => void }) {
  const t = useTranslate()
  const refresh = useRefreshBrowserProfileSite(profile.id)
  const [editing, setEditing] = useState(false)
  const [removing, setRemoving] = useState(false)
  const checking = site.refreshing || (refresh.isPending && refresh.variables === site.id)
  const status = SITE_STATUS[site.status]
  const check = () => { if (!checking) refresh.mutate(site.id) }
  const items = (Item: typeof MenuItem | typeof ContextMenuItem, Separator: typeof MenuSeparator) => <>
    <Item icon={<Globe size={14} />} onSelect={() => onOpen(site.url)}>{t('browserSites.desk.open')}</Item>
    <Item icon={<RefreshCw size={14} />} disabled={checking} onSelect={check}>{t('browserSites.test')}</Item>
    {profile.canEdit ? <>
      <Item icon={<SlidersHorizontal size={14} />} onSelect={() => setEditing(true)}>{t('browserSites.edit')}</Item>
      <Separator />
      <Item icon={<Trash2 size={14} />} tone="critical" onSelect={() => setRemoving(true)}>{t('browserSites.remove')}</Item>
    </> : null}
  </>
  return <>
    <ListRow
      icon={<SiteIcon host={siteHost(site)} />}
      title={site.domain}
      tag={checking ? null : <Tag tone={status.tone === 'neutral' ? undefined : status.tone}>{t(status.label)}</Tag>}
      hintLabel={site.domain}
      // The daemon's own words on what went wrong: technical, so behind the icon.
      hint={site.statusDetail && site.status !== 'signed_in' && !checking ? site.statusDetail : undefined}
      detail={deskSiteDetail(t, site, checking)}
      menu={items(ContextMenuItem, ContextMenuSeparator)}
      trailing={<>
        {siteNeedsPerson(site) && !checking ? (
          <Button size="sm" variant="secondary" onClick={() => onOpen(site.url)} data-browser-site-open="">
            {t(site.status === 'signed_out' ? 'browserSites.desk.reconnect' : 'browserSites.desk.open')}
          </Button>
        ) : null}
        <span className="contents @max-[32.49rem]/desk-body:hidden">
          <IconButton size="sm" label={t('browserSites.test')} aria-disabled={checking || undefined} onClick={check} data-browser-site-test="">
            <RefreshCw size={16} className={cx(checking && 'motion-safe:animate-spin')} />
          </IconButton>
          {profile.canEdit ? <>
            <IconButton size="sm" label={t('browserSites.edit')} onClick={() => setEditing(true)} data-browser-site-edit=""><SlidersHorizontal size={16} /></IconButton>
            <IconButton size="sm" label={t('browserSites.remove')} onClick={() => setRemoving(true)} data-browser-site-remove=""><Trash2 size={16} /></IconButton>
          </> : null}
        </span>
        {/* Three keys leave a narrow page no room for the name of the site. */}
        <span className="hidden @max-[32.49rem]/desk-body:contents">
          <Menu trigger={<IconButton size="sm" label={t('browserSites.desk.actions', { site: site.domain })}><Ellipsis size={16} /></IconButton>}>{items(MenuItem, MenuSeparator)}</Menu>
        </span>
      </>}
      below={refresh.error && !checking ? <BrowserFailure error={refresh.error}><RowCause tone="critical" live>{t('browserSites.desk.checkFailed')}</RowCause></BrowserFailure> : null}
    />
    {editing ? <EditSiteDialog profileId={profile.id} site={site} onClose={() => setEditing(false)} /> : null}
    {removing ? <RemoveSiteDialog profileId={profile.id} site={site} onClose={() => setRemoving(false)} /> : null}
  </>
}

/**
 * Hosts whose cookies look like a sign-in but are not followed: common sites follow by themselves,
 * these wait for a click, a cookie name being only a guess.
 */
function Detected({ profileId, hosts }: { profileId: string; hosts: Array<{ domain: string; url: string }> }) {
  const t = useTranslate()
  const add = useAddBrowserProfileSite(profileId)
  const failure = siteFailureLabel(add.error)
  return (
    <ListCard title={t('browserSites.detected')} hint={t('browserSites.detected.hint')}>
      {hosts.map((host) => (
        <ListRow key={host.domain} icon={<Cookie size={16} />} title={host.domain}
          below={failure && add.variables === host.url ? <RowCause tone="critical" live>{t(failure)}</RowCause> : null}
          trailing={<Button size="sm" variant="secondary" busy={add.isPending && add.variables === host.url} onClick={() => add.mutate(host.url)} data-browser-site-follow="">{t('browserSites.follow')}</Button>} />
      ))}
    </ListCard>
  )
}
