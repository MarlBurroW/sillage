import { Check, ChevronDown, ExternalLink, FolderPlus, GitBranch, Link2, Minus, MoreHorizontal, Pencil, Play, Plus, Trash2, Unlink, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CARD_COLUMNS, conversationPath, type BoardLinkDto, type CardColumn, type CardDto } from '@sillage/protocol'
import { useDetachCard, usePublishCard } from '../../lib/board-link'
import { restoreCardPanelWidth, setCardPanelWidth } from '../../lib/board-panel'
import { useCardSaving, useDeleteCard, useUpdateCard } from '../../lib/cards'
import { useCardDraft } from '../../lib/card-drafts'
import { useCurrentUser } from '../../lib/session'
import { translate, useTranslate } from '../../lib/i18n'
import { resizeHandle } from '../../lib/resize-handle'
import { useMediaQuery } from '../../lib/viewport'
import { conversationWorktree, useWorktreeStatuses } from '../../lib/worktrees'
import { useTopics } from '../../lib/topics'
import { TopicLabel, TopicMark } from '../TopicMark'
import { PanelFocus } from '../PanelFocus'
import { Markdown } from '../chat/Markdown'
import { AgentIcon } from '../AgentIcon'
import { WorktreeStateLine } from '../WorktreeTag'
import { Badge, Banner, Button, ConfirmDialog, IconButton, Menu, MenuItem, MenuSeparator, cx } from '../ui'
import { CardAttachments } from './CardAttachments'
import { CardEditor } from './CardEditor'
import { CardLaunch } from './CardLaunch'
import { CardNotes } from './CardNotes'
import { CardPulls } from './CardPulls'
import { CardRelations } from './CardRelations'
import { CardTagsField } from './CardTags'
import { COLUMN_TONES, columnLabel } from './columns'
import { GitHubMark } from './GitHubMark'

interface CardPanelProps {
  card: CardDto
  projectId: string
  /** GitHub-linked board or null, determining available publication actions. */
  link: BoardLinkDto | null
  /** Target state separate from presence: stay mounted during exit. */
  open: boolean
  onClose: () => void
  onSelectCard: (number: number) => void
}

/**
 * Card details beside rather than replacing the board. Overlay columns and slide from the right
 * like conversation tools: matching gestures on the same edge should share animation.
 */
