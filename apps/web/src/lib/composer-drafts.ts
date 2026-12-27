import { uuidv4 } from './uuid'
import type { AttachmentDto } from '@sillage/protocol'
import type { CodeCitation } from './code-citations'
import type { EntitySpan } from './composer-references'
import { persistedMap } from './persisted-map'

interface MessageAttempt {
  id: string
  payload: string
}

/** A retry belongs to the failed draft. An edited payload or a successful send starts a new intent. */
export function messageAttempt(previous: MessageAttempt | undefined, payload: unknown[]): MessageAttempt {
  const serialized = JSON.stringify(payload)
  return previous?.payload === serialized ? previous : { id: uuidv4(), payload: serialized }
}

/**
 * Message drafts per conversation. The composer remounts by key on conversation changes; without
 * external memory, switching erased entered text and uploaded attachments without warning. Kept on
 * the device too (`persisted-map`): a phone closes an app left in the background, and a message
 * typed with a thumb must be there days later. An uploaded file does not last as long on the
 * server, which collects those no message took: `missingAttachments` finds them on return.
 */
interface ComposerDraft {
  text: string
  failedAttempt?: MessageAttempt
  attachments: AttachmentDto[]
  /** Paths selected from mention suggestions, distinct from manually typed `@` references. */
  mentions: string[]
  /** Skills selected from suggestions by name. */
  skills: string[]
  /** Lines cited from the editor or a diff, with their comments. Absent in drafts saved before. */
  citations?: CodeCitation[]
  /** Card and session labels in `text`, sent as references. */
  entities?: EntitySpan[]
}

const EMPTY: ComposerDraft = { text: '', attachments: [], mentions: [], skills: [] }

const isList = (value: unknown): value is unknown[] => Array.isArray(value)

const drafts = persistedMap<ComposerDraft>('drafts', {
  maxEntries: 60,
  maxAge: 90 * 24 * 60 * 60 * 1000,
  validate: (stored) => {
    const draft = stored as Partial<ComposerDraft> | null
    if (typeof draft?.text !== 'string' || !isList(draft.attachments) || !isList(draft.mentions) || !isList(draft.skills)) return null
    return draft as ComposerDraft
  },
})

export function readDraft(key: string): ComposerDraft {
  return drafts.get(key) ?? EMPTY
}

export function saveDraft(key: string, draft: ComposerDraft): void {
  // An empty draft is not a draft: retaining it grows the table with every visited conversation and
  // masks fork `initialText`.
  if (draft.text.length === 0 && draft.attachments.length === 0 && !draft.citations?.length) drafts.delete(key)
  else drafts.set(key, draft)
}

/**
 * Files of a draft found again after a restart that the server no longer has. Asked once, for a
 * draft this run did not write; a server out of reach says nothing of them.
 */
export async function missingAttachments(key: string): Promise<string[]> {
  const draft = drafts.get(key)
  if (!draft?.attachments.length || !drafts.restored(key)) return []
  const gone = await Promise.all(draft.attachments.map(({ id }) =>
    // One byte is enough to know: the file itself may weigh megabytes.
    fetch(`/api/attachments/${id}`, { credentials: 'same-origin', headers: { range: 'bytes=0-0' }, cache: 'no-store' })
      .then((response) => { void response.body?.cancel(); return response.status === 404 ? id : null })
      .catch(() => null)))
  return gone.filter((id) => id !== null)
}
