import { useState } from 'react'
import type { WebhookVerification } from '@sillage/protocol'
import { absoluteHookUrl, useRevealSecret, useRotateWebhook } from '../../lib/automations'
import type { WebhookEditorModel } from './use-webhook-editor'

/** Where a service sends its calls, how each is proven, and the secret behind it: read only when somebody asks. */
export function useWebhookAddress({ task, webhook, settings, patch }: Pick<WebhookEditorModel, 'task' | 'webhook' | 'settings' | 'patch'>) {
  const reveal = useRevealSecret(task.id)
  const rotate = useRotateWebhook(task.id)
  const [secret, setSecret] = useState<string | null>(null)
  const { verification } = settings
  const setKind = (kind: WebhookVerification['kind']) => {
    if (kind === 'none') patch({ verification: { kind } })
    else if (kind === 'token') patch({ verification: { kind, header: verification.kind === 'none' ? 'x-webhook-token' : verification.header } })
    else patch({ verification: { kind, header: 'x-hub-signature-256', algorithm: 'sha256', prefix: 'sha256=' } })
  }
  return {
    url: absoluteHookUrl(webhook.url), verification, setKind,
    /** Once shown. */
    secret,
    reveal: () => reveal.mutate(undefined, { onSuccess: (data) => setSecret(data.secret) }),
    hide: () => setSecret(null),
    /** For whoever takes it elsewhere without having it on screen. */
    take: (then: (secret: string) => void) => { if (secret) then(secret); else reveal.mutate(undefined, { onSuccess: (data) => then(data.secret) }) },
    revealing: reveal.isPending,
    /** The former address and its secret stop at once: always after a question. */
    rotate: (done: () => void) => rotate.mutate(undefined, { onSuccess: (data) => { setSecret(data.secret); done() } }),
    rotating: rotate.isPending,
    error: reveal.error ?? rotate.error,
  }
}
