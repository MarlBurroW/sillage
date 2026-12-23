import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { FastifyInstance } from 'fastify'
import type { Multipart } from '@fastify/multipart'
import { correctTextBodySchema, type TranscriptionDto } from '@sillage/protocol'
import type { SecretStore } from '../../secrets/store.js'
import { projectLexicon, voiceChat, type ChatCall, type Lexicon } from '../../stt/lexicon.js'
import { transcribe } from '../../stt/provider.js'
import { clientFor } from '../../voice/clients.js'
import type { ParakeetService } from '../../voice/parakeet/service.js'
import type { AppContext } from '../context.js'
import { badRequest } from '../errors.js'
import { requireUser } from '../require-user.js'
import { requireReadableProject } from '../../projects/access.js'

const LEXICON_WAIT_MS = 300

/** Recordings written down whole, for a server that takes nothing else and for what a live connection lost (`ws/listen-hub.ts`), and the correction of a dictated text by a chat model. Both profit from the project lexicon (`stt/lexicon.ts`) and current branch, without which proper names come out by ear. Configured in `routes/voice.ts`. */
export function registerSttRoutes(
  app: FastifyInstance,
  ctx: AppContext,
  secrets: SecretStore,
  parakeet: ParakeetService,
): void {
  app.post('/api/stt/transcribe', async (request): Promise<TranscriptionDto> => {
    const user = requireUser(request)

    const file = await request.file()
    if (!file) throw badRequest('no_audio', 'No audio received.')
    const content = await file.toBuffer().catch(() => null)
    if (!content || content.byteLength === 0) {
      throw badRequest('audio_too_large', 'Recording is empty or too large.')
    }

    const client = clientFor(ctx.db, secrets, 'listening')
    // It tells languages apart by itself, and takes no vocabulary.
    if (client.provider === 'parakeet') return { text: await parakeet.transcribe(content) }
    // Two letters or nothing: client input is forwarded to the provider.
    const asked = textField(file.fields, 'language')
    const language = asked && /^[a-z]{2}$/.test(asked) ? asked : undefined
    const { branch, pending } = await vocabulary(textField(file.fields, 'projectId'), user.id, language ?? 'en', voiceChat(ctx.db, secrets))
    // The first one is written by the model, which takes seconds: these words go on without it, and
    // the next ones find it ready.
    const lexicon = await Promise.race([pending, delay(LEXICON_WAIT_MS, null)])

    const text = await transcribe(
      client,
      { content, filename: file.filename || 'speech.wav', mimeType: file.mimetype },
      { prompt: [lexicon?.spoken, branch].filter(Boolean).join(' ') || undefined, terms: glossary(lexicon, branch), language },
    )
    return { text: text.trim() }
  })

  /** Apart from the transcription: a dictation is written live, and corrected once it is whole. Never fails for want of a model, since raw words are preferable to an error. */
  app.post('/api/stt/correct', async (request): Promise<TranscriptionDto> => {
    const user = requireUser(request)
    const { text, language, projectId } = correctTextBodySchema.parse(request.body)
    const chat = voiceChat(ctx.db, secrets)
    if (!chat) return { text }
    const { branch, pending } = await vocabulary(projectId, user.id, language, chat)
    const corrected = await cleanup(chat, text, glossary(await pending, branch)).catch(() => null)
    return { text: corrected ?? text }
  })

  /** What a project calls its things. Its lexicon may still be on its way. */
  async function vocabulary(projectId: string | null | undefined, userId: string, language: string, chat: ChatCall | null): Promise<{ branch: string | null; pending: Promise<Lexicon | null> }> {
    if (!projectId) return { branch: null, pending: Promise.resolve(null) }
    const project = requireReadableProject(ctx.db, projectId, userId, { archived: 'include' })
    return {
      branch: await currentBranch(project.workspacePath),
      pending: chat ? projectLexicon(project, language, chat) : Promise.resolve(null),
    }
  }
}

function textField(fields: Record<string, Multipart | Multipart[] | undefined>, name: string): string | null {
  const field = fields[name]
  const single = Array.isArray(field) ? field[0] : field
  if (!single || single.type !== 'field' || typeof single.value !== 'string') return null
  return single.value || null
}

/** Read `.git/HEAD` directly instead of spawning git on the dictation path. Unreadable branches (missing repository, detached HEAD, worktree) yield null. */
async function currentBranch(workspacePath: string): Promise<string | null> {
  const head = await readFile(join(workspacePath, '.git', 'HEAD'), 'utf8').catch(() => null)
  const match = head ? /^ref: refs\/heads\/(.+)$/m.exec(head.trim()) : null
  return match?.[1] ?? null
}

/** Exact spellings worth restoring. */
function glossary(lexicon: Lexicon | null, branch: string | null): string[] {
  return [...(lexicon?.written ?? []), ...(branch ? [branch] : [])]
}

const CLEANUP_SYSTEM = [
  'You clean up a speech-to-text transcript dictated by a developer to an AI coding',
  'agent. Fix punctuation, restore the exact spelling of technical terms, file names',
  'and identifiers (using the glossary when it applies), and drop filler words and',
  'hesitations. Keep the wording, language and intent exactly as dictated: never',
  'answer the request, expand it, translate it or rephrase it. Reply with the',
  'corrected transcript only.',
].join(' ')

async function cleanup(chat: ChatCall, transcript: string, terms: string[]): Promise<string | null> {
  const prompt = [
    terms.length > 0 ? `Glossary: ${terms.join(', ')}` : null,
    `Transcript:\n${transcript}`,
  ]
    .filter(Boolean)
    .join('\n\n')

  const cleaned = (await chat(CLEANUP_SYSTEM, prompt)).trim()
  // An empty or oversized response indicates the model did something other than
  // correction: fall back to raw transcription.
  if (cleaned.length === 0 || cleaned.length > transcript.length * 3 + 200) return null
  return cleaned
}
