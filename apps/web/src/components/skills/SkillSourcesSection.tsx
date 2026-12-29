import { SkillLoading, SkillSpinner } from './SkillLoading'
import { Ellipsis, ExternalLink, GitBranch, Library, MoreHorizontal, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { SkillSourceDto } from '@sillage/protocol'
import { refusalOf } from '../../lib/api'
import { relativeDate } from '../../lib/dates'
import { useTranslate } from '../../lib/i18n'
import {
  shortCommit,
  useCreateSkillSource,
  useDeleteSkillSource,
  useRefreshSkillSource,
  useSkillSources,
  useUpdateSkillSource,
} from '../../lib/skill-sources'
import { usePhoneLayout } from '../../lib/viewport'
import { Badge, Banner, Button, Card, CardBody, ConfirmDialog, ContextMenuItem, ContextMenuSeparator, Field, FieldLabel, IconButton, Input, ListCard, ListRow, Menu, MenuItem, MenuSeparator, PageNotice, PageState, RowCause, Switch, Tag } from '../ui'
import { GitHubMark } from '../board/GitHubMark'
import { CatalogDialog } from './CatalogDialog'
import { SkillDialog } from './SkillDialog'

/** Catalog destination: source and optional initial skill. */
interface Browsing {
  sourceId: string
  skillName: string | null
}

/**
 * Repositories supplying library skills. Administrators declare and refresh sources; everyone can
 * browse to install within owned projects.
 */
export function SkillSourcesSection({ isAdmin }: { isAdmin: boolean }) {
  const t = useTranslate()
  const query = useSkillSources()
  const { data, isLoading, error } = query
  const sources = data?.sources ?? []
  const [browsing, setBrowsing] = useState<Browsing | null>(null)
  const [adding, setAdding] = useState(false)
  if (!usePhoneLayout()) return <>
    <PageState query={query} rows={3} tall failed={t('skills.desk.sourcesFailed')} icon={<GitBranch size={22} />}
      empty={data?.sources.length === 0 && {
        title: t('skills.desk.noSource'), text: t('skills.sources.description'),
        action: isAdmin ? <Button size="sm" icon={<Plus size={16} />} onClick={() => setAdding(true)}>{t('skills.sources.add')}</Button> : undefined,
      }}>
      <ListCard title={t('skills.sources.title')} count={sources.length} hint={t('skills.sources.description')}
        action={isAdmin ? <Button size="low" variant="ghost" icon={<Plus size={14} />} onClick={() => setAdding(true)}>{t('skills.sources.add')}</Button> : null}>
        {sources.map((source) => <DeskSourceRow key={source.id} source={source} isAdmin={isAdmin} onBrowse={() => setBrowsing({ sourceId: source.id, skillName: null })} />)}
      </ListCard>
    </PageState>
    {adding ? <AddSourceDialog onClose={() => setAdding(false)} onAdded={(id) => { setAdding(false); setBrowsing({ sourceId: id, skillName: null }) }} /> : null}
    {browsing ? <CatalogDialog key={browsing.sourceId} open onClose={() => setBrowsing(null)} sourceId={browsing.sourceId} skillName={browsing.skillName} scope="global" projectId={null} /> : null}
  </>

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink-soft">{t('skills.sources.title')}</h2>
          <p className="text-xs text-ink-faint">{t('skills.sources.description')}</p>
        </div>
        {isAdmin ? (
          <Button size="sm" variant="secondary" icon={<Plus size={15} />} onClick={() => setAdding(true)}>
            {t('skills.sources.add')}
          </Button>
        ) : null}
      </div>

      {adding ? <AddSourceDialog onClose={() => setAdding(false)} onAdded={(id) => { setAdding(false); setBrowsing({ sourceId: id, skillName: null }) }} /> : null}
      {isLoading ? <SkillLoading label={t('skills.loading.sources')} rows={3} /> : null}
      {error ? <Banner>{error.message}</Banner> : null}
      {!isLoading && !error && sources.length === 0 ? <p className="py-8 text-center text-sm text-ink-faint">{t('skills.sources.empty')}</p> : null}

      {sources.map((source) => (
        <SourceRow
          key={source.id}
          source={source}
          isAdmin={isAdmin}
          onBrowse={() => setBrowsing({ sourceId: source.id, skillName: null })}
        />
      ))}

      {browsing ? <CatalogDialog
        key={browsing ? `${browsing.sourceId}:${browsing.skillName ?? ''}` : 'none'}
        open
        onClose={() => setBrowsing(null)}
        sourceId={browsing?.sourceId ?? null}
        skillName={browsing?.skillName ?? null}
        scope="global"
        projectId={null}
      /> : null}
    </section>
  )
}

