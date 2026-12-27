import { ChevronDown, Ellipsis, ExternalLink, FileText, FolderPlus, GitBranch, GitPullRequest, Link2, Paperclip, Pencil, Play, Plus, SendHorizontal, Tag, Trash2, Unlink } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { conversationPath, isAudioType, isPlayableMediaType, MAX_ATTACHMENT_BYTES, worktreeDisplayState, type BoardLinkDto, type CardConversationDto, type CardDto, type CardExternalDto, type CardPullDto } from '@sillage/protocol'
import { useCardFiles } from '../../lib/card-files'
import { useCardNotes, useCardRelations, useChangeCardRelation } from '../../lib/cards'
import { liveStatus, subscribeStatus } from '../../lib/conversation-status'
import { compactRelativeDate } from '../../lib/dates'
import { formatBytes } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { pullPath } from '../../lib/pull-request-inbox'
import { useWaitingElsewhere, type PhoneBack } from '../../lib/phone-nav'
import { useTopics } from '../../lib/topics'
import { typingIndicator } from '../../lib/typing-indicator'
import { conversationWorktree, useWorktreeStatuses } from '../../lib/worktrees'
import { AgentIcon } from '../AgentIcon'
import { CardEditor } from '../board/CardEditor'
import { CardLaunch } from '../board/CardLaunch'
import { CardColumnItems, CardGitHubItems, CardTopicItems, ColumnDot, PublishCardDialog } from '../board/CardMenus'
import { NoteByline } from '../board/CardNotes'
import { useCardPull, useCardPulls } from '../board/CardPulls'
import { RelationForm } from '../board/CardRelations'
import { TagPicker } from '../board/CardTags'
import { columnLabel } from '../board/columns'
import { GitHubMark } from '../board/GitHubMark'
import { noteText, useCardDetails, useCardNoteForm, useRemoveCardNote } from '../board/use-card-details'
import { Markdown } from '../chat/Markdown'
import { TypingIndicator } from '../chat/TypingIndicator'
import { TopicLabel, TopicMark } from '../TopicMark'
import { WorktreeStateIcon } from '../WorktreeTag'
import { Badge, Banner, Button, ClampedBlock, IconButton, InfoHint, ListGroup, ListRow, Menu, MenuItem, MenuSeparator, Screen, ScreenButton, ScreenHeader, ScrollArea, cx } from '../ui'
import * as Sheet from '../ui/Sheet'

/**
 * A card on a phone, from the board or beside the session that works on it: one page to scroll, its
 * title once, what classes it in chips that change it, then who worked on it and what they left. What
 * is empty is a line at the end that fills it. Starting work stays under the thumb.
 */
