import { Combine, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { CARD_TAG_COLORS, CARD_TAG_DESCRIPTION_MAX, CARD_TAG_NAME_MAX, conversationPath, type CardTagDto } from '@sillage/protocol'
import { useCardTagSettings, useCardTags, useCreateCardTag, useDeleteCardTag, useMergeCardTag, useUpdateCardTag } from '../../lib/card-tags'
import { useTranslate } from '../../lib/i18n'
import { colorName } from '../../lib/project-colors'
import { Button, ConfirmDialog, FieldRow, IconButton, Input, Menu, MenuItem, MenuLabel, MenuSeparator, MenuSwatch, MenuSwatchRow, NothingHere, PageState, RowCause, Switch } from '../ui'
import * as Sheet from '../ui/Sheet'
import { useNewTagName } from './use-board'

/**
 * The tags of the board on every screen but a phone's (CardTagsDialog): a new one first, then each
 * with its colour, its name and what it means, then whether agents may add to them. Everything
 * applies at once: there is nothing to save, the window only closes.
 */
export function BoardTagsWindow({ projectId, canConfigure, open, onClose }: { projectId: string; canConfigure: boolean; open: boolean; onClose: () => void }) {
  return (
    <Sheet.Root open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      {open ? <TagsWindow projectId={projectId} canConfigure={canConfigure} /> : null}
    </Sheet.Root>
  )
}

function TagsWindow({ projectId, canConfigure }: { projectId: string; canConfigure: boolean }) {
  const t = useTranslate()
  const query = useCardTags(projectId)
  const settings = useCardTagSettings(projectId)
  const create = useCreateCardTag(projectId)
  const [name, setName] = useNewTagName()
  /** The lines being rewritten: closing the window would lose them. */
  const [written, setWritten] = useState<ReadonlySet<string>>(new Set())
  const write = (id: string, on: boolean) => setWritten((now) => {
    if (now.has(id) === on) return now
    const next = new Set(now)
    if (on) next.add(id)
    else next.delete(id)
    return next
  })
  const tags = query.data?.tags ?? []
  return (
    // Escape gives up the line being rewritten, not the window it is in.
    <Sheet.Content width="form" dirty={name.trim() !== '' || written.size > 0}
      onEscapeKeyDown={(event) => { if (document.activeElement?.closest('.board-tag-edit')) event.preventDefault() }}>
      <Sheet.Header title={t('board.tags.manage')} />
      <Sheet.Body className="flex flex-col gap-4">
        <div>
          <form className="flex items-center gap-2" onSubmit={(event) => {
            event.preventDefault()
            if (!name.trim() || create.isPending) return
            create.mutate({ name }, { onSuccess: () => setName('') })
          }}>
            <div className="min-w-0 flex-1">
              <Input kind="code" data-first="" value={name} maxLength={CARD_TAG_NAME_MAX} invalid={create.isError}
                onChange={(event) => { setName(event.target.value); if (create.isError) create.reset() }} aria-label={t('board.tags.new')} placeholder={t('board.tags.new')} />
            </div>
            <Button type="submit" variant="secondary" disabled={!name.trim()} busy={create.isPending}>{t('board.tags.addTag')}</Button>
          </form>
          {create.isError ? <p role="alert" className="mt-1 text-xs text-critical">{create.error.message}</p> : null}
        </div>
        <PageState query={query} rows={4} failed={t('board.tags.failed')}>
          {tags.length === 0 ? <NothingHere className="p-0">{t('board.tags.none')}</NothingHere> : (
            <ul className="board-tag-rows">
              {tags.map((tag) => <TagRow key={tag.id} tag={tag} others={tags.filter((other) => other.id !== tag.id)} projectId={projectId} onWritten={(on) => write(tag.id, on)} />)}
            </ul>
          )}
        </PageState>
        <div className="board-sets -my-2">
          <FieldRow fit label={t('board.tags.agents')} hint={canConfigure ? t('board.tags.agents.hint') : <>{t('board.tags.agents.hint')} {t('board.tags.agents.ownerOnly')}</>}
            error={settings.isError && settings.error.message}>
            <Switch checked={query.data?.agentsCanCreate ?? true} disabled={!canConfigure || !query.data || settings.isPending} label={t('board.tags.agents')}
              onCheckedChange={(agentsCanCreate) => settings.mutate({ agentsCanCreate })} />
          </FieldRow>
        </div>
      </Sheet.Body>
      <Sheet.Footer>
        <Sheet.Close asChild><Button type="button" variant="secondary">{t('common.close')}</Button></Sheet.Close>
      </Sheet.Footer>
    </Sheet.Content>
  )
}

function TagRow({ tag, others, projectId, onWritten }: { tag: CardTagDto; others: CardTagDto[]; projectId: string; onWritten: (on: boolean) => void }) {
  const t = useTranslate()
  const update = useUpdateCardTag(projectId)
  const merge = useMergeCardTag(projectId)
  const remove = useDeleteCardTag(projectId)
  const line = useRef<HTMLLIElement>(null)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(tag.name)
  const [description, setDescription] = useState(tag.description)
  const [merging, setMerging] = useState<CardTagDto | null>(null)
  const [deleting, setDeleting] = useState(false)
  const failure = update.error ?? merge.error ?? remove.error

  /** The pencil comes back with the line, and with it the keyboard's place. */
  const leave = () => {
    setEditing(false)
    onWritten(false)
    requestAnimationFrame(() => line.current?.querySelector<HTMLElement>('[data-tag-edit]')?.focus())
  }
  const start = () => {
    setName(tag.name)
    setDescription(tag.description)
    update.reset()
    setEditing(true)
  }

  if (editing) return (
    <li ref={line}>
      <form className="board-tag-edit" onKeyDown={(event) => { if (event.key === 'Escape') leave() }} onSubmit={(event) => {
        event.preventDefault()
        if (!name.trim() || update.isPending) return
        update.mutate({ id: tag.id, name, description }, { onSuccess: leave })
      }}>
        <Input kind="code" autoFocus value={name} maxLength={CARD_TAG_NAME_MAX} onChange={(event) => { setName(event.target.value); onWritten(event.target.value !== tag.name || description !== tag.description) }} aria-label={t('board.tags.name')} />
        <Input value={description} maxLength={CARD_TAG_DESCRIPTION_MAX} onChange={(event) => { setDescription(event.target.value); onWritten(name !== tag.name || event.target.value !== tag.description) }}
          aria-label={t('board.tags.description')} placeholder={t('board.tags.description.example')} />
        {update.isError ? <p role="alert" className="text-xs text-critical">{update.error.message}</p> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" size="low" variant="ghost" onClick={leave}>{t('common.cancel')}</Button>
          <Button type="submit" size="low" variant="secondary" disabled={!name.trim()} busy={update.isPending}>{t('board.card.save')}</Button>
        </div>
      </form>
    </li>
  )

  return (
    <li ref={line}>
      <div className="board-tag-row">
        <Menu align="start" trigger={
          <IconButton size="sm" label={t('board.tags.color', { name: tag.name })}><span className="board-tag-hue" style={{ backgroundColor: tag.color }} /></IconButton>
        }>
          <MenuLabel>{t('board.tags.colorLabel')}</MenuLabel>
          <MenuSwatchRow>
            {CARD_TAG_COLORS.map((color) => (
              <MenuSwatch key={color} color={color} label={colorName(color, t)} selected={color.toUpperCase() === tag.color.toUpperCase()}
                onSelect={() => update.mutate({ id: tag.id, color })} />
            ))}
          </MenuSwatchRow>
        </Menu>
        <div className="board-tag-words">
          <span className="block truncate text-sm font-medium text-ink">{tag.name}</span>
          <span className="block text-xs text-ink-faint">
            <span className="wrap-anywhere">{tag.description || t('board.tags.noDescription')}</span>
            {tag.createdBy ? <>
              {', '}
              <Link to={conversationPath({ projectId, id: tag.createdBy.conversationId })} className="wrap-anywhere hover:text-accent hover:underline">{t('board.tags.bySession', { title: tag.createdBy.title })}</Link>
            </> : null}
          </span>
        </div>
        <span className="mr-1 shrink-0 text-xs text-ink-faint tabular-nums">{t(tag.cardCount === 1 ? 'board.tags.count.one' : 'board.tags.count.many', { count: tag.cardCount })}</span>
        <IconButton size="sm" data-tag-edit="" label={t('board.tags.editTag', { name: tag.name })} onClick={start}><Pencil size={16} /></IconButton>
        <Menu scrollable trigger={<IconButton size="sm" label={t('board.tags.actions', { name: tag.name })}><MoreHorizontal size={16} /></IconButton>}>
          {others.length > 0 ? <>
            <MenuLabel>{t('board.tags.mergeInto')}</MenuLabel>
            {others.map((other) => <MenuItem key={other.id} icon={<Combine size={16} />} onSelect={() => setMerging(other)}>{other.name}</MenuItem>)}
            <MenuSeparator />
          </> : null}
          <MenuItem icon={<Trash2 size={16} />} tone="critical" onSelect={() => setDeleting(true)}>{t('board.tags.delete')}</MenuItem>
        </Menu>
      </div>
      {failure ? <RowCause tone="critical" live>{failure.message}</RowCause> : null}

      <ConfirmDialog open={merging !== null} onOpenChange={(next) => { if (!next) setMerging(null) }}
        title={t('board.tags.merge.title', { name: tag.name, into: merging?.name ?? '' })}
        confirmLabel={t('board.tags.merge.confirm')} busy={merge.isPending}
        onConfirm={() => merging && merge.mutate({ id: tag.id, into: merging.id }, { onSettled: () => setMerging(null) })}>
        <p>{t('board.tags.merge.body', { name: tag.name, into: merging?.name ?? '', count: tag.cardCount })}</p>
      </ConfirmDialog>
      <ConfirmDialog open={deleting} onOpenChange={setDeleting} tone="critical"
        title={t('board.tags.delete.title', { name: tag.name })} confirmLabel={t('board.tags.delete')} busy={remove.isPending}
        onConfirm={() => remove.mutate(tag.id, { onSettled: () => setDeleting(false) })}>
        <p>{t('board.tags.delete.body', { count: tag.cardCount })}</p>
      </ConfirmDialog>
    </li>
  )
}
