import { conversationPath, type PersonalWorkspaceDto } from '@sillage/protocol'
import { ChevronDown, Copy, Folder, FolderOpen, MessageSquare, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { copyText } from '../../lib/clipboard'
import { formatDayName } from '../../lib/dates'
import { discussionFolderPath, folderName, useDeletePersonalWorkspace, usePersonalWorkspaces } from '../../lib/discussions'
import { useTranslate } from '../../lib/i18n'
import { holdsWords } from '../../lib/search'
import {
  Button, ConfirmDialog, ContextMenuItem, IconButton, ListCard, ListRow, Menu, MenuItem, NoMatch, Page, PageBar, PageBody, PageState, PageStrip, RowLink, StripSearch, Tooltip, buttonClass,
} from '../ui'

/**
 * The folders of the discussions beside the navigation, each named after its discussion. One that no
 * discussion uses any more stays until somebody deletes it: its files may still be wanted.
 */
export function DiscussionFolders() {
  const t = useTranslate()
  const folders = usePersonalWorkspaces()
  const remove = useDeletePersonalWorkspace()
  const [query, setQuery] = useState('')
  const [deleting, setDeleting] = useState<PersonalWorkspaceDto | null>(null)
  const count = folders.data?.length
  return (
    <Page>
      <PageBar mark={<FolderOpen size={20} />} context={t('discussions.title')} title={t('discussions.files')} count={count || undefined} hint={t('discussions.files.description')} />
      <PageStrip label={t('discussions.files.search')}><StripSearch label={t('discussions.files.search')} value={query} onChange={setQuery} disabled={count === 0} /></PageStrip>
      <PageBody memory="discussion-files" onRefresh={() => folders.refetch()}>
        <PageState query={folders} rows={5} tall failed={t('discussions.files.failed')} icon={<FolderOpen />} empty={count === 0 && { title: t('discussions.files.none'), text: t('discussions.files.empty') }}>
          {(all) => {
            const found = all.filter((folder) => holdsWords(query, [folder.name, ...folder.conversations.map(({ title }) => title)]))
            return found.length === 0 ? <NoMatch text={query} onClear={() => setQuery('')} /> : (
              <ListCard oneStop>{found.map((folder) => <FolderRow key={folder.id} folder={folder} onDelete={() => setDeleting(folder)} />)}</ListCard>
            )
          }}
        </PageState>
      </PageBody>
      <ConfirmDialog open={deleting !== null} onOpenChange={(open) => { if (!open) { setDeleting(null); remove.reset() } }} title={t('discussions.files.deleteTitle')} confirmLabel={t('shell.delete')} tone="critical" busy={remove.isPending}
        onConfirm={() => { if (deleting) remove.mutate(deleting.id, { onSuccess: () => setDeleting(null) }) }}>
        <p>{t('discussions.files.deleteAll')}</p>
        <p className="font-mono text-xs break-all">{deleting?.path}</p>
        {remove.error ? <p role="alert" className="text-critical">{remove.error.message}</p> : null}
      </ConfirmDialog>
    </Page>
  )
}

function FolderRow({ folder, onDelete }: { folder: PersonalWorkspaceDto; onDelete: () => void }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const name = folderName(folder)
  const day = formatDayName(folder.createdAt)
  const made = t(day.near ? 'discussions.files.madeDay' : 'discussions.files.madeOn', { day: day.text, date: day.text })
  const { conversations } = folder
  const open = (id: string) => navigate(conversationPath({ projectId: null, id }))
  const [only] = conversations
  return (
    <ListRow
      data-discussion-folder={folder.id} data-opens="" icon={<Folder size={16} />} detail={<><span className="desk-folder-made">{made}</span>{only ? null : <span className="desk-folder-kept">{t('discussions.files.orphan')}</span>}</>}
      // The path ends on an identifier nobody reads: it is there for who asks.
      title={<Tooltip side="bottom" label={<><span className="font-medium">{name}</span><span className="block font-mono text-ink-faint">{folder.path}</span></>}><RowLink to={discussionFolderPath(folder.id)}>{name}</RowLink></Tooltip>}
      trailing={!only ? <>
        <span className="desk-row-status desk-folder-status">{t('discussions.files.orphan')}</span>
        <IconButton size="sm" label={t('discussions.files.delete')} onClick={onDelete}><Trash2 size={16} /></IconButton>
      </> : conversations.length === 1 ? (
        <Link to={conversationPath({ projectId: null, id: only.id })} className={buttonClass({ size: 'low', variant: 'ghost' })} data-ghost="low"><MessageSquare size={14} />{t('discussions.open')}</Link>
      ) : (
        <Menu trigger={<Button size="low" variant="ghost" icon={<MessageSquare size={14} />}>{t('discussions.files.uses', { count: conversations.length })}<ChevronDown size={12} /></Button>}>
          {conversations.map(({ id, title }) => <MenuItem key={id} icon={<MessageSquare size={16} />} onSelect={() => open(id)}>{title}</MenuItem>)}
        </Menu>
      )}
      menu={<>
        {conversations.map(({ id, title }) => <ContextMenuItem key={id} icon={<MessageSquare size={16} />} onSelect={() => open(id)}>{conversations.length === 1 ? t('discussions.open') : title}</ContextMenuItem>)}
        <ContextMenuItem icon={<Copy size={16} />} onSelect={() => void copyText(folder.path)}>{t('filetree.entry.copyPath')}</ContextMenuItem>
        {only ? null : <ContextMenuItem icon={<Trash2 size={16} />} tone="critical" onSelect={onDelete}>{t('discussions.files.delete')}</ContextMenuItem>}
      </>}
    />
  )
}
