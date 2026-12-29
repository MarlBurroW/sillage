import { ChevronRight, CornerLeftUp, Eye, EyeOff, Folder, FolderGit2, FolderPlus, House, Lock } from 'lucide-react'
import { Fragment, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { fieldAttributes } from '../lib/field-kind'
import { breadcrumbSegments } from '../lib/fs'
import { useTranslate } from '../lib/i18n'
import { useRovingFocus } from '../lib/roving-focus'
import { bareFolder, folderName } from '../lib/typed-path'
import type { DirectoryPickerProps, Picker } from './DirectoryPicker'
import { Button, IconButton, PageNotice, Tag } from './ui'
import * as Sheet from './ui/Sheet'
import './desk-picker.css'

/**
 * The window that finds a folder of the machine: its path, to type or paste, where one is, and what
 * is there. One height whatever the folder: the lines are read at the same place, folder after folder.
 */
export function DeskPicker({ open, onOpenChange, title, initialPath, picker }: DirectoryPickerProps & { picker: Picker }) {
  const t = useTranslate()
  const { current, error, showHidden, creating, navigate, typed, refusal } = picker
  const list = useRovingFocus({ items: '.pick-row', typeahead: true })
  const onKeyDown = (event: KeyboardEvent) => {
    const row = (event.target as HTMLElement).closest('.pick-row')
    if (!row || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if ((event.key === 'ArrowLeft' || event.key === 'Backspace') && current?.parent) navigate(current.parent)
    else if (event.key === 'ArrowRight') (row as HTMLElement).click()
    else return
    event.preventDefault()
  }
  // The end of a deep path is where one is: its beginning scrolls away, never the folder itself.
  const crumbs = useRef<HTMLElement>(null)
  useLayoutEffect(() => { crumbs.current?.scrollTo({ left: crumbs.current.scrollWidth }) }, [current?.path])
  const name = current && typed === null ? folderName(current.path) : ''
  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      {/* Going from folder to folder writes in the field too: only what one typed oneself can be lost. */}
      <Sheet.Content width="form" dirty={typed !== null && typed !== current?.path && typed !== initialPath} busy={picker.checking}>
        <Sheet.Header title={title ?? t('directoryPicker.title')} />
        <Sheet.Body className="flex flex-col gap-2">
          <div className="pick-path">
            <input
              {...fieldAttributes('code')}
              aria-label={t('directoryPicker.path')}
              aria-invalid={refusal ? true : undefined}
              placeholder={t('directoryPicker.path')}
              value={picker.shownPath}
              onChange={(event) => picker.typePath(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                event.preventDefault()
                picker.choose()
              }}
              autoComplete="off"
            />
            {current?.isGitRepo && typed === null ? <Tag icon={<FolderGit2 size={12} />}>{t('start.new.git')}</Tag> : null}
          </div>
          {refusal ? <p role="alert" className="pick-refusal">{refusal}</p> : null}

          <div className="pick-way">
            <nav ref={crumbs} aria-label={t('directoryPicker.way')} className="pick-crumbs">
              {current?.roots.map((root) => (
                <button key={root.path} type="button" onClick={() => navigate(root.path)}>
                  {root.label === 'Accueil' ? <><House size={14} aria-hidden="true" />{t('directoryPicker.home')}</> : root.label}
                </button>
              ))}
              <span aria-hidden="true" className="pick-rule" />
              {current ? breadcrumbSegments(current.path).map((segment, index) => (
                <Fragment key={segment.path}>
                  {index ? <ChevronRight size={12} aria-hidden="true" /> : null}
                  <button type="button" onClick={() => navigate(segment.path)} aria-current={bareFolder(segment.path) === bareFolder(current.path) ? 'location' : undefined}>{segment.label}</button>
                </Fragment>
              )) : null}
            </nav>
            <IconButton size="sm" label={t('directoryPicker.newFolder')} disabled={!current} onClick={() => picker.setCreating(true)}><FolderPlus size={16} /></IconButton>
            <IconButton size="sm" label={showHidden ? t('directoryPicker.hidden.hide') : t('directoryPicker.hidden.show')} aria-pressed={showHidden} onClick={picker.toggleHidden}>
              {showHidden ? <Eye size={16} /> : <EyeOff size={16} />}
            </IconButton>
          </div>

          <div ref={list} onKeyDown={onKeyDown} role="group" aria-label={current?.path ?? t('directoryPicker.title')} className="pick-list" aria-busy={picker.reading || undefined}>
            {error ? <PageNotice tone="critical">{error}</PageNotice> : null}
            {creating ? <NewFolder onCommit={picker.createFolder} onCancel={() => picker.setCreating(false)} /> : null}
            {current?.parent ? (
              <button type="button" className="pick-row" data-quiet="" onClick={() => navigate(current.parent)}><CornerLeftUp size={16} aria-hidden="true" /><span>{t('start.new.up')}</span></button>
            ) : null}
            {error ? null : current?.entries.map((entry) => (
              // Listed and shut: it stays reachable, to be read.
              <button key={entry.path} type="button" aria-disabled={entry.readable ? undefined : true} onClick={() => { if (entry.readable) navigate(entry.path) }} className="pick-row">
                {entry.isGitRepo ? <FolderGit2 size={16} aria-label={t('start.new.git')} /> : <Folder size={16} aria-hidden="true" />}
                <span>{entry.name}</span>
                {entry.readable ? <ChevronRight size={14} aria-hidden="true" /> : <Lock size={14} aria-label={t('directoryPicker.locked')} />}
              </button>
            ))}
            {current && current.entries.length === 0 && !error && !creating ? <p className="pick-said">{showHidden ? t('directoryPicker.empty.all') : t('directoryPicker.empty.visible')}</p> : null}
            {current?.truncated ? <p className="pick-said">{t('directoryPicker.truncated')}</p> : null}
          </div>
        </Sheet.Body>
        <Sheet.Footer>
          <Sheet.Close asChild><Button size="sm" variant="ghost">{t('common.cancel')}</Button></Sheet.Close>
          <Button size="sm" className="min-w-0" disabled={!picker.canChoose} busy={picker.checking} onClick={picker.choose}>
            <span className="truncate">{name ? t('directoryPicker.choose', { name }) : t('directoryPicker.confirm')}</span>
          </Button>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}

/** A line of the list that asks its name. */
function NewFolder({ onCommit, onCancel }: { onCommit: (name: string) => void; onCancel: () => void }) {
  const t = useTranslate()
  const [value, setValue] = useState('')
  const done = () => (value.trim() ? onCommit(value.trim()) : onCancel())
  return (
    <div className="pick-new">
      <Folder size={16} aria-hidden="true" />
      <input
        {...fieldAttributes('code')}
        autoFocus
        aria-label={t('directoryPicker.newFolder')}
        placeholder={t('directoryPicker.newFolder.placeholder')}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && value.trim() && !event.nativeEvent.isComposing) onCommit(value.trim())
          // The line alone: the window stays.
          else if (event.key === 'Escape') onCancel()
          else return
          event.preventDefault()
          event.stopPropagation()
        }}
        onBlur={done}
      />
    </div>
  )
}