export function CardScreen({ card, projectId, link, back, menu, conversationId, onRemoved, onSelectCard }: {
  card: CardDto
  projectId: string
  link: BoardLinkDto | null
  back: PhoneBack
  /** Entries that belong to where it is shown: the link with a session. */
  menu?: ReactNode
  /** The session it is shown beside: no use offering to go there. */
  conversationId?: string
  onRemoved?: () => void
  onSelectCard: (number: number) => void
}) {
  const t = useTranslate()
  const navigate = useNavigate()
  const waiting = useWaitingElsewhere(conversationId)
  const { data: topics = [] } = useTopics(projectId)
  const topic = topics.find((entry) => entry.id === card.topicId)
  const details = useCardDetails(card, projectId, onRemoved)
  const { updateCard, deleteCard, publish, detach, saving, issue, detached, latestSession, dirty, setEditing } = details
  const [publishing, setPublishing] = useState(false)
  const [tagging, setTagging] = useState(false)
  const [relating, setRelating] = useState(false)
  const relations = useCardRelations(card.id)
  const change = useChangeCardRelation(card.id)
  const pulls = useCardPulls(card, projectId)
  const files = useCardFiles(card.id, projectId)
  const picker = useRef<HTMLInputElement>(null)
  const { ref: title, past } = usePastBar()
  const resumed = latestSession && latestSession.id !== conversationId ? latestSession : null
  const sessions = [...card.conversations].sort((a, b) => b.createdAt - a.createdAt)
  const error = publish.error ?? detach.error ?? updateCard.error ?? deleteCard.error

  return (
    <Screen tabIndex={-1} data-panel-initial-focus data-card-screen={card.number} style={{ '--screen-float': '72px' } as React.CSSProperties} className="outline-none">
      <ScreenHeader
        // The title of the card comes up into the bar once it has left the page.
        title={<span className="flex"><span className="shrink-0">#{card.number}</span><span aria-hidden className={cx('ml-2 truncate transition-opacity duration-160', !past && 'opacity-0')}>{card.title}</span></span>}
        back={back}
        // In the panel of a session, back is that session: what waits elsewhere is shown on its own bar.
        waiting={conversationId ? 0 : waiting}
        actions={<>
          <ScreenButton label={t('board.card.edit')} onClick={() => setEditing(true)}><Pencil /></ScreenButton>
          <Menu trigger={<ScreenButton label={t('board.card.menu')}><Ellipsis /></ScreenButton>}>
            {menu ? <>{menu}<MenuSeparator /></> : null}
            {link || card.external ? <>
              <CardGitHubItems card={card} link={link} publish={publish} detach={detach} issue={issue} detached={detached} onPublish={() => setPublishing(true)} />
              <MenuSeparator />
            </> : null}
            <MenuItem icon={<Trash2 size={14} />} tone="critical" disabled={deleteCard.isPending} onSelect={() => void details.remove()}>{t('board.card.remove')}</MenuItem>
          </Menu>
        </>}
      />

      <ScrollArea>
        <div className="px-4 pt-1.5 pb-3">
          <h2 ref={title} data-selectable className="type-22 leading-[1.25] font-bold tracking-[-0.015em] text-ink [overflow-wrap:anywhere]">{card.title}</h2>
          <div className="tab-chips mt-2! flex flex-wrap gap-x-2">
            <Menu align="start" trigger={
              <button type="button" disabled={saving} className="tab-chip" aria-label={t('board.card.changeColumn', { column: columnLabel(card.column) })}>
                <ColumnDot column={card.column} className="size-2!" /><span className="ml-0.5">{columnLabel(card.column)}</span><ChevronDown aria-hidden size={14} className="-mr-1 text-ink-faint" />
              </button>
            }>
              <CardColumnItems card={card} updateCard={updateCard} />
            </Menu>
            {topics.length > 0 || topic ? (
              <Menu align="start" scrollable trigger={
                <button type="button" disabled={saving} className="tab-chip" aria-label={topic ? t('board.card.topicChange', { name: topic.name }) : t('board.card.topicAdd')}>
                  {topic ? <TopicMark topic={topic} /> : <FolderPlus aria-hidden size={14} className="text-ink-faint" />}
                  <span className="ml-0.5 max-w-44 truncate">{topic?.name ?? t('board.card.topic')}</span><ChevronDown aria-hidden size={14} className="-mr-1 text-ink-faint" />
                </button>
              }>
                <CardTopicItems card={card} topics={topics} updateCard={updateCard} />
              </Menu>
            ) : null}
            <button type="button" className="tab-chip min-w-0" onClick={() => setTagging(true)} aria-label={card.tags.length > 0 ? `${t('board.tags.edit')} : ${card.tags.map((tag) => tag.name).join(', ')}` : t('board.tags.add')}>
              {card.tags.length === 0 ? <><Tag aria-hidden size={14} className="text-ink-faint" /><span className="ml-0.5">{t('board.tags.title')}</span></> : card.tags.map((tag) => (
                <span key={tag.id} className="mr-1.5 flex min-w-0 items-center gap-1.5 last:mr-0">
                  <span aria-hidden className="size-2.5 shrink-0 rounded-[3px]" style={{ background: tag.color }} /><span className="max-w-32 truncate">{tag.name}</span>
                </span>
              ))}
            </button>
            {issue ? (
              <a href={issue.url} target="_blank" rel="noreferrer" className="tab-chip" aria-label={t('board.github.openIssue', { number: issue.number })}>
                <GitHubMark size={14} />{issue.number}<ExternalLink aria-hidden size={12} className="text-ink-faint" />
              </a>
            ) : null}
          </div>
          <Issue issue={issue} detached={detached} />
          {error ? <p role="alert" className="type-14 mt-3 sg-notice sg-notice-critical sg-notice-message">{updateCard.isError ? t('board.card.saveError') : error.message}</p> : null}

          {dirty ? (
            <button type="button" onClick={() => setEditing(true)} className="type-14 mt-3 flex min-h-11 w-full items-center gap-2.5 rounded-[14px] bg-caution-wash px-3.5 text-left text-ink">
              <Pencil aria-hidden size={16} className="shrink-0 text-caution" /><span className="min-w-0 flex-1">{t('board.card.editing')}</span><span className="font-semibold text-accent">{t('board.card.editing.resume')}</span>
            </button>
          ) : null}
          {card.description ? (
            <ClampedBlock max="22rem" title={t('board.card.description')} className="type-15 mt-3.5 min-w-0 leading-[1.5] break-words text-ink-soft"><Markdown text={card.description} /></ClampedBlock>
          ) : <button type="button" onClick={() => setEditing(true)} className="type-15 mt-1 flex min-h-11 items-center text-left text-accent">{t('board.editor.addDescription')}</button>}
        </div>

        {sessions.length > 0 ? (
          <Part title={t('board.card.sessions.title')} count={sessions.length}>
            {sessions.map((session) => <SessionLine key={session.id} session={session} card={card} projectId={projectId} current={session.id === conversationId} />)}
          </Part>
        ) : null}

        <Notes card={card} projectId={projectId} issue={issue} />

        {relations.data?.length ? (
          <Part title={t('board.relations.title')} count={relations.data.length} hint={t('board.relations.hint')}
            action={<AddButton label={t('board.relations.add')} onClick={() => { change.reset(); setRelating(true) }} />}>
            {relations.data.map((relation) => (
              <LinkedCard key={relation.id} card={relation.card} detail={`${t(`board.relations.${relation.kind}`)} · ${columnLabel(relation.card.column)}`} onSelect={onSelectCard}>
                <IconButton label={t('board.relations.remove', { number: relation.card.number })} disabled={change.isPending}
                  onClick={() => change.mutate({ target: relation.card.number, kind: relation.kind, remove: true })}><Unlink size={17} /></IconButton>
              </LinkedCard>
            ))}
          </Part>
        ) : null}
        {relations.isError || (change.isError && !relating) ? <div className="px-4 pt-2"><Banner>{(relations.error ?? change.error)?.message}</Banner></div> : null}
        {pulls.pulls.length > 0 ? (
          <Part title={t('pulls.title')} count={pulls.pulls.length} action={pulls.linkable ? <AddButton label={t('pulls.card.add')} onClick={pulls.pick} /> : null}>
            {pulls.pulls.map((pull) => <PullLine key={`${pull.repo}#${pull.number}`} pull={pull} busy={pulls.busy} onUnlink={() => pulls.unlink(pull)} />)}
          </Part>
        ) : null}
        {pulls.error ? <div className="px-4 pt-2"><Banner>{pulls.error.message}</Banner></div> : null}
        {card.references.length > 0 ? (
          <Part title={t('board.card.references')} count={card.references.length}>
            {card.references.map((entry) => <LinkedCard key={entry.id} card={entry} detail={columnLabel(entry.column)} onSelect={onSelectCard} />)}
          </Part>
        ) : null}
        {card.referencedBy.length > 0 ? (
          <Part title={t('board.card.referencedBy')} count={card.referencedBy.length}>
            {card.referencedBy.map((entry) => <LinkedCard key={entry.id} card={entry} detail={columnLabel(entry.column)} onSelect={onSelectCard} />)}
          </Part>
        ) : null}

        <Files files={files} onAdd={() => picker.current?.click()} />
        <input ref={picker} type="file" multiple className="hidden" aria-label={t('board.files.add')}
          onChange={(event) => { files.add(Array.from(event.target.files ?? [])); event.target.value = '' }} />

        <ListGroup className="mx-3 mt-4">
          {relations.data?.length ? null : <ListRow icon={<Link2 />} title={t('board.relations.add')} onClick={() => { change.reset(); setRelating(true) }} />}
          {pulls.linkable && pulls.pulls.length === 0 ? <ListRow icon={<GitPullRequest />} title={t('pulls.card.add')} onClick={pulls.pick} /> : null}
          <ListRow icon={<Paperclip />} title={t(files.uploading ? 'board.files.uploading' : 'board.files.add')} disabled={files.uploading} onClick={() => picker.current?.click()} />
        </ListGroup>
        <p className="type-13 px-4 pt-4 pb-2 text-center text-ink-faint">
          {card.external?.author ? t('board.github.author', { login: card.external.author }) : t('board.card.author', { name: card.createdByName })}
        </p>
      </ScrollArea>

      {/* Under the keyboard's fields, it would only cover what is typed. */}
      <div className="phone-dock kb:hidden">
        {resumed ? <button type="button" className="phone-secondary flex-1" onClick={() => navigate(conversationPath({ projectId, id: resumed.id }))}><Play aria-hidden size={17} />{t('board.card.latest')}</button> : null}
        <CardLaunch projectId={projectId} cards={[card]} side="top" trigger={
          <button type="button" className="phone-primary flex-1" disabled={dirty || saving}><Plus aria-hidden size={18} strokeWidth={2.2} />{t(latestSession ? 'board.card.newSession' : 'board.card.launch')}</button>
        } />
      </div>

      <EditSheet details={details} issue={issue} />
      <Sheet.Root open={tagging} onOpenChange={setTagging}>
        <Sheet.Content size="tall" dirty={false} aria-describedby={undefined}>
          <Sheet.Header title={t('board.tags.title')} />
          <Sheet.Body className="px-2!"><TagPicker card={card} projectId={projectId} /></Sheet.Body>
        </Sheet.Content>
      </Sheet.Root>
      <Sheet.Root open={relating} onOpenChange={setRelating}>
        <Sheet.Content size="tall" dirty={false} busy={change.isPending} aria-describedby={undefined}>
          <Sheet.Header title={t('board.relations.add')} hint={t('board.relations.hint')} />
          <Sheet.Body className="flex flex-col gap-3">
            <RelationForm card={card} projectId={projectId} change={change} onDone={() => setRelating(false)} />
            {change.isError ? <Banner>{change.error.message}</Banner> : null}
          </Sheet.Body>
        </Sheet.Content>
      </Sheet.Root>
      {pulls.picker}
      <PublishCardDialog card={card} link={link} publish={publish} open={publishing} onOpenChange={setPublishing} />
    </Screen>
  )
}

/** Whether what `ref` is on has passed under the bar. */
function usePastBar() {
  const [past, setPast] = useState(false)
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const node = ref.current
    const bar = node?.closest('[data-screen]')?.querySelector<HTMLElement>('[data-screen-header]')
    if (!node || !bar) return
    const observer = new IntersectionObserver(([entry]) => setPast(!entry!.isIntersecting), { rootMargin: `-${bar.offsetHeight}px 1000px 0px` })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return { ref, past }
}

/** Part of the page: its name, how many, and what it holds from edge to edge. */
function Part({ title, count, hint, action, children }: { title: string; count?: number; hint?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="pt-2">
      <h3 className="list-heading">
        <span>{title}</span>
        {count ? <span className="font-normal tabular-nums">{count}</span> : null}
        {hint ? <InfoHint label={title}>{hint}</InfoHint> : null}
        {action ? <span className="-my-1 ml-auto -mr-3">{action}</span> : null}
      </h3>
      {children}
    </section>
  )
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <IconButton label={label} onClick={onClick} className="text-accent"><Plus size={19} /></IconButton>
}

function SessionLine({ session, card, projectId, current }: { session: CardConversationDto; card: CardDto; projectId: string; current: boolean }) {
  const t = useTranslate()
  const { data: trees } = useWorktreeStatuses(projectId)
  const { data: topics } = useTopics(projectId)
  const wave = typingIndicator.use()
  const status = useSyncExternalStore(subscribeStatus, () => liveStatus(session.id) ?? session.status)
  // The tree this session shows in the session list; just the branch once the tree is gone.
  const tree = trees ? conversationWorktree(trees, session.id) : null
  const state = tree ? worktreeDisplayState(tree) : null
  const live = session.archivedAt === null
  return (
    <Link to={conversationPath({ projectId, id: session.id })} className="list-line" data-current={current ? '' : undefined}>
      <span className="grid w-6 shrink-0 place-items-center"><AgentIcon agent={session.agent} size={22} /></span>
      <span className="list-line-text">
        <span className={cx('list-line-title', !live && 'text-ink-faint')}>{session.title}</span>
        <span className="list-line-detail">
          {state ? <span role="img" aria-label={t(`worktrees.state.${state}`)} data-card-worktree={state} className="flex"><WorktreeStateIcon state={state} size={14} /></span>
            : session.worktreeName ? <GitBranch aria-hidden size={14} className="shrink-0" /> : null}
          {tree || session.worktreeName ? <span className="truncate font-mono text-[0.92em]">{tree ? tree.branch || tree.name : session.worktreeName}</span> : null}
          {/* A session moved to another topic keeps its card: say where it went. */}
          {session.topicId === card.topicId ? null : <Elsewhere topic={topics?.find((entry) => entry.id === session.topicId)} />}
        </span>
      </span>
      <span className="list-line-end">
        {compactRelativeDate(session.createdAt)}
        {live && status === 'running' ? <span role="img" aria-label={t('board.card.working')} className="text-accent"><TypingIndicator variant={wave} size={16} /></span>
          : live && status === 'awaiting_input' ? <i role="img" aria-label={t('board.card.waiting')} className="list-line-dot" data-waiting="" /> : null}
      </span>
    </Link>
  )
}

function Elsewhere({ topic }: { topic: Parameters<typeof TopicLabel>[0]['topic'] | undefined }) {
  const t = useTranslate()
  return topic ? <TopicLabel topic={topic} className="max-w-[45%] shrink-0" /> : <span className="topic-label shrink-0">{t('shell.topics.none')}</span>
}

function LinkedCard({ card, detail, onSelect, children }: { card: CardDto['references'][number]; detail: string; onSelect: (number: number) => void; children?: ReactNode }) {
  return (
    <div className="flex items-center pr-1">
      <button type="button" onClick={() => onSelect(card.number)} className="list-line min-w-0 flex-1">
        <span className="grid w-6 shrink-0 place-items-center"><ColumnDot column={card.column} className="size-2.5!" /></span>
        <span className="list-line-text">
          <span className="list-line-title"><span className="text-ink-faint">#{card.number}</span> {card.title}</span>
          <span className="list-line-detail"><span className="truncate">{detail}</span></span>
        </span>
      </button>
      {children}
    </div>
  )
}

function PullLine({ pull, busy, onUnlink }: { pull: CardPullDto; busy: boolean; onUnlink: () => void }) {
  const t = useTranslate()
  const { title, badge } = useCardPull(pull)
  return (
    <div className="flex items-center pr-1">
      <Link to={pullPath(pull, null)} className="list-line min-w-0 flex-1">
        <span className="grid w-6 shrink-0 place-items-center text-ink-faint"><GitPullRequest aria-hidden size={18} /></span>
        <span className="list-line-text">
          <span className="list-line-title"><span className="text-ink-faint">#{pull.number}</span> {title}</span>
          {badge ? <span className="list-line-detail">{badge}</span> : null}
        </span>
      </Link>
      {pull.linked ? <IconButton label={t('pulls.card.unlink', { number: pull.number })} disabled={busy} onClick={onUnlink}><Unlink size={17} /></IconButton> : null}
    </div>
  )
}

function Issue({ issue, detached }: { issue: CardExternalDto | null; detached: CardExternalDto | null }) {
  const t = useTranslate()
  if (!issue) return detached ? <p className="type-13 mt-2 flex items-center gap-1.5 text-ink-faint"><Unlink aria-hidden size={13} />{t('board.github.detachedHint', { number: detached.number })}</p> : null
  return (
    <div className="type-13 mt-2 flex flex-wrap items-center gap-1.5 text-ink-faint">
      <span>{t(issue.state === 'open' ? 'board.github.issueOpen' : 'board.github.issueClosed', { number: issue.number, author: issue.author ?? '?' })}</span>
      <InfoHint label="GitHub">{t('board.github.syncHint')}</InfoHint>
      {issue.labels.map((label) => <Badge key={label}>{label}</Badge>)}
    </div>
  )
}

function Notes({ card, projectId, issue }: { card: CardDto; projectId: string; issue: CardExternalDto | null }) {
  const t = useTranslate()
  const { data: notes, isError, refetch } = useCardNotes(card.id, issue !== null)
  const { body, setBody, publish, setPublish, saving, failed, submit } = useCardNoteForm(projectId, card.id, issue)
  const { remove, askRemove } = useRemoveCardNote(projectId, card.id)
  const [all, setAll] = useState(false)
  const ordered = notes ? [...notes].sort((a, b) => b.createdAt - a.createdAt) : []
  const shown = all ? ordered : ordered.slice(0, 3)
  const written = body.trim() !== ''
  return (
    <Part title={t('board.card.notes.title')} count={ordered.length || undefined} hint={ordered.length > 0 ? undefined : t('board.card.notes.none')}>
      <form role="group" aria-label={t('board.card.notes.add')} className="mx-3 mb-1" onSubmit={(event) => { event.preventDefault(); submit() }}>
        <div className="phone-note-field">
          <textarea rows={1} value={body} maxLength={8000} aria-label={t('board.card.notes.add')} placeholder={t('board.card.notes.add')} onChange={(event) => setBody(event.target.value)} />
          {written ? <button type="submit" disabled={saving} aria-label={t(issue && publish ? 'board.github.notes.addAndPublish' : 'board.card.notes.send')} className="phone-note-send"><SendHorizontal aria-hidden size={18} /></button> : null}
        </div>
        {issue && written ? (
          <label className="type-14 flex min-h-11 items-center gap-2.5 px-2 text-ink-soft">
            <input type="checkbox" checked={publish} onChange={(event) => setPublish(event.target.checked)} />
            <span className="flex flex-1 items-center gap-1.5"><GitHubMark size={14} />{t('board.github.notes.publish', { number: issue.number })}</span>
            <InfoHint label="GitHub">{t('board.github.notes.publishHint')}</InfoHint>
          </label>
        ) : null}
        {failed || remove.isError ? <p role="alert" className="type-14 mt-2 sg-notice sg-notice-critical sg-notice-message">{t(failed ? 'board.card.notes.saveError' : 'board.card.notes.removeError')}</p> : null}
      </form>
      {isError ? <ListGroup className="mx-3 mt-2"><ListRow title={t('board.card.notes.loadError')} value={t('agent.install.retry')} onClick={() => void refetch()} /></ListGroup> : null}
      <ul className="px-4">
        {shown.map((note) => (
          <li key={note.id} className="phone-note">
            <div className="type-13 flex min-h-9 items-center gap-1.5 text-ink-faint">
              <NoteByline note={note} projectId={projectId} />
              {/* Delete GitHub content there; local-only deletion would return on sync. */}
              {note.externalUrl ? null : <IconButton label={t('board.card.notes.remove')} disabled={remove.isPending} onClick={() => void askRemove(note.id)} className="-my-1 -mr-3 ml-auto text-ink-faint"><Trash2 size={15} /></IconButton>}
            </div>
            <p data-selectable className="type-15 leading-[1.45] whitespace-pre-wrap text-ink-soft [overflow-wrap:anywhere]">{noteText(note)}</p>
          </li>
        ))}
      </ul>
      {ordered.length > shown.length ? <button type="button" onClick={() => setAll(true)} className="type-15 flex min-h-11 w-full items-center px-4 text-accent">{t('board.card.notes.older', { count: ordered.length - shown.length })}</button> : null}
    </Part>
  )
}

function Files({ files: { files, errors, remove, askRemove }, onAdd }: { files: ReturnType<typeof useCardFiles>; onAdd: () => void }) {
  const t = useTranslate()
  return (
    <>
      {files.data?.length ? (
        <Part title={t('board.files.title')} count={files.data.length} hint={t('board.files.hint', { max: Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024) })} action={<AddButton label={t('board.files.add')} onClick={onAdd} />}>
          {files.data.map((file) => (
            <div key={file.id}>
              {isPlayableMediaType(file.mimeType) ? <div className="px-4 pt-2">{isAudioType(file.mimeType)
                ? <audio controls preload="metadata" src={`/api/attachments/${file.id}`} className="w-full" title={file.filename} />
                : <video controls playsInline preload="metadata" src={`/api/attachments/${file.id}`} className="max-h-64 w-full rounded-xl bg-black" title={file.filename} />}</div> : null}
              <div className="flex items-center pr-1">
                <a href={`/api/attachments/${file.id}`} target="_blank" rel="noreferrer" className="list-line min-w-0 flex-1">
                  {file.inlineImage ? <img src={`/api/attachments/${file.id}`} alt="" className="size-10 shrink-0 rounded-lg object-cover" /> : <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-surface-high text-ink-faint"><FileText size={20} /></span>}
                  <span className="list-line-text"><span className="list-line-title">{file.filename}</span><span className="list-line-detail">{formatBytes(file.sizeBytes)}</span></span>
                </a>
                <IconButton label={t('board.files.remove', { name: file.filename })} disabled={remove.isPending} onClick={() => void askRemove(file)}><Trash2 size={17} /></IconButton>
              </div>
            </div>
          ))}
        </Part>
      ) : null}
      {files.isError ? <ListGroup className="mx-3 mt-2"><ListRow title={t('board.files.loadError')} value={t('agent.install.retry')} onClick={() => void files.refetch()} /></ListGroup> : null}
      {errors.map((error) => <p key={error} role="alert" className="type-14 mx-4 mt-2 sg-notice sg-notice-critical sg-notice-message">{error}</p>)}
      {remove.isError ? <p role="alert" className="type-14 mx-4 mt-2 sg-notice sg-notice-critical sg-notice-message">{t('board.files.error')}</p> : null}
    </>
  )
}

/** Title and description, over the page. What is typed stays as a draft: closing loses nothing. */
function EditSheet({ details, issue }: { details: ReturnType<typeof useCardDetails>; issue: CardExternalDto | null }) {
  const t = useTranslate()
  const { editing, setEditing, title, description, setDraft, dirty, saving, save, cancel, updateCard } = details
  return (
    <Sheet.Root open={editing} onOpenChange={setEditing}>
      <Sheet.Content size="full" dirty={false} busy={saving} aria-describedby={undefined}>
        <Sheet.Header title={t('board.card.edit')} hint={t(issue ? 'board.github.draft' : 'board.card.draft')} busy={saving} />
        <form className="flex min-h-0 flex-auto flex-col" onSubmit={(event) => { event.preventDefault(); save() }}>
          <Sheet.Body className="flex flex-col gap-5">
            <CardEditor title={title} description={description} disabled={saving} onChange={setDraft} />
            {updateCard.isError ? <p role="alert" className="type-14 sg-notice sg-notice-critical sg-notice-message">{t('board.card.saveError')}</p> : null}
          </Sheet.Body>
          <Sheet.Footer>
            <Button type="button" variant="ghost" disabled={saving} onClick={cancel}>{t('board.card.cancel')}</Button>
            <Button type="submit" disabled={!dirty || !title.trim() || saving}>{t(saving ? 'board.card.saving' : 'board.card.save')}</Button>
          </Sheet.Footer>
        </form>
      </Sheet.Content>
    </Sheet.Root>
  )
}
