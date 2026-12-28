import { useMutation } from '@tanstack/react-query'
import {
  ChevronRight,
  CornerLeftUp,
  Eye,
  EyeOff,
  Folder,
  FolderGit2,
  FolderPlus,
  Home,
  Lock,
} from 'lucide-react'
import { desktopFiles } from '../lib/native-open'
import { useEffect, useRef, useState } from 'react'
import { ApiRequestError } from '../lib/api'
import { breadcrumbSegments, readDirectory, useCreateDirectory, useDirectoryListing } from '../lib/fs'
import { useTranslate } from '../lib/i18n'
import { fieldAttributes } from '../lib/field-kind'
import { Badge, Banner, Button, IconButton, cx } from './ui'
import * as Sheet from './ui/Sheet'

interface DirectoryPickerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Initially open directory; empty or invalid falls back to home. */
  initialPath: string
  onConfirm: (path: string) => void
}

export function DirectoryPicker(props: DirectoryPickerProps) {
  const files = desktopFiles()
  if (!files) return <BrowserPicker {...props} />
  return props.open ? <SystemPicker {...props} choose={files.chooseDirectory} /> : null
}

function SystemPicker(props: DirectoryPickerProps & { choose: (initial: string) => Promise<string | null> }) {
  const { initialPath, onConfirm, onOpenChange, choose } = props
  const [fallback, setFallback] = useState(false)
  const pending = useRef<Promise<string | null> | null>(null)
  useEffect(() => {
    if (fallback) return
    // React may replay effects and parents can render again while the native dialog is open.
    let live = true
    pending.current ??= choose(initialPath)
    void pending.current.then(path => {
      if (!live) return
      if (path) onConfirm(path)
      onOpenChange(false)
    }, () => { if (live) setFallback(true) })
    return () => { live = false }
  }, [choose, initialPath, onConfirm, onOpenChange, fallback])
  return fallback ? <BrowserPicker {...props} /> : null
}

