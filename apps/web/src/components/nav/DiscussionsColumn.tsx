import type { ConversationDto } from '@sillage/protocol'
import { Brain, FolderOpen } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { RemoteDiscussions } from '../machines/MachineProjects'
import { useTranslate } from '../../lib/i18n'
import { useRovingFocus } from '../../lib/roving-focus'
import { useUnreadableNotice } from '../../lib/unreadable'
import { useViewMemory } from '../../lib/view-memory'
import { Count, SideList } from '../ui'
import { ArchivesFoot, ColumnHead, NewConversationLink, useColumnScroll } from './chrome'
import { SessionRow, type FavoriteMutation } from './SessionRow'

/** Discussions outside any project, laid out like a project: their views, two of them and in words, then the list. */
export function DiscussionsColumn({ conversations, toggleFavorite }: { conversations: ConversationDto[]; toggleFavorite: FavoriteMutation }) {
  const t = useTranslate()
  const [{ archiveOpen }, setView] = useViewMemory('discussions', { archiveOpen: false as boolean })
  const list = useColumnScroll('discussions')
  const views = useRovingFocus<HTMLUListElement>({ axis: 'x' })
  const unreadable = useUnreadableNotice('conversations')
  // Benchmark and personal automation runs live under their benchmark or task, as a project's runs do.
  const personal = conversations.filter((entry) => entry.projectId === null && !entry.benchmarkId && !entry.scheduleId)
  const active = personal.filter((entry) => entry.archivedAt === null)
  const archived = personal.filter((entry) => entry.archivedAt !== null)
  const rows = (entries: ConversationDto[]) => entries.map((conversation) => (
    <SessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} draggable={false} />
  ))

  return (
    <>
      <ColumnHead title={<span className="flex min-w-0 items-center gap-2"><span className="truncate">{t('discussions.title')}</span>{active.length > 0 ? <Count>{active.length}</Count> : null}</span>} />
      <ul ref={views} className="nav-view-bar desk-word-views">
        <li><NavLink to="/discussions/memory" className="nav-view-cell"><Brain size={16} /><span className="truncate">{t('project.section.memory')}</span></NavLink></li>
        <li><NavLink to="/discussions/files" className="nav-view-cell"><FolderOpen size={16} /><span className="truncate">{t('discussions.files.short')}</span></NavLink></li>
      </ul>
      <NewConversationLink projectId={null} />
      <div ref={list} className="nav-column-scroll sidebar-personal">
        <RemoteDiscussions />
        <SideList>{rows(active)}</SideList>
        {!active.length && !unreadable ? <p className="nav-column-none">{t('discussions.empty')}</p> : null}
      </div>
      {archived.length > 0 ? <ArchivesFoot space="discussions" count={archived.length} open={archiveOpen} onOpenChange={(open) => setView({ archiveOpen: open })}>{rows(archived)}</ArchivesFoot> : null}
    </>
  )
}
