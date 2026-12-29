import { VOICE_PROVIDERS, type VoiceProviderId } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { useUpdateVoice } from '../../lib/voice/api'
import { Banner, ConfirmDialog } from '../ui'

/** The question before a voice provider is disconnected, or the one Sillage installed removed. */
export function DisconnectProvider({ id, open, onOpenChange }: { id: VoiceProviderId; open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useTranslate()
  const update = useUpdateVoice()
  const { name, keyUrl, builtIn } = VOICE_PROVIDERS[id]
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(builtIn ? 'voice.parakeet.remove.title' : 'voice.provider.disconnect.title', { provider: name })}
      confirmLabel={t(builtIn ? 'voice.parakeet.remove' : 'voice.provider.disconnect')}
      tone="critical"
      busy={update.isPending}
      onConfirm={() => update.mutate({ kind: 'disconnect', provider: id }, { onSuccess: () => onOpenChange(false) })}
    >
      <p>{t(builtIn ? 'voice.parakeet.remove.body' : keyUrl ? 'voice.provider.disconnect.body' : 'voice.provider.disconnect.keyless')}</p>
      {update.error instanceof Error ? <Banner>{update.error.message}</Banner> : null}
    </ConfirmDialog>
  )
}
