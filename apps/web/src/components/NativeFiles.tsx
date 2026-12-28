import { FolderOpen, FolderSearch } from 'lucide-react'
import { useTranslate } from '../lib/i18n'
import { desktopFiles, revealLabel, showOnDisk } from '../lib/native-open'
import type { WorkspaceScope } from '../lib/workspace-scope'
import { IconButton, MenuItem } from './ui'

type Location = { path: string; scope?: WorkspaceScope; disabled?: boolean }

export function ShowOnDiskButton({ path, scope, disabled }: Location) {
  const t = useTranslate()
  const Icon = scope ? FolderSearch : FolderOpen
  if (!desktopFiles() || !path) return null
  return <IconButton type="button" size="sm" label={t(revealLabel(!scope))} disabled={disabled}
    onClick={() => showOnDisk(path, scope)}><Icon size={15} className="roomy:size-4" /></IconButton>
}

export function ShowOnDiskItem({ path, scope }: Location) {
  const t = useTranslate()
  const Icon = scope ? FolderSearch : FolderOpen
  if (!desktopFiles() || !path) return null
  return <MenuItem icon={<Icon size={15} className="roomy:size-4" />} onSelect={() => showOnDisk(path, scope)}>
    {t(revealLabel(!scope))}
  </MenuItem>
}
