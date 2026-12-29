import { Download, ExternalLink, FileText, GitPullRequest, Link2, Paperclip, Plus, Quote, Tag as TagIcon, Trash2, Unlink, UserRound } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { isAudioType, isPlayableMediaType, MAX_ATTACHMENT_BYTES, type AttachmentDto, type CardDto, type CardLinkDto, type CardPullDto } from '@sillage/protocol'
import type { useCardFiles } from '../../lib/card-files'
import { useCardRelations, useChangeCardRelation } from '../../lib/cards'
import { formatShortDate } from '../../lib/dates'
import { formatBytes } from '../../lib/format'
import { useTranslate } from '../../lib/i18n'
import { pullPath } from '../../lib/pull-request-inbox'
import { CutText, IconButton, InfoHint, Popover, RowCause, Button, Tag, Tooltip, cx } from '../ui'
import { useCardPull, useCardPulls } from './CardPulls'
import { CardRelationWindow } from './CardRelations'
import { TagChip, TagPicker } from './CardTags'
import { ColumnDot } from './CardMenus'
import { GitHubMark } from './GitHubMark'

/** One thing a card carries: its icon, its name, what there is, and the key that adds one. */
function Line({ icon, name, hint, none, action, last = false, inside = false, children }: {
  icon?: ReactNode
  name: ReactNode
  hint?: ReactNode
  /** Said in place of a value: there is nothing yet. */
  none?: string
  action?: ReactNode
  last?: boolean
  /** Under the line it belongs to. */
  inside?: boolean
  children?: ReactNode
}) {
  return (
    <div className={cx('board-line', inside && 'board-in', last && 'board-line-last')}>
      {icon}
      <span className="board-line-name">{name}{hint && typeof name === 'string' ? <InfoHint label={name}>{hint}</InfoHint> : null}</span>
      {none ? <span className="board-line-value board-line-none truncate">{none}</span> : children}
      {action}
    </div>
  )
}

function CardGo({ card, onSelect }: { card: CardLinkDto; onSelect: (number: number) => void }) {
  return (
    <button type="button" className="board-go" onClick={() => onSelect(card.number)}>
      <ColumnDot column={card.column} className="size-2!" />
      <span className="board-number">#{card.number}</span>
      <CutText text={card.title} />
    </button>
  )
}

/**
 * What a card carries under its text, one line each, in the order one looks for it. A line that can
 * take something ends on its « + »; what it holds stands under it.
 */
export function CardFacts({ card, projectId, files, onSelectCard }: {
  card: CardDto
  projectId: string
  /** Held by the page, which takes files dropped anywhere on it. */
  files: ReturnType<typeof useCardFiles>
  onSelectCard: (number: number) => void
}) {
  const t = useTranslate()
  const issue = card.external && !card.external.detached ? card.external : null
  return (
    <div>
      {issue ? (
        <Line icon={<GitHubMark size={16} />} name={t('board.card.issue')} hint={t('board.github.syncHint')}>
          <a href={issue.url} target="_blank" rel="noreferrer" className="board-go" aria-label={t('board.github.openIssue', { number: issue.number })}>
            <CutText text={t(issue.state === 'open' ? 'board.github.issueOpen' : 'board.github.issueClosed', { number: issue.number, author: issue.author ?? '?' })} />
            {issue.labels.map((label) => <Tag key={label} secondary>{label}</Tag>)}
            <ExternalLink aria-hidden size={14} className="ml-auto shrink-0 text-ink-faint" />
          </a>
        </Line>
      ) : card.external ? (
        <Line icon={<Unlink size={16} />} name={t('board.card.issue')}><span className="board-line-value board-line-none">{t('board.github.detachedHint', { number: card.external.number })}</span></Line>
      ) : null}
      <TagsLine card={card} projectId={projectId} />
      <RelationLines card={card} projectId={projectId} onSelect={onSelectCard} />
      <FileLines files={files} />
      <PullLines card={card} projectId={projectId} />
      <LinkLines name={t('board.card.references')} links={card.references} onSelect={onSelectCard} />
      <LinkLines name={t('board.card.referencedBy')} links={card.referencedBy} onSelect={onSelectCard} />
      <Line last icon={<UserRound size={16} />} name={t('board.card.createdBy')}>
        <span className="board-line-value truncate">
          {card.external?.author ? t('board.card.byIssue', { login: card.external.author }) : t('board.card.by', { name: card.createdByName, date: formatShortDate(card.createdAt) })}
        </span>
      </Line>
    </div>
  )
}

