import { conversationPath } from '@sillage/protocol'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { TurnCheckpoint } from '../../lib/chat-fold'
import { restoreCheckpoint } from '../../lib/checkpoints'
import { forkConversation } from '../../lib/conversations'
import { useRefreshGit } from '../../lib/git'
import { useTranslate } from '../../lib/i18n'
import { usePhoneLayout } from '../../lib/viewport'
import { Banner, CheckBox, ConfirmDialog } from '../ui'
import { queryKeys } from '../../lib/query-keys'

/**
 * Confirm restoring workspace state before a turn. Files change without the agent knowing, so offer
 * forking immediately before its message: the new agent never saw those files and the original
 * message becomes an editable draft. With `undo`, confirm putting back what the last restoration
 * replaced; no fork then, the agent's view matches that state again.
 */
export function RestoreCheckpointDialog({
  conversationId,
  checkpoint,
  undo = false,
  openerText,
  onClose,
}: {
  conversationId: string
  /** Null when closed. */
  checkpoint: TurnCheckpoint | null
  undo?: boolean
  /** Opening message text reused as the fork draft. */
  openerText: string
  onClose: () => void
}) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const refresh = useRefreshGit(conversationId)
  const [fork, setFork] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Reset on every opening: a checkbox choice for one turn does not apply to the next.
  useEffect(() => {
    if (checkpoint) {
      setFork(false)
      setError(null)
    }
  }, [checkpoint])

  const confirm = async () => {
    if (!checkpoint) return
    setBusy(true)
    setError(null)
    try {
      await restoreCheckpoint(conversationId, checkpoint.key, undo)
      refresh()
      if (fork && !undo) {
        // Cut immediately before the turn message, after its preceding before-snapshot.
        const branch = await forkConversation(conversationId, checkpoint.seq)
        void queryClient.invalidateQueries({ queryKey: queryKeys.conversations.root() })
        onClose()
        navigate(conversationPath(branch), { state: { draft: openerText } })
        return
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : t('checkpoint.restore.error'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ConfirmDialog
      open={checkpoint !== null}
      onOpenChange={(next) => {
        if (!next && !busy) onClose()
      }}
      title={t(undo ? 'checkpoint.undo.confirm.title' : 'checkpoint.restore.confirm.title')}
      confirmLabel={t(undo ? 'checkpoint.undo.confirm.action' : 'checkpoint.restore.confirm.action')}
      tone="critical"
      busy={busy}
      onConfirm={() => void confirm()}
    >
      {undo ? (
        <p>{t('checkpoint.undo.confirm.body')}</p>
      ) : (
        <>
          <p>
            {checkpoint && checkpoint.files.length > 1
              ? t('checkpoint.restore.confirm.body.many', { count: checkpoint.files.length })
              : t('checkpoint.restore.confirm.body.one')}
          </p>
          <p>{t('checkpoint.restore.confirm.kept')}</p>
          <p>{t('checkpoint.restore.confirm.commits')}</p>
        </>
      )}
      {undo ? null : phone ? <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={fork}
          disabled={busy}
          onChange={(event) => setFork(event.target.checked)}
        />
        <span>
          <span className="font-medium">{t('checkpoint.restore.fork.label')}</span>
          <br />
          <span className="text-ink-faint">{t('checkpoint.restore.fork.hint')}</span>
        </span>
      </label> : (
        <CheckBox checked={fork} disabled={busy} onChange={setFork} className="items-start">
          <span className="block font-medium">{t('checkpoint.restore.fork.label')}</span>
          <span className="block text-ink-faint">{t('checkpoint.restore.fork.hint')}</span>
        </CheckBox>
      )}
      {error ? <Banner>{error}</Banner> : null}
    </ConfirmDialog>
  )
}
