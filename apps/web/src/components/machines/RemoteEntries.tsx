import { machineFilename } from '@sillage/protocol'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ChevronRight, Ellipsis, FilePlus2, Folder, FolderInput, FolderPlus, Pencil, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { forgetFileLinks } from '../../lib/file-links'
import { useTranslate } from '../../lib/i18n'
import { pendingMachineEdit } from '../../lib/machine-documents'
import { invalidateMachineWorkspace, RemoteFileError, requestFile, useRemoteDirectory } from '../../lib/machine-files'
import { useRemoteFiles } from '../../lib/remote-file-space'
import { FormDialog } from '../settings/SettingsKit'
import { Banner, Button, ConfirmDialog, Field, IconButton, Menu, MenuItem } from '../ui'

type Entry = { path: string; directory: boolean }
export type EntryAction = Entry & { kind: 'create' | 'rename' | 'move' | 'delete' }
type Choose = (action: EntryAction) => void
const parent = (path: string) => path.split('/').slice(0, -1).join('/')
const join = (dir: string, name: string) => dir ? dir + '/' + name : name

export function AddEntry({ dir, choose }: { dir: string; choose: Choose }) {
  const t = useTranslate()
  return <Menu trigger={<IconButton label={t('machines.files.add')}><Plus size={16} /></IconButton>}>
    <MenuItem icon={<FilePlus2 />} opensField onSelect={() => choose({ kind: 'create', path: dir, directory: false })}>
      {t('filetree.entry.newFile')}
    </MenuItem>
    <MenuItem icon={<FolderPlus />} opensField onSelect={() => choose({ kind: 'create', path: dir, directory: true })}>
      {t('filetree.entry.newFolder')}
    </MenuItem>
  </Menu>
}

export function EntryActions({ entry, choose }: { entry: Entry; choose: Choose }) {
  const t = useTranslate()
  return <Menu trigger={<IconButton label={t('filetree.entry.actions', { name: entry.path.split('/').at(-1)! })}
    className="shrink-0 [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100">
    <Ellipsis size={16} />
  </IconButton>}>
    <MenuItem icon={<Pencil />} opensField onSelect={() => choose({ ...entry, kind: 'rename' })}>{t('filetree.entry.rename')}</MenuItem>
    <MenuItem icon={<FolderInput />} onSelect={() => choose({ ...entry, kind: 'move' })}>{t('machines.files.move')}</MenuItem>
    <MenuItem icon={<Trash2 />} tone="critical" onSelect={() => choose({ ...entry, kind: 'delete' })}>{t('filetree.entry.delete')}</MenuItem>
  </Menu>
}

function Destination({ path, value, change }: { path: string; value: string; change: (dir: string) => void }) {
  const t = useTranslate()
  const { scope } = useRemoteFiles()!
  const read = useRemoteDirectory(scope, { source: 'project', path: value })
  const folders = read.data?.pages.flatMap(page => page.entries.filter(e => e.isDirectory && join(value, e.name) !== path))
  return <div className="min-w-0">
    <div className="text-sm font-medium">{t('machines.files.destination')}</div>
    <div className="mt-1 flex min-h-10 items-center gap-1 border-b border-line">
      {value && <IconButton label={t('common.back')} onClick={() => change(parent(value))}><ArrowLeft size={16} /></IconButton>}
      <bdi className="min-w-0 break-all text-sm">{value || t('machines.files.project')}</bdi>
    </div>
    <div className="max-h-60 overflow-y-auto overscroll-contain py-1" key={value} aria-busy={read.isFetching}>
      {read.isPending && <div role="status" className="py-2 text-sm text-ink-soft">{t('machines.loading')}</div>}
      {read.error && <Banner tone="caution">{read.error.message}</Banner>}
      {folders?.map(folder => <button key={folder.name} type="button" className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-surface-high phone:min-h-11"
        onClick={() => change(join(value, folder.name))}>
        <Folder size={16} aria-hidden /><bdi className="min-w-0 flex-1 truncate">{folder.name}</bdi><ChevronRight size={14} aria-hidden />
      </button>)}
      {read.hasNextPage && <Button size="sm" type="button" className="w-full" variant="ghost" disabled={read.isFetching}
        onClick={() => void read.fetchNextPage()}>{t('machines.files.more')}</Button>}
    </div>
  </div>
}