function TagsLine({ card, projectId }: { card: CardDto; projectId: string }) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  return (
    <Line icon={<TagIcon size={16} />} name={t('board.tags.title')} none={card.tags.length === 0 ? t('board.none.masculine') : undefined} action={
      <Popover open={open} onOpenChange={setOpen} side="bottom" align="end" label={t('board.tags.edit')} className="w-80" trigger={
        <IconButton size="sm" label={t(card.tags.length === 0 ? 'board.tags.add' : 'board.tags.edit')}><Plus size={14} /></IconButton>
      }>
        <TagPicker card={card} projectId={projectId} />
      </Popover>
    }>
      <span className="board-line-value flex flex-wrap gap-x-1.5 gap-y-1">{card.tags.map((tag) => <TagChip key={tag.id} tag={tag} className="board-line-tag" />)}</span>
    </Line>
  )
}

function RelationLines({ card, projectId, onSelect }: { card: CardDto; projectId: string; onSelect: (number: number) => void }) {
  const t = useTranslate()
  const relations = useCardRelations(card.id)
  const change = useChangeCardRelation(card.id)
  const [adding, setAdding] = useState(false)
  const count = relations.data?.length ?? 0
  return (
    <>
      <Line icon={<Link2 size={16} />} name={t('board.relations.title')} hint={t('board.relations.hint')}
        none={relations.isPending ? t('board.relations.loading') : count === 0 ? t('board.none.feminine') : undefined}
        action={<IconButton size="sm" label={t('board.relations.add')} onClick={() => { change.reset(); setAdding(true) }}><Plus size={14} /></IconButton>}>
        <span className="board-line-value tabular-nums">{count}</span>
      </Line>
      {relations.data?.map((relation) => (
        <Line key={relation.id} inside name={t(`board.relations.${relation.kind}`)} action={
          <IconButton size="sm" label={t('board.relations.remove', { number: relation.card.number })} disabled={change.isPending}
            onClick={() => change.mutate({ target: relation.card.number, kind: relation.kind, remove: true })}><Unlink size={14} /></IconButton>
        }><CardGo card={relation.card} onSelect={onSelect} /></Line>
      ))}
      {relations.isError ? <Trouble action={<Button size="low" variant="secondary" onClick={() => void relations.refetch()}>{t('agent.install.retry')}</Button>}>{relations.error.message}</Trouble> : null}
      {/* In the window while it is open, which stays on what was refused. */}
      {change.isError && !adding ? <Trouble live>{change.error.message}</Trouble> : null}
      <CardRelationWindow card={card} projectId={projectId} change={change} open={adding} onClose={() => { setAdding(false); change.reset() }} />
    </>
  )
}

function FileLines({ files: { files, errors, remove, waiting, add, askRemove } }: { files: ReturnType<typeof useCardFiles> }) {
  const t = useTranslate()
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const count = files.data?.length ?? 0
  return (
    <>
      <Line icon={<Paperclip size={16} />} name={t('board.files.title')} hint={t('board.files.hint', { max: Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024) })}
        none={waiting === 0 && files.data?.length === 0 ? t('board.none.feminine') : undefined}
        action={<IconButton size="sm" label={t('board.files.add')} onClick={() => input.current?.click()}><Plus size={14} /></IconButton>}>
        <span role="status" className="board-line-value tabular-nums">{waiting > 0 ? t(waiting === 1 ? 'board.files.sending.one' : 'board.files.sending.many', { count: waiting }) : count || null}</span>
      </Line>
      <input ref={input} id={id} type="file" multiple className="hidden" aria-label={t('board.files.add')}
        onChange={(event) => { add(Array.from(event.target.files ?? [])); event.target.value = '' }} />
      {files.data?.map((file) => <FileLine key={file.id} file={file} busy={remove.isPending} onRemove={() => void askRemove(file)} />)}
      {files.isError ? <Trouble action={<Button size="low" variant="secondary" onClick={() => void files.refetch()}>{t('agent.install.retry')}</Button>}>{t('board.files.loadError')}</Trouble> : null}
      {errors.map((error) => <Trouble key={error} live>{error}</Trouble>)}
      {remove.isError ? <Trouble live>{t('board.files.error')}</Trouble> : null}
    </>
  )
}

