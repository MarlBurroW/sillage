import { conversationPath } from '@sillage/protocol'
import { Check, Copy, FolderOpen, FolderTree, MessageSquare } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { useCopy } from '../../lib/clipboard'
import { folderName, usePersonalWorkspaces } from '../../lib/discussions'
import { useTranslate } from '../../lib/i18n'
import { setPanelTree, usePanelTree } from '../../lib/panel'
import { personalWorkspaceScope } from '../../lib/workspace-scope'
import { FilesPane } from '../panel/FilesPane'
import { BarBones, BarPiece, MenuItem, Page, PageBar, PageBody, PageState, StateTile, buttonClass } from '../ui'

const LIST = '/discussions/files'

/** The folder of a discussion on a page of its own: the Files tool of the panel, with all the room there is. */
export function DiscussionFolder({ id }: { id: string }) {
  const t = useTranslate()
  const navigate = useNavigate()
  const folders = usePersonalWorkspaces()
  const treeOpen = usePanelTree()
  const { state, copy } = useCopy()
  const folder = folders.data?.find((entry) => entry.id === id)
  const back = <BarPiece to={LIST}>{t('discussions.files')}</BarPiece>
  if (!folder) return (
    <Page>
      {folders.isPending ? <BarBones /> : <PageBar mark={<FolderOpen size={20} />} context={back} belongs={t('discussions.files')} title={t('discussions.folder')} />}
      <PageBody>
        <PageState query={folders} failed={t('discussions.files.failed')} icon={<FolderOpen />} rows={6}>
          <StateTile icon={<FolderOpen />} title={t('discussions.files.gone')} action={<Link to={LIST} className={buttonClass({ size: 'sm', variant: 'secondary' })}>{t('discussions.files.back')}</Link>} />
        </PageState>
      </PageBody>
    </Page>
  )
  const { conversations } = folder
  const open = (one: string) => conversationPath({ projectId: null, id: one })
  const [only] = conversations
  return (
    <Page>
      <PageBar
        mark={<FolderOpen size={20} />} context={back} belongs={t('discussions.files')} title={folderName(folder)}
        keys={[
          { id: 'path', icon: state === 'copied' ? <Check size={18} className="text-positive" /> : <Copy size={18} />, label: t(state === 'copied' ? 'common.copied' : 'filetree.entry.copyPath'), onSelect: () => copy(folder.path) },
          { id: 'tree', icon: <FolderTree size={18} />, label: t(treeOpen ? 'panel.tree.hide' : 'panel.tree.show'), pressed: treeOpen, onSelect: () => setPanelTree(!treeOpen) },
        ]}
        primary={!only ? null : {
          icon: <MessageSquare size={16} />, variant: 'secondary',
          ...(conversations.length === 1 ? { label: t('discussions.open'), to: open(only.id) } : {
            label: t('discussions.files.uses', { count: conversations.length }),
            menu: conversations.map(({ id: one, title }) => <MenuItem key={one} icon={<MessageSquare size={16} />} onSelect={() => navigate(open(one))}>{title}</MenuItem>),
          }),
        }}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col"><FilesPane key={folder.id} scope={personalWorkspaceScope(folder.id)} title={folderName(folder)} /></div>
    </Page>
  )
}
