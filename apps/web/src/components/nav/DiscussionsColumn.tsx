import type { ConversationDto } from '@sillage/protocol'
import { Archive, Brain, ChevronRight, FolderOpen } from 'lucide-react'
import { NavLink } from 'react-router-dom'
import { useTranslate } from '../../lib/i18n'
import { useUnreadableNotice } from '../../lib/unreadable'
import { useViewMemory } from '../../lib/view-memory'
import { cx } from '../ui'
import { ColumnHead, ColumnHeading, NewConversationLink, useColumnLines, useColumnScroll } from './chrome'
import { SessionRow, type FavoriteMutation } from './SessionRow'

/** Discussions outside any project, laid out like a project: their views, then the list. */
export function DiscussionsColumn({ conversations, toggleFavorite }: { conversations: ConversationDto[]; toggleFavorite: FavoriteMutation }) {
  const t = useTranslate()
  const [{ archiveOpen }, setView] = useViewMemory('discussions', { archiveOpen: false as boolean })
  const list = useColumnScroll('discussions')
  const links = useColumnLines()
  const archives = useColumnLines()
  const unreadable = useUnreadableNotice('conversations')
  // Benchmark and personal automation runs live under their benchmark or task, as a project's runs do.
  const personal = conversations.filter((entry) => entry.projectId === null && !entry.benchmarkId && !entry.scheduleId)
  const active = personal.filter((entry) => entry.archivedAt === null)
  const archived = personal.filter((entry) => entry.archivedAt !== null)
  const link = ({ isActive }: { isActive: boolean }) => cx('sidebar-project-link', isActive && 'sidebar-current')
  const rows = (entries: ConversationDto[]) => entries.map((conversation) => (
    <SessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} draggable={false} />
  ))

  return (
    <>
      <ColumnHead title={t('discussions.title')} />
      <ul ref={links} className="sidebar-project-links">
        <li><NavLink to="/discussions/memory" className={link}><Brain size={14} /><span className="flex-1">{t('discussions.memory')}</span><span /></NavLink></li>
        <li><NavLink to="/discussions/files" className={link}><FolderOpen size={14} /><span className="flex-1">{t('discussions.files')}</span><span /></NavLink></li>
      </ul>
      <NewConversationLink projectId={null} />
      <ColumnHeading label={t('discussions.title')} count={active.length} />
      <div ref={list} className="nav-column-scroll sidebar-personal">
        <ul className="flex flex-col gap-px">
          {rows(active)}
          {!active.length && !unreadable ? <li className="px-3 py-3 text-xs text-ink-faint">{t('discussions.empty')}</li> : null}
        </ul>
      </div>
      {archived.length > 0 && <div ref={archives} className="sidebar-archives">
        <button type="button" onClick={() => setView({ archiveOpen: !archiveOpen })} aria-expanded={archiveOpen} aria-controls="sidebar-archives-discussions"><Archive size={14} /><span>{t('shell.conversations.archived', { count: String(archived.length) })}</span><ChevronRight size={12} className={cx('ml-auto', archiveOpen && 'rotate-90')} /></button>
        {archiveOpen && <ul id="sidebar-archives-discussions">{rows(archived)}</ul>}
      </div>}
    </>
  )
}