function FileLine({ file, busy, onRemove }: { file: AttachmentDto; busy: boolean; onRemove: () => void }) {
  const t = useTranslate()
  const url = `/api/attachments/${file.id}`
  const plays = isPlayableMediaType(file.mimeType) ? isAudioType(file.mimeType) ? 'audio' : 'video' : null
  return (
    <>
      <div className="board-line board-in">
        <a href={url} target="_blank" rel="noreferrer" className="board-go">
          {file.inlineImage ? <img src={url} alt="" className="board-thumb" /> : <span className="board-thumb"><FileText size={16} /></span>}
          <CutText text={file.filename} />
          <span className="shrink-0 text-xs text-ink-faint tabular-nums">{formatBytes(file.sizeBytes)}</span>
        </a>
        <Tooltip label={t('board.files.download', { name: file.filename })}>
          <a href={url} download={file.filename} data-glyph="" aria-label={t('board.files.download', { name: file.filename })} className="board-key"><Download size={14} /></a>
        </Tooltip>
        <IconButton size="sm" label={t('board.files.remove', { name: file.filename })} disabled={busy} onClick={onRemove}><Trash2 size={14} /></IconButton>
      </div>
      {plays ? (
        <div className="board-player">
          {plays === 'audio' ? <audio controls preload="metadata" src={url} title={file.filename} /> : <video controls preload="metadata" src={url} title={file.filename} />}
        </div>
      ) : null}
    </>
  )
}

function PullLines({ card, projectId }: { card: CardDto; projectId: string }) {
  const t = useTranslate()
  const { pulls, linkable, busy, error, unlink, pick, picker } = useCardPulls(card, projectId)
  if (!linkable && pulls.length === 0) return null
  return (
    <>
      <Line icon={<GitPullRequest size={16} />} name={t('pulls.title')} none={pulls.length === 0 ? t('board.none.feminine') : undefined}
        action={linkable ? <IconButton size="sm" label={t('pulls.card.add')} onClick={pick}><Plus size={14} /></IconButton> : null}>
        <span className="board-line-value tabular-nums">{pulls.length}</span>
      </Line>
      {pulls.map((pull) => <PullLine key={`${pull.repo}#${pull.number}`} pull={pull} busy={busy} onUnlink={() => unlink(pull)} />)}
      {error ? <Trouble live>{error.message}</Trouble> : null}
      {picker}
    </>
  )
}

const PULL_TONES = { open: 'positive', draft: undefined, merged: 'accent', closed: undefined } as const

function PullLine({ pull, busy, onUnlink }: { pull: CardPullDto; busy: boolean; onUnlink: () => void }) {
  const t = useTranslate()
  const { title, state } = useCardPull(pull)
  return (
    <div className="board-line board-in">
      <Link to={pullPath(pull, null)} className="board-go">
        <span className="board-number">#{pull.number}</span>
        <CutText text={title ?? pull.repo} />
        {state ? <Tag tone={PULL_TONES[state]}>{t(`worktrees.pr.${state}`)}</Tag> : null}
      </Link>
      {pull.linked ? <IconButton size="sm" label={t('pulls.card.unlink', { number: pull.number })} disabled={busy} onClick={onUnlink}><Unlink size={14} /></IconButton> : null}
    </div>
  )
}

/** Cards its text cites, or that cite it: the first beside the name of the line, the others under it. */
function LinkLines({ name, links, onSelect }: { name: string; links: CardLinkDto[]; onSelect: (number: number) => void }) {
  return links.map((link, index) => (
    <Line key={link.id} icon={<Quote size={16} className={cx(index > 0 && 'invisible')} />} name={index === 0 ? name : <span className="sr-only">{name}</span>}>
      <CardGo card={link} onSelect={onSelect} />
    </Line>
  ))
}

/** What went wrong with a line, under it. */
function Trouble({ live = false, action, children }: { live?: boolean; action?: ReactNode; children: ReactNode }) {
  return <div className="board-trouble"><RowCause tone="critical" live={live} action={action}>{children}</RowCause></div>
}
