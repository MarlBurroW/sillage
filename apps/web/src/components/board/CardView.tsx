import '../../styles/board.css'
import { ArrowRightLeft, Ellipsis, Folder, Link, Pencil, Play, Plus, SquareKanban, Trash2, Unlink } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { conversationPath, type BoardLinkDto, type CardDto } from '@sillage/protocol'
import { useCardFiles } from '../../lib/card-files'
import { CardRefContext, cardHref } from '../../lib/card-refs'
import { useTranslate } from '../../lib/i18n'
import { modPressed } from '../../lib/keys'
import { useTopics } from '../../lib/topics'
import { Markdown } from '../chat/Markdown'
import { PanelBar } from '../panel/PanelBar'
import { TopicMark } from '../TopicMark'
import { Button, IconButton, Menu, MenuItem, MenuSeparator, PageNotice, PageStrip, SaveSay, StripButton, StripSpace } from '../ui'
import { tabId } from '../ui/TabStrip'
import { CardEditor } from './CardEditor'
import { CardFacts } from './CardFacts'
import { CardColumnItems, CardGitHubItems, CardTopicItems, ColumnDot, PublishCardDialog } from './CardMenus'
import { CardActivity } from './CardNotes'
import { CardLaunchWindow } from './CardLaunchWindow'
import { CardSessions } from './CardSessions'
import { columnLabel } from './columns'
import { GitHubMark } from './GitHubMark'
import { copyCardLink, useCardDetails } from './use-card-details'

export type CardTab = 'details' | 'activity' | 'sessions'

/**
 * A card in the Card tool of the panel, beside its board as beside the session that works on it. Its
 * text first, then what it carries, one line each; starting work is in its foot, which holds
 * « Save » in its place while the text is being written.
 */
