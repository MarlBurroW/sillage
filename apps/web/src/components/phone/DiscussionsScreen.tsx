import { newConversationPath, type ConversationDto } from '@sillage/protocol'
import { Archive, Brain, Files, MessagesSquare } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { useToggleFavorite } from '../../lib/conversations'
import { useRefreshLists } from '../../lib/conversation-status'
import { RemoteDiscussions } from '../machines/MachineProjects'
import { useTranslate } from '../../lib/i18n'
import { useUnreadableNotice } from '../../lib/unreadable'
import { useViewMemory } from '../../lib/view-memory'
import { useNavModel } from '../nav/nav-model'
import { LinesLoading } from '../PageLoading'
import { tourAnchor } from '../tour/anchors'
import { Button, EmptyState } from '../ui'
import { ListNote } from './ListNote'
import { PhoneScreen } from './PhoneScreen'
import { PhoneSessionRow } from './PhoneSessionRow'
import { Archives } from './SessionGroups'

/** Conversations outside any project, with the memory and the files they share. */
export function DiscussionsScreen() {
  const t = useTranslate()
  const navigate = useNavigate()
  const { conversations } = useNavModel()
  const { refreshing, refresh } = useRefreshLists()
  const toggleFavorite = useToggleFavorite()
  const unreadable = useUnreadableNotice('conversations')
  const [{ archiveOpen }, setView] = useViewMemory('discussions', { archiveOpen: false as boolean })
  // Benchmark and personal automation runs live under their benchmark or task.
  const personal = (conversations ?? []).filter((entry) => entry.projectId === null && !entry.benchmarkId && !entry.scheduleId)
  const active = personal.filter((entry) => entry.archivedAt === null)
  const archived = personal.filter((entry) => entry.archivedAt !== null)
  const row = (conversation: ConversationDto) => <PhoneSessionRow key={conversation.id} conversation={conversation} toggleFavorite={toggleFavorite} />

  return (
    <PhoneScreen title={t('discussions.title')} memory="sessions:discussions" restore="always" onRefresh={refresh} refreshing={refreshing}>
      <nav className="phone-views" aria-label={t('shell.project.views')}>
        <Link to="/discussions/memory" className="phone-view"><Brain aria-hidden />{t('project.section.memory')}</Link>
        <Link to="/discussions/files" className="phone-view"><Files aria-hidden />{t('phoneNav.files')}</Link>
      </nav>
      <RemoteDiscussions phone />
      <section aria-label={t('discussions.title')} className="pt-1" {...tourAnchor('column')}>
        {!conversations ? <LinesLoading label={t('sessionRef.loading')} /> : active.length > 0 ? <ul>{active.map(row)}</ul> : (
          <EmptyState alone={archived.length === 0} icon={<MessagesSquare size={22} />} title={unreadable ?? t('discussions.empty')}
            action={<Button onClick={() => { void navigate(newConversationPath(null)) }}>{t('discussions.new')}</Button>} />
        )}
        <Archives icon={<Archive size={16} aria-hidden />} conversations={archived} open={archiveOpen}
          onOpenChange={(open) => setView({ archiveOpen: open })} toggleFavorite={toggleFavorite} />
        {unreadable && active.length > 0 ? <ListNote>{unreadable}</ListNote> : null}
      </section>
    </PhoneScreen>
  )
}