/** A repository on larger screens: what it holds, since when, and why it could not be read, under it. */
function DeskSourceRow({ source, isAdmin, onBrowse }: { source: SkillSourceDto; isAdmin: boolean; onBrowse: () => void }) {
  const t = useTranslate()
  const refresh = useRefreshSkillSource()
  const update = useUpdateSkillSource()
  const remove = useDeleteSkillSource()
  const [confirming, setConfirming] = useState(false)
  const fetched = source.lastCommit !== null
  const busy = refresh.isPending
  const page = source.url.startsWith('https://') ? source.url : /^[\w.-]+\/[\w.-]+$/.test(source.url) ? `https://github.com/${source.url}` : null
  const failure = busy ? null : refusalOf(refresh.error) ?? source.lastError
  const again = isAdmin ? <Button size="low" variant="secondary" onClick={() => refresh.mutate(source.id)}>{t('editor.retry')}</Button> : undefined
  const items = (Item: typeof MenuItem | typeof ContextMenuItem, Separator: typeof MenuSeparator) => <>
    {isAdmin ? <Item icon={<RefreshCw size={14} />} disabled={busy} onSelect={() => refresh.mutate(source.id)}>{t('skills.sources.refresh')}</Item> : null}
    {page ? <Item icon={<ExternalLink size={14} />} onSelect={() => { window.open(page, '_blank', 'noopener,noreferrer') }}>{t('skills.desk.openRepository')}</Item> : null}
    {isAdmin ? <>
      <Separator />
      <Item icon={<Trash2 size={14} />} tone="critical" onSelect={() => setConfirming(true)}>{t('skills.action.delete')}</Item>
    </> : null}
  </>
  const has = isAdmin || page !== null
  return <>
    <ListRow
      icon={page?.startsWith('https://github.com/') ? <GitHubMark size={16} /> : <GitBranch size={16} />}
      title={source.name}
      hint={<code className="font-mono wrap-anywhere">{source.url}{source.ref ? ` @ ${source.ref}` : ''}{source.subpath ? ` · ${source.subpath}/` : ''}</code>}
      tag={<>
        {source.builtin ? <Tag>{t('skills.sources.builtin')}</Tag> : null}
        {failure ? <Tag tone="caution">{t('skills.desk.sourceFailed')}</Tag> : null}
        {!source.enabled && !isAdmin ? <Tag>{t('skills.state.disabled')}</Tag> : null}
      </>}
      detail={busy ? <span role="status" className="flex items-center gap-1.5"><SkillSpinner size={12} />{t('skills.sources.refreshing')}</span>
        : fetched && source.lastFetchedAt !== null ? t(source.skillCount === 1 ? 'skills.desk.fetched.one' : 'skills.desk.fetched.other', { count: source.skillCount ?? 0, commit: shortCommit(source.lastCommit), when: relativeDate(source.lastFetchedAt) }) : t('skills.sources.never')}
      menu={has ? items(ContextMenuItem, ContextMenuSeparator) : undefined}
      trailing={<>
        {fetched ? <Button size="sm" variant="secondary" disabled={!source.enabled} onClick={onBrowse}>{t('skills.sources.browse')}</Button>
          : isAdmin ? <Button size="sm" variant="secondary" busy={busy} onClick={() => refresh.mutate(source.id)}>{t('skills.desk.fetch')}</Button> : null}
        {isAdmin ? <Switch checked={source.enabled} label={source.name} disabled={update.isPending} onCheckedChange={() => update.mutate({ id: source.id, enabled: !source.enabled })} /> : null}
        {has ? <Menu trigger={<IconButton size="sm" label={t('skills.desk.actions', { name: source.name })}><Ellipsis size={16} /></IconButton>}>{items(MenuItem, MenuSeparator)}</Menu> : null}
      </>}
      below={failure || update.error ? <>
        {failure ? <RowCause live={refresh.isError} action={again}>{failure}{fetched ? ` ${t('skills.desk.stillOffered')}` : ''}</RowCause> : null}
        {update.error ? <RowCause live tone="critical">{update.error.message}</RowCause> : null}
      </> : null}
    />
    <ConfirmDialog open={confirming} onOpenChange={(open) => { setConfirming(open); remove.reset() }} title={t('skills.sources.delete.title', { name: source.name })}
      confirmLabel={t('skills.sources.delete.confirm')} tone="critical" busy={remove.isPending} onConfirm={() => remove.mutate(source.id, { onSuccess: () => setConfirming(false) })}>
      {t('skills.sources.delete.body')}
      {remove.error ? <PageNotice box tone="critical">{remove.error.message}</PageNotice> : null}
    </ConfirmDialog>
  </>
}