function BrowserPicker({
  open,
  onOpenChange,
  initialPath,
  onConfirm,
}: DirectoryPickerProps) {
  const t = useTranslate()
  // null lets the server choose the home directory.
  const [path, setPath] = useState<string | null>(initialPath || null)
  const [showHidden, setShowHidden] = useState(false)
  const [creating, setCreating] = useState(false)
  const listing = useDirectoryListing(open ? path : null, showHidden)
  const createDir = useCreateDirectory()
  const [typedPath, setTypedPath] = useState<string | null>(null)
  const checkPath = useMutation({
    mutationFn: async (value: string) => {
      const posix = value.startsWith('/')
      const windows = /^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(value)
      if (!posix && !windows) throw new Error(t('directoryPicker.path.absolute'))
      const folder = await readDirectory(value, showHidden)
      // The browser may be on a different OS. Only the server knows which paths are absolute.
      if (!(folder.path.startsWith('/') ? posix : windows)) throw new Error(t('directoryPicker.path.absolute'))
      return folder.path
    },
  })
  const resetCheck = checkPath.reset
  const navigate = (next: string | null) => {
    resetCheck()
    setTypedPath(null)
    setPath(next)
  }

  // Reopening starts at the form's current path rather than the last visited directory.
  useEffect(() => {
    resetCheck()
    setTypedPath(null)
    if (open) setPath(initialPath || null)
  }, [open, initialPath, resetCheck])

  // Directory navigation abandons ongoing creation because its parent changed.
  useEffect(() => {
    setCreating(false)
  }, [path])

  const current = listing.data
  const error =
    createDir.error instanceof ApiRequestError
      ? createDir.error.message
      : createDir.error
        ? t('filetree.error.unreadable')
        : listing.error instanceof ApiRequestError
          ? listing.error.message
          : listing.error
            ? t('filetree.error.unreadable')
            : null

  const canChoose = !checkPath.isPending && (typedPath !== null ? Boolean(typedPath) : Boolean(current && !listing.isPlaceholderData && !listing.isError))
  const choose = () => {
    if (!canChoose) return
    const confirm = (directory: string) => {
      onConfirm(directory)
      onOpenChange(false)
    }
    if (typedPath !== null) checkPath.mutate(typedPath, { onSuccess: confirm })
    else if (current) confirm(current.path)
  }

  const handleCreateFolder = (name: string) => {
    if (!current) return
    setCreating(false)
    createDir.mutate(
      { path: current.path, name },
      { onSuccess: (entry) => navigate(entry.path) },
    )
  }

  return (
    <Sheet.Root open={open} onOpenChange={onOpenChange}>
      <Sheet.Content width="34rem" size="full" dirty={false} className="h-[min(32rem,85dvh)]">
        <Sheet.Header title={t('directoryPicker.title')}>
          <IconButton
            label={t('directoryPicker.newFolder')}
            disabled={!current}
            onClick={() => setCreating(true)}
          >
            <FolderPlus size={18} />
          </IconButton>
          <IconButton
            label={showHidden ? t('directoryPicker.hidden.hide') : t('directoryPicker.hidden.show')}
            onClick={() => setShowHidden((value) => !value)}
          >
            {showHidden ? <Eye size={18} /> : <EyeOff size={18} />}
          </IconButton>
        </Sheet.Header>

        <nav className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-line px-3 py-2">
          {current?.roots.map((root) => (
            <button
              key={root.path}
              type="button"
              onClick={() => navigate(root.path)}
              className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-ink-soft hover:bg-surface-high hover:text-ink"
            >
              {root.label === 'Accueil' ? <Home size={12} /> : null}
              {root.label}
            </button>
          ))}
          <span className="mx-1 h-4 w-px shrink-0 bg-line" aria-hidden />
          {current
            ? breadcrumbSegments(current.path).map((segment) => (
                <button
                  key={segment.path}
                  type="button"
                  onClick={() => navigate(segment.path)}
                  className="shrink-0 rounded-md px-1.5 py-1 font-mono text-xs text-ink-soft hover:bg-surface-high hover:text-ink"
                >
                  {segment.label}
                </button>
              ))
            : null}
        </nav>

        <Sheet.Body className="px-2 py-2">
          {error ? (
            <div className="p-2">
              <Banner>{error}</Banner>
            </div>
          ) : null}

          {creating ? (
            <NewFolderInput onCommit={handleCreateFolder} onCancel={() => setCreating(false)} />
          ) : null}

          {current?.parent ? (
            <Row
              icon={<CornerLeftUp size={16} />}
              label=".."
              onClick={() => navigate(current.parent)}
            />
          ) : null}

          {current?.entries.map((entry) => (
            <Row
              key={entry.path}
              icon={
                entry.isGitRepo ? (
                  <FolderGit2 size={16} className="text-accent" />
                ) : (
                  <Folder size={16} />
                )
              }
              label={entry.name}
              disabled={!entry.readable}
              trailing={
                entry.readable ? (
                  <ChevronRight size={15} className="text-ink-faint" />
                ) : (
                  <Lock size={13} className="text-ink-faint" />
                )
              }
              onClick={() => navigate(entry.path)}
            />
          ))}

          {current && current.entries.length === 0 && !error ? (
            <p className="px-3 py-6 text-center text-sm text-ink-faint">
              {showHidden ? t('directoryPicker.empty.all') : t('directoryPicker.empty.visible')}
            </p>
          ) : null}

          {current?.truncated ? (
            <p className="px-3 py-2 text-center text-xs text-ink-faint">
              {t('directoryPicker.truncated')}
            </p>
          ) : null}
        </Sheet.Body>

        <Sheet.Footer className="flex-col items-stretch px-3">
          <div className="flex items-center gap-2">
            <input
              {...fieldAttributes('code')}
              aria-label={t('directoryPicker.path')}
              placeholder={t('directoryPicker.path')}
              value={typedPath ?? (listing.isPlaceholderData ? path : current?.path ?? path) ?? ''}
              onChange={event => { resetCheck(); setTypedPath(event.target.value) }}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  choose()
                }
              }} autoComplete="off"
              className="min-h-9 min-w-0 flex-1 rounded-md border border-line bg-sunken px-2 font-mono text-sm text-ink focus:border-accent focus:outline-none"
            />
            {current?.isGitRepo && typedPath === null ? (
              <Badge tone="accent" icon={<FolderGit2 size={11} />}>
                {t('directoryPicker.gitRepo')}
              </Badge>
            ) : null}
          </div>
          {checkPath.error ? <p role="alert" className="text-xs sg-notice sg-notice-critical sg-notice-message">{checkPath.error.message}</p> : null}
          <Button disabled={!canChoose} onClick={choose}>
            {t('directoryPicker.confirm')}
          </Button>
        </Sheet.Footer>
      </Sheet.Content>
    </Sheet.Root>
  )
}

function Row({
  icon,
  label,
  trailing,
  disabled,
  onClick,
}: {
  icon: React.ReactNode
  label: string
  trailing?: React.ReactNode
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cx(
        'tap-target flex w-full items-center gap-2.5 rounded-md px-2.5 text-left text-sm',
        'transition-colors',
        disabled
          ? 'cursor-not-allowed text-ink-faint'
          : 'text-ink-soft hover:bg-surface-high hover:text-ink',
      )}
    >
      <span className="shrink-0 text-ink-faint">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {trailing ? <span className="shrink-0">{trailing}</span> : null}
    </button>
  )
}

function NewFolderInput({
  onCommit,
  onCancel,
}: {
  onCommit: (name: string) => void
  onCancel: () => void
}) {
  const t = useTranslate()
  const [value, setValue] = useState('')

  return (
    <div className="tap-target flex w-full items-center gap-2.5 rounded-md px-2.5">
      <span className="shrink-0 text-ink-faint">
        <Folder size={16} />
      </span>
      <input
        {...fieldAttributes('code')}
        autoFocus
        aria-label={t('directoryPicker.newFolder')}
        placeholder={t('directoryPicker.newFolder.placeholder')}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            const name = value.trim()
            if (name) onCommit(name)
          }
          if (event.key === 'Escape') onCancel()
        }}
        onBlur={() => {
          const name = value.trim()
          if (name) onCommit(name)
          else onCancel()
        }}
        className="h-7 min-w-0 flex-1 rounded border border-accent bg-sunken px-1.5 text-sm text-ink outline-none"
      />
    </div>
  )
}
