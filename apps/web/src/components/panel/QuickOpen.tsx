import { desktopFiles, revealLabel, showOnDisk } from '../../lib/native-open'
import { focusEditorFile } from '../../lib/editor-focus'
import { FolderSearch, Loader, Search, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react'
import { useEditorDraftPaths } from '../../lib/editor-documents'
import { useEditorTabs } from '../../lib/editor-tabs'
import { fileIconUrl } from '../../lib/file-icons'
import { useCurrentUser } from '../../lib/session'
import { useFileSearch } from '../../lib/tree'
import { useTranslate } from '../../lib/i18n'
import { fieldAttributes } from '../../lib/field-kind'
import { capOf } from '../../lib/shortcuts'
import { usePhoneLayout } from '../../lib/viewport'
import { Button, Caps, IconButton, cx } from '../ui'
import * as Sheet from '../ui/Sheet'
import { splitPath } from './git/change-kind'

/** Keyboard file opening within the current workspace, never another project. */
export function QuickOpen({ scope, workspaceLabel, open, onOpenChange, onSelect }: {
  scope: string
  workspaceLabel: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (path: string) => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const { data: user } = useCurrentUser()
  const { paths, active: activePath } = useEditorTabs(scope)
  const drafts = useEditorDraftPaths(user?.id ?? '', scope)
  const [query, setQuery] = useState('')
  const [settled, setSettled] = useState('')
  const [active, setActive] = useState(0)
  const selected = useRef<string | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const trimmed = query.trim()
  const searching = trimmed.length >= 2
  const result = useFileSearch(scope, open ? settled : '')
  useEffect(() => {
    const timer = setTimeout(() => setSettled(trimmed), 120)
    return () => clearTimeout(timer)
  }, [trimmed])
  useEffect(() => {
    if (open) return
    setQuery('')
    setSettled('')
    setActive(0)
  }, [open])

  const recent = [...new Set([...(activePath ? [activePath] : []), ...paths, ...drafts])]
  const entries = searching
    ? settled === trimmed ? (result.data?.entries ?? []).filter((entry) => !entry.isDirectory).map((entry) => entry.path) : []
    : recent.filter((path) => path.toLowerCase().includes(trimmed.toLowerCase()))
  const index = Math.min(active, Math.max(entries.length - 1, 0))
  const highlighted = entries[index]
  const pending = searching && (settled !== trimmed || result.isPending)

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [index, entries.length])

  const choose = (path: string | undefined) => {
    if (!path) return
    selected.current = path
    onSelect(path)
    onOpenChange(false)
  }

  const field = {
    ...fieldAttributes('search'), role: 'combobox', 'aria-label': t('editor.quickOpen.query'), 'aria-autocomplete': 'list', 'aria-expanded': true, 'aria-controls': id,
    'aria-activedescendant': entries[index] ? `${id}-${index}` : undefined,
    value: query, onChange: (event: ChangeEvent<HTMLInputElement>) => { setQuery(event.target.value); setActive(0) },
    placeholder: t('editor.quickOpen.placeholder'), maxLength: 200,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        setActive(entries.length ? (index + (event.key === 'ArrowDown' ? 1 : entries.length - 1)) % entries.length : 0)
      } else if (event.key === 'Enter') { event.preventDefault(); choose(entries[index]) }
    },
  } as const
  const onCloseAutoFocus = (event: Event) => {
    const path = selected.current
    if (!path) return
    event.preventDefault()
    focusEditorFile(scope, path)
  }

  // The window of the search (`DeskPalette`), for the files of one folder.
  if (!phone) return <Sheet.Root open={open} onOpenChange={onOpenChange}>
    <Sheet.Content width="parts" initialFocus="field" dirty={false} aria-describedby={undefined} className="desk-palette"
      onOpenAutoFocus={() => { selected.current = null }} onCloseAutoFocus={onCloseAutoFocus}>
      <Sheet.Title className="sr-only">{t('editor.quickOpen.title')}</Sheet.Title>
      <div className="desk-palette-field">
        <Search size={18} aria-hidden="true" className="shrink-0 text-ink-faint" />
        <input {...field} autoFocus />
        {pending ? <Loader size={16} className="shrink-0 text-ink-faint motion-safe:animate-spin" aria-label={t('editor.quickOpen.loading')} /> : null}
      </div>
      <div ref={list} id={id} role="listbox" aria-label={t('editor.quickOpen.results')} className="desk-palette-list scroll-y" onMouseDown={(event) => event.preventDefault()}>
        {entries.map((path, entryIndex) => {
          const { dir, name } = splitPath(path)
          return (
            <div key={path} id={`${id}-${entryIndex}`} role="option" aria-label={path} aria-selected={entryIndex === index} data-two={dir ? '' : undefined} className="desk-palette-row"
              onMouseMove={() => { if (entryIndex !== index) setActive(entryIndex) }} onClick={() => choose(path)}>
              <img src={fileIconUrl(name, false)} alt="" className="desk-palette-icon" />
              <span className="desk-palette-text"><span className="desk-palette-title">{name}</span>{dir ? <span className="desk-palette-why">{dir.replace(/\/$/, '')}</span> : null}</span>
              {drafts.includes(path) ? <span className="desk-palette-note">{t('editor.tab.unsaved')}</span> : null}
            </div>
          )
        })}
        {searching && result.isError ? <p role="alert" className="desk-palette-none"><strong>{t('editor.quickOpen.error')}</strong><span><Button size="low" variant="secondary" onClick={() => void result.refetch()}>{t('editor.retry')}</Button></span></p>
          : entries.length === 0 && !pending ? <p role="status" className="desk-palette-none">{t(searching ? 'editor.quickOpen.empty' : 'editor.quickOpen.start')}</p> : null}
      </div>
      <footer className="desk-palette-foot">
        <span className="min-w-0 truncate" title={workspaceLabel}>{searching && result.data?.truncated ? t('editor.quickOpen.truncated') : workspaceLabel}</span>
        <div className="desk-palette-hints">
          {desktopFiles() && highlighted ? <Button variant="ghost" size="low" icon={<FolderSearch size={14} />} onClick={() => showOnDisk(highlighted, scope)}>{t(revealLabel())}</Button> : null}
          {highlighted ? <span><Caps keys={capOf('enter')} /><span className="desk-palette-does">{t('search.hint.open')}</span></span> : null}
        </div>
      </footer>
    </Sheet.Content>
  </Sheet.Root>

  return <Sheet.Root open={open} onOpenChange={onOpenChange}>
    <Sheet.Content size="full" width="36rem" initialFocus="field" dirty={false}
      className="mt-24 mb-auto max-h-[min(36rem,calc(var(--sg-sheet-room)-7rem))]"
      onOpenAutoFocus={() => { selected.current = null }}
      onCloseAutoFocus={onCloseAutoFocus}>
      <Sheet.Title data-sheet-handle className="px-4 pt-3 text-sm font-semibold text-ink phone:pt-0">{t('editor.quickOpen.title')}</Sheet.Title>
      <Sheet.Description className="px-4 pt-1 text-xs text-ink-faint"><span className="block truncate font-medium" title={workspaceLabel}>{workspaceLabel}</span>{t('editor.quickOpen.hint')}</Sheet.Description>
      <div className="m-3 flex shrink-0 items-center gap-2 rounded-lg border border-line bg-sunken pl-3 focus-within:border-accent">
        <Search size={16} className="shrink-0 text-ink-faint" />
        <input {...field} enterKeyHint="go"
          className="h-11 min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-ink-faint" />
        <IconButton label={t('editor.quickOpen.close')} onClick={() => onOpenChange(false)}><X size={16} /></IconButton>
      </div>
      <div ref={list} id={id} role="listbox" aria-label={t('editor.quickOpen.results')} data-lowers-keyboard className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-2">
        {entries.map((path, entryIndex) => <div key={path} id={`${id}-${entryIndex}`} role="option" aria-label={path} aria-selected={entryIndex === index}
          onMouseDown={(event) => event.preventDefault()} onClick={() => choose(path)}
          className={cx('flex min-h-12 cursor-pointer items-center gap-2 rounded-lg px-3 py-2', entryIndex === index ? 'bg-accent-wash text-ink' : 'text-ink-soft hover:bg-surface-high')}>
          <img src={fileIconUrl(path.split('/').pop() ?? path, false)} alt="" className="size-4 shrink-0" />
          <span className="min-w-0 flex-1"><span className="block truncate text-sm">{path.split('/').pop()}</span><span className="block truncate text-xs text-ink-faint">{path}</span></span>
          {drafts.includes(path) ? <span className="text-xs text-ink-faint">{t('editor.tab.unsaved')}</span> : null}
        </div>)}
      </div>
      {pending ? <p role="status" className="flex items-center gap-2 px-4 pb-3 text-sm text-ink-faint"><Loader size={14} className="animate-spin" />{t('editor.quickOpen.loading')}</p>
        : searching && result.isError ? <div role="alert" className="px-4 pb-3 text-sm sg-notice sg-notice-critical sg-notice-message">{t('editor.quickOpen.error')} <Button size="sm" variant="ghost" onClick={() => void result.refetch()}>{t('editor.retry')}</Button></div>
        : entries.length === 0 ? <p role="status" className="px-4 pb-3 text-sm text-ink-faint">{t(searching ? 'editor.quickOpen.empty' : 'editor.quickOpen.start')}</p> : null}
      {desktopFiles() && highlighted ? <Button variant="ghost" size="sm" className="mx-2 self-start" icon={<FolderSearch size={14} />}
        onClick={() => showOnDisk(highlighted, scope)}>{t(revealLabel())}</Button> : null}
      {/* The keys are for a keyboard; what the list leaves out is for everyone. */}
      <p className={cx('sg-sheet-end border-t border-line px-4 py-2 text-xs text-ink-faint', !(searching && result.data?.truncated) && 'pointer-coarse:hidden')}>{t(searching && result.data?.truncated ? 'editor.quickOpen.truncated' : 'editor.quickOpen.keys')}</p>
    </Sheet.Content>
  </Sheet.Root>
}