export function EntryDialog({ action, close, done }: {
  action: EntryAction; close: () => void; done: (path?: string) => void
}) {
  const { scope, device, lookup } = useRemoteFiles()!
  const t = useTranslate()
  const client = useQueryClient()
  const { kind, path, directory } = action
  const creating = kind === 'create'
  const [name, setName] = useState(creating ? '' : path.split('/').at(-1)!)
  const [dir, setDir] = useState(creating ? path : parent(path))
  const next = join(dir, name)
  const checkDraft = () => (!creating && pendingMachineEdit(client, scope, path))
    || (kind !== 'delete' && name && pendingMachineEdit(client, scope, next))
  const draft = checkDraft()
  // Keep the version the person confirmed. A focus change must never refresh it silently.
  const info = useQuery({
    queryKey: ['machines', 'entry', scope.linkId, scope, path], enabled: !creating && !draft,
    retry: false, staleTime: Infinity, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async ({ signal }) => {
      const result = await requestFile(client, scope, { kind: 'inspect', path }, signal)
      if (result.kind !== 'entry' || result.path !== path || result.directory !== directory) throw new RemoteFileError('changed')
      return result
    },
  })
  const change = useMutation({
    retry: false,
    mutationFn: async () => {
      const blocked = checkDraft()
      if (blocked) throw new Error(t('machines.files.protected', { path: blocked }))
      if (!creating && !info.data) throw new RemoteFileError('changed')
      const result = await requestFile(client, scope, creating ? { kind, path: next, directory }
        : kind === 'delete' ? { kind, path, version: info.data!.version }
          : { kind: 'move', path, to: next, version: info.data!.version })
      if (result.kind !== 'done') throw new RemoteFileError('invalid')
    },
    onSettled: () => {
      forgetFileLinks(lookup.key)
      invalidateMachineWorkspace(client, scope)
    },
  })
  const blocked = !!draft || (!creating && !info.data) || (kind !== 'delete' && (!machineFilename.safeParse(name).success || next === path))
  const onSubmit = () => {
    if (!blocked && !change.isPending) change.mutate(undefined, { onSuccess: () => done(kind === 'delete' ? undefined : next) })
  }
  const problem = draft ? t('machines.files.protected', { path: draft }) : (info.error ?? change.error)?.message
  const details = <>
    <div className="min-w-0 text-sm text-ink-soft"><bdi>{device}</bdi> · <bdi className="break-all text-ink">{path || t('machines.files.project')}</bdi></div>
    {problem && <Banner tone="caution">{problem}</Banner>}
    {info.isFetching && <span role="status" className="text-sm text-ink-soft">{t('machines.loading')}</span>}
  </>
  if (kind === 'delete') return <ConfirmDialog open onOpenChange={close} tone="critical" busy={change.isPending}
    title={t(directory ? 'filetree.delete.confirmFolder' : 'filetree.delete.confirmFile')}
    confirmDisabled={blocked} confirmLabel={t('filetree.delete.confirm')} onConfirm={onSubmit}>
    {details}
    <p>{t(directory ? 'filetree.delete.bodyFolder' : 'filetree.delete.bodyFile')} {t('filetree.delete.note')}</p>
  </ConfirmDialog>
  const title = t(creating ? directory ? 'filetree.entry.newFolder' : 'filetree.entry.newFile'
    : kind === 'rename' ? 'filetree.entry.rename' : 'machines.files.move')
  return <FormDialog open onOpenChange={close} title={title} busy={change.isPending} dirty={false}
    initialFocus={kind === 'move' ? 'rest' : 'field'} onSubmit={onSubmit} submitDisabled={blocked}
    submitLabel={creating ? t('machines.files.create') : title}>
    {details}
    {kind === 'move' ? <Destination path={path} value={dir} change={setDir} />
      : <Field label={t('filetree.name.label')} value={name} onFocus={event => event.target.select()} maxLength={512}
          onChange={event => { setName(event.target.value); change.reset() }} />}
  </FormDialog>
}
