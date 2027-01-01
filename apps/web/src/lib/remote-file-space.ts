import type { MachineAttachment, MachineDirectory, MachineFileRef } from '@sillage/protocol'
import { createContext, useContext } from 'react'
import type { FileLookup } from './file-links'
import type { RevealTarget } from './editor-reveal'
import type { RemoteFileScope } from './machine-files'

export type RemoteTab = 'files' | 'git' | 'terminals' | 'actions' | 'preview' | 'agents'
export interface RemotePanelState {
  scope: RemoteFileScope
  device: string
  writable: boolean
  insert?: (text: string) => void
  tabs: RemoteTab[]
  tab: RemoteTab
  choose: (tab: RemoteTab) => void
}

export interface OpenRemoteFile extends MachineFileRef { reveal?: RevealTarget | null }
export type AttachSource = File | (MachineDirectory & { version?: string })
export interface TransferProgress { name: string; done: number; total: number; cancel: () => void }

export const RemoteFileSpace = createContext<{
  scope: RemoteFileScope
  lookup: FileLookup
  open: (file: OpenRemoteFile) => void
  writable: boolean
  manage: boolean
  device: string
} | null>(null)
export const RemoteAttachments = createContext<{
  files: MachineAttachment[]
  add: (sources: AttachSource[]) => void
  remove: (attachment: MachineAttachment) => void
  progress: TransferProgress | null
  issue: string | null
  dismiss: () => void
} | null>(null)

export const useRemoteFiles = () => useContext(RemoteFileSpace)
export const useRemoteAttachments = () => useContext(RemoteAttachments)
