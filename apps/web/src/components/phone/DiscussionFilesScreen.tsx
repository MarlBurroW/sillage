import { conversationPath, type PersonalWorkspaceDto } from '@sillage/protocol'
import { Copy, Folder, MessageSquare, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useCopy } from '../../lib/clipboard'
import { compactRelativeDate, relativeDate } from '../../lib/dates'
import { useDeletePersonalWorkspace, usePersonalWorkspaces } from '../../lib/discussions'
import { useTranslate } from '../../lib/i18n'
import { slideNext } from '../../lib/page-transition'
import { isBehind } from '../../lib/trail'
import { personalWorkspaceScope } from '../../lib/workspace-scope'
import { PageLoadError, PageLoading } from '../PageLoading'
import { Banner, ConfirmDialog, ContextMenu, ContextMenuItem, EmptyState } from '../ui'
import { Pressable } from '../ui/Pressable'
import { FilesPage } from './FilesPage'
import { PhoneScreen } from './PhoneScreen'
import { SwipeRow } from './SwipeRow'

const LIST = '/discussions/files'

/** The folders of the discussions on a phone: their list, then one of them, which has an address so that Back leaves it. */
export function DiscussionFilesScreen() {
  const t = useTranslate()
  const [params] = useSearchParams()
  const { data, isPending, refetch } = usePersonalWorkspaces()
  const remove = useDeletePersonalWorkspace()
  const [deleting, setDeleting] = useState<PersonalWorkspaceDto | null>(null)
  if (isPending) return <PageLoading />
  if (!data) return <PageLoadError retry={() => refetch()} />
  const open = data.find((entry) => entry.id === params.get('folder'))
  if (open) return <OpenFolder key={open.id} workspace={open} />
  return (
    <PhoneScreen title={t('discussions.files')} info={t('discussions.files.description')} memory="discussion-files" onRefresh={refetch}
      over={
        <ConfirmDialog open={deleting !== null} onOpenChange={(next) => { if (!next) setDeleting(null) }} title={t('discussions.files.delete')} confirmLabel={t('shell.delete')} tone="critical" busy={remove.isPending}
          onConfirm={() => { if (deleting) remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) }) }}>
          <p>{t('discussions.files.deleteConfirm')}</p>
          <p className="font-mono text-xs break-all">{deleting?.path}</p>
          {remove.error ? <Banner>{remove.error.message}</Banner> : null}
        </ConfirmDialog>
      }>
      {data.length === 0 ? <EmptyState alone icon={<Folder size={22} />} title={t('discussions.files.none')} description={t('discussions.files.empty')} /> : (
        <ul>{data.map((entry) => <Row key={entry.id} workspace={entry} onDelete={() => setDeleting(entry)} />)}</ul>
      )}
    </PhoneScreen>
  )
}

function Row({ workspace, onDelete }: { workspace: PersonalWorkspaceDto; onDelete: () => void }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { copy } = useCopy()
  // Only a folder no discussion uses any more can go.
  const free = workspace.conversations.length === 0
  const used = workspace.conversations.map((session) => session.title).join(', ')
  return (
    <ContextMenu title={workspace.name} trigger={
      <li>
        <SwipeRow actions={free ? [{ label: t('shell.delete'), icon: <Trash2 size={20} />, tone: 'critical', onSelect: onDelete }] : []}>
          <Pressable to={`${LIST}?folder=${workspace.id}`} className="list-line">
            <Folder aria-hidden size={24} strokeWidth={1.6} className="text-ink-faint" />
            <span className="list-line-text">
              <span className="list-line-title">{workspace.name}</span>
              <span className="list-line-detail"><span className="truncate">{free ? t('discussions.files.retained') : used}</span></span>
            </span>
            <span className="list-line-end"><time dateTime={new Date(workspace.createdAt).toISOString()} aria-label={relativeDate(workspace.createdAt)}>{compactRelativeDate(workspace.createdAt)}</time></span>
          </Pressable>
        </SwipeRow>
      </li>
    }>
      {workspace.conversations.map((session) => (
        <ContextMenuItem key={session.id} icon={<MessageSquare size={14} />} onSelect={() => navigate(conversationPath({ projectId: null, id: session.id }))}>{session.title}</ContextMenuItem>
      ))}
      <ContextMenuItem icon={<Copy size={14} />} onSelect={() => copy(workspace.path)}>{t('filetree.entry.copyPath')}</ContextMenuItem>
      {free ? <ContextMenuItem icon={<Trash2 size={14} />} tone="critical" onSelect={onDelete}>{t('discussions.files.delete')}</ContextMenuItem> : null}
    </ContextMenu>
  )
}

function OpenFolder({ workspace }: { workspace: PersonalWorkspaceDto }) {
  const t = useTranslate()
  const navigate = useNavigate()
  // The list has the same address but for the folder, which the rule of the other pages does not tell apart.
  const back = {
    label: t('discussions.files.back'),
    go: () => {
      slideNext()
      if (isBehind(LIST)) void navigate(-1)
      else void navigate(LIST, { replace: true })
    },
  }
  return <FilesPage scope={personalWorkspaceScope(workspace.id)} title={workspace.name} back={back} />
}