export function CardPanel({ card, projectId, link, open, onClose, onSelectCard }: CardPanelProps) {
  const t = useTranslate()
  /**
   * Start the first render offscreen and enter on the next: elements born in position have no
   * transition to play.
   */
  const [entered, setEntered] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  const aside = useRef<HTMLElement>(null)
  useEffect(restoreCardPanelWidth, [])

  /** Drawer hugs the right window edge, so width is pointer distance from it without a gesture-start offset. */
  const handle = resizeHandle({
    widthAt: (clientX) => window.innerWidth - clientX,
    current: () => aside.current?.getBoundingClientRect().width ?? null,
    apply: setCardPanelWidth,
  })

  const modal = !useMediaQuery('(min-width: 48rem)')

  return (
    <PanelFocus open={open} modal={modal} onClose={onClose} fallbackFocus={`[data-card-open="${card.id}"], [data-navigation-trigger]`}>
    <aside
      ref={aside}
      inert={!open}
      aria-hidden={!open}
      role={modal ? 'dialog' : 'complementary'}
      aria-modal={modal && open ? true : undefined}
      aria-label={t('board.card.panelLabel', { number: card.number })}
      className={cx(
        // No overflow here or it would clip the protruding left handle; inner scrolling bounds content.
        'surface z-20 flex flex-col border-l border-line shadow-pop',
        // Absolute rather than fixed references the shell layer and follows visual viewport on
        // keyboard opening. Clamp in CSS too so shrinking windows cannot leave an oversized drawer.
        'absolute inset-0 md:left-auto md:w-[min(var(--card-panel-width,40rem),calc(100vw-10rem))]',
        // Transition translate rather than transform: Tailwind v4 uses the distinct translate property.
        'transition-[translate] duration-200 ease-out',
        entered && open ? 'translate-x-0' : 'translate-x-full',
      )}
    >
      <CardDetails card={card} projectId={projectId} link={link} onClose={onClose} onSelectCard={onSelectCard} />

      {/* Left-edge resize handle only on desktop; fullscreen touch drawers have nothing to adjust. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('board.panel.resize')}
        tabIndex={0}
        onPointerDown={handle.onPointerDown}
        onKeyDown={handle.onKeyDown}
        className={cx(
          'absolute inset-y-0 -left-1 hidden w-2 cursor-col-resize md:block',
          'after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:-translate-x-1/2',
          'after:transition-colors hover:after:bg-accent focus-visible:after:bg-accent',
          'outline-none',
        )}
      />
    </aside>
    </PanelFocus>
  )
}

/**
 * A card's full detail: column, title, tags, description, notes and sessions. Shared by the
 * board drawer and the conversation side panel, which supply their own frame; without `onClose`
 * the frame owns closing.
 */
export function CardDetails({ card, projectId, link, onClose, onSelectCard }: {
  card: CardDto
  projectId: string
  link: BoardLinkDto | null
  onClose?: () => void
  onSelectCard: (number: number) => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const updateCard = useUpdateCard(projectId)
  const { data: trees } = useWorktreeStatuses(projectId)
  const { data: topics = [] } = useTopics(projectId)
  const topic = topics.find((entry) => entry.id === card.topicId)
  const deleteCard = useDeleteCard(projectId)
  const publish = usePublishCard(projectId)
  const detach = useDetachCard(projectId)
  const [publishing, setPublishing] = useState(false)
  const saving = useCardSaving(card.id)
  /** Tracked issue; detached cards retain its reference but become local again. */
  const issue = card.external && !card.external.detached ? card.external : null
  const detached = card.external?.detached ? card.external : null
  const latestSession = card.conversations.filter((session) => !session.archivedAt)
    .sort((a, b) => b.createdAt - a.createdAt)[0]

  const { data: user } = useCurrentUser()
  const { draft, setDraft, acknowledge } = useCardDraft(user?.id ?? '', card.id)
  const title = draft?.title ?? card.title
  const description = draft?.description ?? card.description
  const [editing, setEditing] = useState(false)
  const [tab, setTab] = useState<'details' | 'activity' | 'sessions'>('details')
  const editVisible = editing || draft !== null

  const dirty = title !== card.title || description !== card.description
  // After reload during a request the server may already have received text. Do not let this draft
  // mask future server updates.
  useEffect(() => {
    if (draft && !dirty) acknowledge(draft)
  }, [draft, dirty, acknowledge])

  const save = () => {
    if (!title.trim() || !dirty || saving) return
    if (!draft) return
    // The promise continues even if the panel closes during saving.
    void updateCard.mutateAsync({ id: card.id, title: title.trim(), description })
      .then(() => { acknowledge(draft); setEditing(false) })
      .catch(() => { /* Display errors and preserve drafts unchanged. */ })
  }

  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 flex-col"
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && editVisible) {
          event.preventDefault()
          save()
        }
      }}
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-5 py-3">
        <span className="text-xs font-medium text-ink-faint">#{card.number}</span>
        <Menu align="start" trigger={
          <button type="button" disabled={saving} aria-label={t('board.card.changeColumn', { column: columnLabel(card.column) })}
            className="flex min-h-11 items-center gap-1 rounded-md px-1 text-ink-faint hover:bg-surface-high md:min-h-9 pointer-coarse:min-h-11">
            <Badge tone={COLUMN_TONES[card.column]}>{columnLabel(card.column)}</Badge>
            <ChevronDown size={13} />
          </button>
        }>
          {CARD_COLUMNS.map((column) => (
            <MenuItem key={column} icon={<span aria-hidden><ColumnDot column={column} /></span>} disabled={column === card.column}
              onSelect={() => updateCard.mutate({ id: card.id, column })}>
              {columnLabel(column)}
            </MenuItem>
          ))}
        </Menu>
        {/* Beside the column: both say where the card lives, and its sessions start under this topic. */}
        {topics.length > 0 || topic ? (
          <Menu align="start" scrollable trigger={
            <button type="button" disabled={saving} aria-label={topic ? t('board.card.topicChange', { name: topic.name }) : t('board.card.topicAdd')}
              className={cx('flex min-h-11 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-xs hover:bg-surface-high md:min-h-9 pointer-coarse:min-h-11',
                topic ? 'font-medium text-ink-soft' : 'text-ink-faint')}>
              {topic ? <TopicMark topic={topic} /> : <FolderPlus size={13} />}
              <span className="max-w-40 truncate">{topic?.name ?? t('board.card.topic')}</span>
              <ChevronDown size={13} className="shrink-0 text-ink-faint" />
            </button>
          }>
            {topics.map((entry) => (
              <MenuItem key={entry.id} icon={<span className="grid size-[14px] place-items-center"><TopicMark topic={entry} /></span>}
                onSelect={() => { if (entry.id !== card.topicId) updateCard.mutate({ id: card.id, topicId: entry.id }) }}>
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                {entry.id === card.topicId ? <Check size={13} className="shrink-0 text-accent" /> : null}
              </MenuItem>
            ))}
            {topics.length > 0 ? <MenuSeparator /> : null}
            <MenuItem icon={<Minus size={14} />} onSelect={() => { if (card.topicId) updateCard.mutate({ id: card.id, topicId: null }) }}>
              <span className="min-w-0 flex-1 truncate">{t('shell.topics.none')}</span>
              {card.topicId === null ? <Check size={13} className="shrink-0 text-accent" /> : null}
            </MenuItem>
          </Menu>
        ) : null}
        {issue ? (
          <a href={issue.url} target="_blank" rel="noreferrer" title={t('board.github.openIssue', { number: issue.number })}
            className="inline-flex min-h-9 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-ink-faint hover:bg-surface-high hover:text-ink pointer-coarse:min-h-11">
            <GitHubMark size={13} />
            {issue.number}
            <ExternalLink size={11} />
          </a>
        ) : null}
        <div className="flex-1" />
        {link || card.external ? (
          <Menu align="end" trigger={<IconButton label={t('board.github.menu')} size="sm"><MoreHorizontal size={15} /></IconButton>}>
            {issue ? (
              <MenuItem icon={<Unlink size={14} />} disabled={detach.isPending} onSelect={() => detach.mutate(card.id)}>
                {t('board.github.detach')}
              </MenuItem>
            ) : null}
            {link && !card.external ? (
              <MenuItem icon={<GitHubMark size={14} />} onSelect={() => setPublishing(true)}>{t('board.github.publish')}</MenuItem>
            ) : null}
            {link && detached ? (
              <MenuItem icon={<Link2 size={14} />} disabled={publish.isPending} onSelect={() => publish.mutate(card.id)}>
                {t('board.github.reattach', { number: detached.number })}
              </MenuItem>
            ) : null}
            {card.external ? (
              <MenuItem icon={<ExternalLink size={14} />} onSelect={() => window.open(card.external!.url, '_blank', 'noreferrer')}>
                {t('board.github.openIssue', { number: card.external.number })}
              </MenuItem>
            ) : null}
          </Menu>
        ) : null}
        {onClose ? (
          <IconButton data-panel-initial-focus label={t('board.panel.close')} size="sm" onClick={onClose}>
            <X size={15} />
          </IconButton>
        ) : null}
      </header>

      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-sunken/50 px-5 py-3">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{card.title}</span>
        {latestSession ? <Button size="sm" variant="secondary" icon={<Play size={14} />} onClick={() => navigate(conversationPath({ projectId, id: latestSession.id }))}>{t('board.card.resume')}</Button> : null}
        {/* Same quick launch as the tiles: the session starts while the drawer stays open. */}
        <CardLaunch
          projectId={projectId}
          cards={[card]}
          trigger={
            <Button size="sm" disabled={dirty || saving} title={dirty ? t('board.editor.saveBeforeLaunch') : undefined} icon={<Plus size={14} />}>
              {t(latestSession ? 'board.card.newSession' : 'board.card.launch')}
            </Button>
          }
        />
        {dirty ? <p className="w-full text-xs text-ink-faint">{t('board.editor.saveBeforeLaunch')}</p> : null}
      </div>
      <nav aria-label={t('board.card.sections')} className="flex shrink-0 gap-5 border-b border-line px-5">
        {(['details', 'activity', 'sessions'] as const).map((value) => <button type="button" key={value} aria-pressed={tab === value} onClick={() => setTab(value)}
          className={cx('flex min-h-12 items-center gap-2 border-b-2 text-sm font-medium transition-colors', tab === value ? 'border-accent text-accent' : 'border-transparent text-ink-faint hover:text-ink')}>
          {t(value === 'details' ? 'board.card.details' : value === 'activity' ? 'board.card.activity' : 'board.card.sessions.title')}
          {value !== 'details' ? <span className="rounded-md bg-sunken px-1.5 py-0.5 text-xs">{value === 'activity' ? card.noteCount : card.conversations.length}</span> : null}
        </button>)}
      </nav>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-5 sm:p-6">
        {tab === 'details' ? <>
        {publish.isError || detach.isError ? <Banner>{(publish.error ?? detach.error)?.message}</Banner> : null}
        {issue ? (
          <div className="flex flex-col gap-2 rounded-xl border border-line bg-sunken/50 px-4 py-3 text-xs text-ink-faint">
            <p className="flex flex-wrap items-center gap-1.5">
              <GitHubMark size={13} className="text-ink-soft" />
              <span>{t(issue.state === 'open' ? 'board.github.issueOpen' : 'board.github.issueClosed', { number: issue.number, author: issue.author ?? '?' })}</span>
            </p>
            {issue.labels.length > 0 ? (
              <div className="flex flex-wrap gap-1">{issue.labels.map((label) => <Badge key={label}>{label}</Badge>)}</div>
            ) : null}
            <p className="leading-relaxed">{t('board.github.syncHint')}</p>
          </div>
        ) : detached ? (
          <p className="flex items-center gap-1.5 text-xs text-ink-faint"><Unlink size={12} />{t('board.github.detachedHint', { number: detached.number })}</p>
        ) : null}
        <div className="flex flex-col gap-4">
          {editVisible ? <CardEditor title={title} description={description} onChange={setDraft} /> : <>
            <div className="flex flex-col items-start gap-3 sm:flex-row">
              <h2 className="min-w-0 flex-1 break-words text-2xl font-semibold leading-snug tracking-tight text-ink">{card.title}</h2>
              <Button variant="secondary" size="sm" icon={<Pencil size={14} />} onClick={() => setEditing(true)}>{t('board.card.edit')}</Button>
            </div>
            <CardTagsField card={card} projectId={projectId} />
            <div className="rounded-xl border border-line p-4">
              <h3 className="mb-3 text-sm font-semibold text-ink-soft">{t('board.card.description')}</h3>
              {card.description ? <div className="min-w-0 break-words text-sm leading-relaxed text-ink-soft"><Markdown text={card.description} /></div> :
                <button type="button" onClick={() => setEditing(true)} className="w-full py-6 text-left text-sm text-ink-faint hover:text-accent">{t('board.editor.addDescription')}</button>}
            </div>
          </>}
          {updateCard.isError ? <p role="alert" className="text-sm sg-notice sg-notice-critical sg-notice-message">{t('board.card.saveError')}</p> : null}
        </div>
        <CardRelations key={`relations-${card.id}`} card={card} projectId={projectId} onSelect={onSelectCard} />
        <CardPulls key={`pulls-${card.id}`} card={card} projectId={projectId} />
        <CardAttachments key={card.id} cardId={card.id} projectId={projectId} />
        <CardLinkList title={t('board.card.references')} links={card.references} onSelect={onSelectCard} />
        <CardLinkList title={t('board.card.referencedBy')} links={card.referencedBy} onSelect={onSelectCard} />
        </> : null}
        {tab === 'activity' ? <CardNotes projectId={projectId} cardId={card.id} issue={issue} /> : null}
        {tab === 'sessions' ? (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-xs font-medium tracking-wide text-ink-faint uppercase">
            {t('board.card.sessions.title')}
          </h3>
          {card.conversations.length === 0 ? (
            <p className="text-sm text-ink-faint">{t('board.card.sessions.none')}</p>
          ) : (
            <ul className="flex flex-col gap-0.5">
              {card.conversations.map((session) => {
                // The tree this session shows in the session list, as its preview reads (readable
                // on touch, unlike the tile's tooltip); just the branch once the tree is gone.
                const tree = trees ? conversationWorktree(trees, session.id) : null
                return (
                  <li key={session.id}>
                    <Link
                      to={conversationPath({ projectId, id: session.id })}
                      className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-surface-high"
                    >
                      <AgentIcon agent={session.agent} size={13} />
                      <span
                        className={cx(
                          'min-w-0 flex-1 truncate text-sm',
                          session.archivedAt ? 'text-ink-faint' : 'text-ink-soft',
                        )}
                      >
                        {session.title}
                      </span>
                      {/* A session moved to another topic keeps its card: say where it went. */}
                      {session.topicId !== card.topicId ? (
                        (() => {
                          const elsewhere = topics.find((entry) => entry.id === session.topicId)
                          return elsewhere ? <TopicLabel topic={elsewhere} className="max-w-[35%] shrink-0" /> : <span className="topic-label shrink-0">{t('shell.topics.none')}</span>
                        })()
                      ) : null}
                      {tree ? (
                        <WorktreeStateLine tree={tree} className="max-w-[55%] shrink-0 text-[0.6875rem]" />
                      ) : session.worktreeName ? (
                        <span className="flex shrink-0 items-center gap-1 font-mono text-[0.6875rem] text-ink-faint">
                          <GitBranch size={11} />
                          {session.worktreeName}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        ) : null}
      </div>

      <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line bg-sunken/40 px-5 py-3">
        {editVisible ? <>
          <p className="min-w-0 flex-1 text-xs text-ink-faint" role="status">{t(dirty ? (issue ? 'board.github.draft' : 'board.card.draft') : 'board.editor.saved')}</p>
          <Button size="sm" variant="ghost" disabled={saving} onClick={() => { setDraft(null); setEditing(false) }}>{t('board.card.cancel')}</Button>
          <Button size="sm" disabled={!dirty || !title.trim() || saving} onClick={save}>{t(saving ? 'board.card.saving' : 'board.card.save')}</Button>
        </> : <>
          <p className="min-w-0 flex-1 text-xs text-ink-faint">
            {card.external?.author ? t('board.github.author', { login: card.external.author }) : t('board.card.author', { name: card.createdByName })}
          </p>
          <IconButton label={t('board.card.remove')} size="sm" disabled={deleteCard.isPending} onClick={() => {
            const question = issue
              ? translate('board.github.remove.confirm', { number: card.number, issue: issue.number })
              : translate('board.card.remove.confirm', { number: card.number })
            if (!confirm(question)) return
            deleteCard.mutate(card.id, { onSuccess: () => onClose?.() })
          }}><Trash2 size={15} /></IconButton>
        </>}
        {deleteCard.isError ? <p role="alert" className="w-full text-sm sg-notice sg-notice-critical sg-notice-message">{t('board.files.error')}</p> : null}
      </footer>

      <ConfirmDialog
        open={publishing}
        onOpenChange={setPublishing}
        title={t('board.github.publish.title', { number: card.number })}
        confirmLabel={t('board.github.publish')}
        busy={publish.isPending}
        onConfirm={() => publish.mutate(card.id, { onSettled: () => setPublishing(false) })}
      >
        <p>{t('board.github.publish.body', { repo: link?.repo ?? '' })}</p>
      </ConfirmDialog>
    </div>
  )
}

function CardLinkList({
  title,
  links,
  onSelect,
}: {
  title: string
  links: CardDto['references']
  onSelect: (number: number) => void
}) {
  if (links.length === 0) return null
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-xs font-medium tracking-wide text-ink-faint uppercase">{title}</h3>
      <ul className="flex flex-col gap-0.5">
        {links.map((link) => (
          <li key={link.id}>
            <button
              type="button"
              onClick={() => onSelect(link.number)}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm text-ink-soft hover:bg-surface-high hover:text-ink"
            >
              <span className="shrink-0 text-[0.6875rem] text-ink-faint">#{link.number}</span>
              <span className="min-w-0 flex-1 truncate">{link.title}</span>
              <ColumnDot column={link.column} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Referenced card state without a heavy filled badge in a list. */
function ColumnDot({ column }: { column: CardColumn }) {
  const tone = COLUMN_TONES[column]
  return (
    <span
      title={columnLabel(column)}
      className={cx(
        'size-1.5 shrink-0 rounded-full',
        tone === 'accent' && 'bg-accent',
        tone === 'caution' && 'bg-caution',
        tone === 'positive' && 'bg-positive',
        tone === 'neutral' && 'bg-line-strong',
      )}
    />
  )
}
