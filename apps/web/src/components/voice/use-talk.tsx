import { Suspense, useState, type ReactNode } from 'react'
import { VOICE_JOBS, type VoiceJob } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { lazyWithReload } from '../../lib/lazy-reload'
import { useVoiceReady } from '../../lib/voice/api'
import { openVoice, useVoiceTarget } from '../../lib/voice/target'

const ConnectDialog = lazyWithReload(() => import('./ConnectDialog'))

/**
 * What to open when nobody does these jobs yet; `action` then takes up where the person was
 * stopped. `dialog` belongs outside any form: React bubbles a dialog's submit through its portal.
 */
export function useConnect(needs: readonly VoiceJob[], action: { label: string; run: () => void }): { connect: () => void; dialog: ReactNode } {
  const [open, setOpen] = useState(false)
  return {
    connect: () => setOpen(true),
    dialog: open ? <Suspense fallback={null}><ConnectDialog open onOpenChange={setOpen} needs={needs} action={action} /></Suspense> : null,
  }
}

/** Starts talking to a conversation, or shows what is missing first. */
export function useTalk(key: string): { talk: () => void; /** The microphone is taken by the conversation. */ talking: boolean; dialog: ReactNode } {
  const t = useTranslate()
  const ready = useVoiceReady()
  const talking = useVoiceTarget(key) !== null
  const { connect, dialog } = useConnect(VOICE_JOBS, { label: t('voice.connect.talk'), run: () => openVoice(key) })
  return { talking, dialog, talk: () => { if (ready === false) connect(); else openVoice(key) } }
}
