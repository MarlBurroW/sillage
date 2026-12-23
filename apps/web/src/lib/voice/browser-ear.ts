import type { SpokenLanguage } from '@sillage/protocol'
import { translate, type MessageKey } from '../i18n'
import { EarError, type Ear } from './ear'

/** What this uses of the browser's `SpeechRecognition`, which TypeScript does not describe. */
interface Recognition {
  lang: string
  continuous: boolean
  interimResults: boolean
  onstart: (() => void) | null
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  stop(): void
  abort(): void
}
type RecognitionClass = new () => Recognition

function recognitionClass(): RecognitionClass | undefined {
  if (typeof window === 'undefined') return undefined
  const { SpeechRecognition, webkitSpeechRecognition } = window as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass }
  return SpeechRecognition ?? webkitSpeechRecognition
}

/** The Desktop app's window has the interface but no service behind it: every attempt fails there. */
export const browserListens = (): boolean => recognitionClass() !== undefined && window.sillageDesktop === undefined

/** Some browsers want a country with the language: the person's own when they list one. */
const REGIONS: Record<SpokenLanguage, string> = { en: 'en-US', fr: 'fr-FR', de: 'de-DE', es: 'es-ES', it: 'it-IT', nl: 'nl-NL', pt: 'pt-PT' }
const regional = (language: SpokenLanguage) => navigator.languages.find((tag) => tag.startsWith(`${language}-`)) ?? REGIONS[language]

/** How long the last words may take. Safari sometimes never says it is over. */
const LAST_WORDS_MS = 3_000
/** Sessions in a row without a word before it stops: browsers end one after a few seconds of silence. */
const SILENT_SESSIONS = 5

const REASONS: Record<string, MessageKey> = {
  'not-allowed': 'composer.dictate.denied',
  'audio-capture': 'composer.dictate.noMicrophone',
}

/**
 * Listens with the browser's own recognition: nothing to set up, and the sound goes to the
 * browser's maker rather than through Sillage. The browser ends its sessions as it likes, after a
 * silence or a minute; another one follows until the person is done.
 */
export class BrowserEar implements Ear {
  private session: Recognition | null = null
  private readonly past: string[] = []
  private present = ''
  private silent = 0
  private failure: EarError | null = null
  private finishing = false
  private closed = false
  private onLost = () => {}
  private onOver = () => {}
  /** Until the browser first listens: the person may be answering its question. */
  private opening: { resolve: () => void; reject: (reason: EarError) => void } | null = null

  constructor(private readonly language: SpokenLanguage, private readonly onWords: (words: string) => void) {}

  open(onLost: () => void): Promise<void> {
    this.onLost = onLost
    return new Promise((resolve, reject) => {
      this.opening = { resolve, reject }
      this.listen()
    })
  }

  release(): void {
    this.session?.stop()
  }

  async finish(): Promise<string> {
    this.finishing = true
    if (this.session) {
      await new Promise<void>((resolve) => {
        this.onOver = resolve
        setTimeout(resolve, LAST_WORDS_MS)
      })
    }
    this.close()
    if (this.failure) throw this.failure
    return this.words()
  }

  close(): void {
    this.closed = true
    this.session?.abort()
    this.session = null
  }

  /** The browser keeps the sound to itself. */
  takeLevel(): number {
    return 0
  }

  private words(): string {
    return [...this.past, this.present].filter(Boolean).join(' ')
  }

  private listen(): void {
    const session = new (recognitionClass()!)()
    // Chrome on Android gives the same words again and again in a continuous session.
    const android = /Android/i.test(navigator.userAgent)
    session.lang = regional(this.language)
    session.interimResults = true
    session.continuous = !android
    let reason: string | null = null
    session.onstart = () => {
      this.opening?.resolve()
      this.opening = null
    }
    session.onresult = ({ results }) => {
      if (this.closed) return
      this.present = readResults(results, android)
      if (this.present) this.silent = 0
      this.onWords(this.words())
    }
    session.onerror = ({ error }) => { reason = error }
    session.onend = () => {
      if (this.session !== session) return
      this.session = null
      this.ended(reason)
    }
    this.session = session
    try {
      session.start()
    } catch {
      this.session = null
      this.ended('aborted')
    }
  }

  private ended(reason: string | null): void {
    if (this.present) this.past.push(this.present)
    this.present = ''
    if (this.closed) return
    const failed = reason !== null && reason !== 'no-speech'
    const words = this.words()
    // Another page took the microphone, or the browser wants a new tap: what was said is worth keeping.
    const interrupted = words !== '' && (reason === 'aborted' || reason === 'not-allowed')
    if (failed && !interrupted) this.failure = new EarError(translate(REASONS[reason] ?? 'composer.dictate.browserFailed'))
    if (this.opening) {
      // It may also end without ever starting, nor saying why.
      this.opening.reject(this.failure ?? new EarError(translate('composer.dictate.browserFailed')))
      this.opening = null
      return
    }
    this.onOver()
    if (this.finishing) return
    if (!failed && ++this.silent < SILENT_SESSIONS) return this.listen()
    if (!failed && !words) this.failure = new EarError(translate('composer.dictate.silent'))
    this.onLost()
  }
}

/** One session's words. On Android each result may repeat the one before with a word more. */
function readResults(results: ArrayLike<ArrayLike<{ transcript: string }>>, repeats: boolean): string {
  const parts: string[] = []
  for (const result of Array.from(results)) {
    const text = result[0]?.transcript.trim()
    if (!text) continue
    const before = parts.at(-1)
    if (repeats && before && text.toLowerCase().startsWith(before.toLowerCase())) parts.pop()
    parts.push(text)
  }
  return parts.join(' ')
}