function SourceRow({ source, isAdmin, onBrowse }: { source: SkillSourceDto; isAdmin: boolean; onBrowse: () => void }) {
  const t = useTranslate()
  const refresh = useRefreshSkillSource()
  const update = useUpdateSkillSource()
  const remove = useDeleteSkillSource()
  const [confirming, setConfirming] = useState(false)
  const fetched = source.lastCommit !== null

  return (
    <Card>
      <CardBody className="flex flex-col gap-2">
        <div className="flex flex-wrap items-start gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-accent-wash text-accent">
            <GitBranch size={15} />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{source.name}</span>
              {source.builtin ? <Badge>{t('skills.sources.builtin')}</Badge> : null}
              {!source.enabled ? <Badge>{t('skills.state.disabled')}</Badge> : null}
            </div>
            <p className="truncate font-mono text-xs text-ink-faint">
              {source.url}
              {source.ref ? ` @ ${source.ref}` : ''}
              {source.subpath ? ` · ${source.subpath}/` : ''}
            </p>
            <p className="text-xs text-ink-faint">
              {fetched && source.lastFetchedAt !== null
                ? t('skills.sources.fetched', {
                    count: source.skillCount ?? 0,
                    commit: shortCommit(source.lastCommit),
                    when: relativeDate(source.lastFetchedAt),
                  })
                : t('skills.sources.never')}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1">
            {fetched && source.enabled ? (
              <Button size="sm" variant="ghost" icon={<Library size={14} />} onClick={onBrowse}>
                {t('skills.sources.browse')}
              </Button>
            ) : null}
            {isAdmin ? (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<RefreshCw size={14} />}
                  busy={refresh.isPending} disabled={update.isPending}
                  onClick={() => refresh.mutate(source.id)}
                >
                  {refresh.isPending ? t('skills.sources.refreshing') : t('skills.sources.refresh')}
                </Button>
                <Menu trigger={<IconButton disabled={refresh.isPending || update.isPending} label={t('skills.sources.actions')} size="sm"><MoreHorizontal size={16} /></IconButton>}>
                  <MenuItem onSelect={() => update.mutate({ id: source.id, enabled: !source.enabled })}>
                    {t(source.enabled ? 'skills.action.disable' : 'skills.action.enable')}
                  </MenuItem>
                  <MenuSeparator />
                  <MenuItem icon={<Trash2 size={15} />} tone="critical" onSelect={() => setConfirming(true)}>
                    {t('skills.action.delete')}
                  </MenuItem>
                </Menu>
              </>
            ) : null}
          </div>
        </div>
        {refresh.isPending ? <SkillLoading label={t('skills.sources.refreshing')} detail={source.name} /> : null}
        {update.isPending ? <SkillLoading compact label={t('skills.editor.saving')} /> : null}
        {source.lastError && !refresh.isPending ? <Banner tone="caution">{source.lastError}</Banner> : null}
        {refusalOf(update.error) ? <Banner>{refusalOf(update.error)}</Banner> : null}
        {refusalOf(refresh.error) ? <Banner>{refusalOf(refresh.error)}</Banner> : null}
        <ConfirmDialog
          open={confirming}
          onOpenChange={setConfirming}
          title={t('skills.sources.delete.title', { name: source.name })}
          confirmLabel={t('skills.sources.delete.confirm')}
          tone="critical"
          busy={remove.isPending}
          onConfirm={() => remove.mutate(source.id)}
        >
          {t('skills.sources.delete.body')}
          {remove.error ? <Banner>{remove.error.message}</Banner> : null}
        </ConfirmDialog>
      </CardBody>
    </Card>
  )
}