export function CardView({ card, projectId, link, tab, onTab, conversationId, onSelectCard, onRemoved, onChange, onDetach, detaching = false }: {
  card: CardDto
  projectId: string
  /** GitHub-linked board or null, determining available publication actions. */
  link: BoardLinkDto | null
  /** Held by the tool: going from card to card stays on the same part. */
  tab: CardTab
  onTab: (tab: CardTab) => void
  /** The session it is shown beside: no use offering to go there. */
  conversationId?: string
  onSelectCard: (number: number) => void
  onRemoved?: () => void
  /** Owner actions on the session's link; absent for readers, who cannot change it. */
  onChange?: () => void
  onDetach?: () => void
  detaching?: boolean
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const { data: topics = [] } = useTopics(projectId)
  const topic = topics.find((entry) => entry.id === card.topicId)
  const {
    updateCard, deleteCard, publish, detach, saving, issue, detached, latestSession,
    title, description, draft, setDraft, dirty, editing, setEditing, save, cancel, remove,
  } = useCardDetails(card, projectId, onRemoved)
  const files = useCardFiles(card.id, projectId)
  const [publishing, setPublishing] = useState(false)
  const [launching, setLaunching] = useState(false)
  const [over, setOver] = useState(false)
  const pencil = useRef<HTMLButtonElement>(null)
  const write = draft !== null || editing
  const resumed = latestSession && latestSession.id !== conversationId ? latestSession : null
  const panel = `card-${card.id}`
  const failure: ReactNode = publish.error?.message ?? detach.error?.message ?? (deleteCard.isError ? t('board.files.error') : null)

  const edit = () => { onTab('details'); setEditing(true) }
  const leave = () => {
    cancel()
    // Cancel leaves with the fields: back to what opened them.
    requestAnimationFrame(() => pencil.current?.focus({ preventScroll: true }))
  }
  return (
    <CardRefContext.Provider value={projectId}>
      <PanelBar title={t('board.card.panelLabel', { number: card.number })} tabs={[
        { value: 'details', label: t('board.card.details') },
        { value: 'activity', label: t('board.card.activity'), count: card.noteCount || undefined },
        { value: 'sessions', label: t('board.card.sessions.title'), count: card.conversations.length || undefined },
      ]} tab={tab} onTab={onTab} tabsPanel={panel} />
      <PageStrip label={t('board.card.where')}>
        <Menu align="start" trigger={
          <StripButton icon={<ColumnDot column={card.column} silent className="size-2!" />} label={t('board.card.column')} value={columnLabel(card.column)} on={false} opens />
        }>
          <CardColumnItems card={card} updateCard={updateCard} />
        </Menu>
        {/* Beside the column: both say where the card lives, and its sessions start under this topic. */}
        {topics.length > 0 || topic ? (
          <Menu align="start" scrollable trigger={
            <StripButton icon={topic ? <TopicMark topic={topic} /> : <Folder size={14} />} label={t('board.card.topic')} value={topic?.name ?? t('shell.topics.none')} on={false} opens />
          }>
            <CardTopicItems card={card} topics={topics} updateCard={updateCard} />
          </Menu>
        ) : null}
        <StripSpace />
        {link || card.external ? (
          <Menu align="end" trigger={<StripButton icon={<GitHubMark size={14} />} label={t('board.github.menu')} value={issue ? `#${issue.number}` : null} on={false} opens />}>
            <CardGitHubItems card={card} link={link} publish={publish} detach={detach} issue={issue} detached={detached} onPublish={() => setPublishing(true)} />
          </Menu>
        ) : null}
        <IconButton ref={pencil} size="sm" label={t('board.card.edit')} aria-pressed={write} onClick={() => (write && !dirty ? leave() : edit())}><Pencil size={16} /></IconButton>
        <Menu align="end" trigger={<IconButton size="sm" label={t('board.card.menu')}><Ellipsis size={16} /></IconButton>}>
          {onChange ? <MenuItem icon={<ArrowRightLeft size={14} />} onSelect={onChange}>{t('board.card.rebind')}</MenuItem> : null}
          {onDetach ? <MenuItem icon={<Unlink size={14} />} disabled={detaching} onSelect={onDetach}>{t('conversation.card.detach')}</MenuItem> : null}
          {onChange || onDetach ? <MenuSeparator /> : null}
          {conversationId ? <MenuItem icon={<SquareKanban size={14} />} onSelect={() => navigate(cardHref(projectId, card.number))}>{t('board.card.onBoard')}</MenuItem> : null}
          <MenuItem icon={<Link size={14} />} onSelect={() => copyCardLink(projectId, card.number)}>{t('board.card.copyLink')}</MenuItem>
          <MenuSeparator />
          <MenuItem icon={<Trash2 size={14} />} tone="critical" disabled={deleteCard.isPending} onSelect={() => void remove()}>{t('board.card.remove')}</MenuItem>
        </Menu>
      </PageStrip>
      {failure ? <PageNotice tone="critical">{failure}</PageNotice> : null}

      <div id={panel} role="tabpanel" aria-labelledby={tabId(panel, tab)} data-card-view={card.number} data-over={over ? '' : undefined} className="board-body"
        onKeyDown={(event) => {
          if (!write || event.defaultPrevented) return
          // Nothing written, Escape leaves the fields; something, and it stays there: only « Annuler » gives it up.
          if (event.key === 'Escape' && !dirty) {
            event.preventDefault()
            event.stopPropagation()
            leave()
          }
          if (event.key !== 'Enter' || !modPressed(event.nativeEvent)) return
          event.preventDefault()
          save()
        }}
        // A file goes to the card wherever it falls on it.
        onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true) } }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
        onDrop={(event) => { setOver(false); if (event.dataTransfer.files.length === 0) return; event.preventDefault(); files.add(Array.from(event.dataTransfer.files)) }}
        onPaste={(event) => { if (event.clipboardData.files.length === 0) return; event.preventDefault(); files.add(Array.from(event.clipboardData.files)) }}>
        {tab === 'details' ? write ? (
          <div className="board-text">
            <CardEditor title={title} description={description} onChange={setDraft} />
            {updateCard.isError ? <div className="mt-4"><PageNotice box tone="critical">{t('board.card.saveError')}</PageNotice></div> : null}
          </div>
        ) : (
          <>
            <div className="board-text">
              <h3 data-selectable>{card.title}</h3>
              {card.description ? <div data-selectable className="board-prose"><Markdown text={card.description} /></div>
                : <button type="button" className="board-prompt" onClick={edit}>{t('board.editor.addDescription')}</button>}
            </div>
            <CardFacts card={card} projectId={projectId} files={files} onSelectCard={onSelectCard} />
          </>
        ) : tab === 'activity' ? <CardActivity card={card} issue={issue} /> : <CardSessions card={card} conversationId={conversationId} />}
      </div>

      <div className="board-foot">
        {write ? (
          <>
            <SaveSay state={saving ? 'saving' : dirty ? 'modified' : null} />
            {dirty && issue ? <span className="min-w-0 truncate text-xs text-ink-faint">{t('board.card.goesToIssue', { number: issue.number })}</span> : null}
            <span className="flex-1" />
            <Button size="sm" variant="ghost" disabled={saving} onClick={leave}>{t('common.cancel')}</Button>
            <Button size="sm" busy={saving} disabled={!dirty || !title.trim()} onClick={save}>{t('common.save')}</Button>
          </>
        ) : (
          <>
            <span className="flex-1" />
            {resumed ? <Button size="sm" variant="ghost" icon={<Play size={16} />} onClick={() => navigate(conversationPath({ projectId, id: resumed.id }))}>{t('board.card.resume')}</Button> : null}
            <Button size="sm" icon={latestSession ? <Plus size={16} /> : <Play size={16} />} onClick={() => setLaunching(true)}>{t(latestSession ? 'board.card.newSession' : 'board.card.launch')}</Button>
          </>
        )}
      </div>

      <PublishCardDialog card={card} link={link} publish={publish} open={publishing} onOpenChange={setPublishing} />
      <CardLaunchWindow projectId={projectId} cards={[card]} open={launching} onClose={() => setLaunching(false)} />
    </CardRefContext.Provider>
  )
}