/** Retain the created source on fetch failure so retry never attempts to register it again. */
function AddSourceDialog({ onClose, onAdded }: { onClose: () => void; onAdded: (id: string) => void }) {
  const t = useTranslate()
  const create = useCreateSkillSource()
  const refresh = useRefreshSkillSource()
  const [url, setUrl] = useState('')
  const [ref, setRef] = useState('')
  const [subpath, setSubpath] = useState('')
  const [created, setCreated] = useState<string | null>(null)
  const busy = create.isPending || refresh.isPending
  const phone = usePhoneLayout()
  const retrieve = (id: string) => refresh.mutate(id, { onSuccess: () => onAdded(id) })
  return <SkillDialog open onClose={onClose} title={t('skills.sources.add')}
    submitLabel={t(busy ? 'skills.sources.adding' : created ? 'skills.sources.retry' : 'skills.sources.add.submit')}
    busy={busy} canSubmit={!!created || url.trim().length > 0} missing={!created && !url.trim() && { text: t('skills.desk.needsRepository'), field: 'url' }}
    onSubmit={() => {
      if (created) return retrieve(created)
      create.mutate({ url: url.trim(), ref: ref.trim() || null, subpath: subpath.trim().replace(/^\/|\/$/g, '') || null }, {
        onSuccess: (source) => { setCreated(source.id); retrieve(source.id) },
      })
    }}>
    {phone ? <>
      <Field label={t('skills.sources.url')} kind="url" hint={t('skills.sources.url.hint')} value={url}
        onChange={(event) => setUrl(event.target.value)} disabled={busy || !!created} required />
      <Field label={t('skills.sources.ref')} kind="code" hint={t('skills.sources.ref.hint')} value={ref}
        onChange={(event) => setRef(event.target.value)} disabled={busy || !!created} />
      <Field label={t('skills.sources.subpath')} kind="code" hint={t('skills.sources.subpath.hint')} value={subpath}
        onChange={(event) => setSubpath(event.target.value)} disabled={busy || !!created} />
    </> : <>
      <div>
        <FieldLabel htmlFor="skill-source-url" hint={t('skills.sources.url.hint')}>{t('skills.sources.url')}</FieldLabel>
        <Input id="skill-source-url" name="url" kind="url" value={url} onChange={(event) => setUrl(event.target.value)} disabled={busy || !!created} />
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <FieldLabel htmlFor="skill-source-ref" hint={t('skills.sources.ref.hint')}>{t('skills.sources.ref')}</FieldLabel>
          <Input id="skill-source-ref" kind="code" className="font-mono pointer-fine:text-13!" value={ref} onChange={(event) => setRef(event.target.value)} disabled={busy || !!created} />
        </div>
        <div>
          <FieldLabel htmlFor="skill-source-folder" hint={t('skills.sources.subpath.hint')}>{t('skills.sources.subpath')}</FieldLabel>
          <Input id="skill-source-folder" kind="code" className="font-mono pointer-fine:text-13!" value={subpath} onChange={(event) => setSubpath(event.target.value)} disabled={busy || !!created} />
        </div>
      </div>
    </>}
    {busy ? <SkillLoading compact={!phone} label={t(refresh.isPending ? 'skills.sources.refreshing' : 'skills.sources.adding')} detail={phone ? url : undefined} /> : null}
    {create.error ? <PageNotice box tone="critical">{create.error.message}</PageNotice> : null}
    {refresh.error ? <PageNotice box tone="critical">{refresh.error.message}</PageNotice> : null}
  </SkillDialog>
}
