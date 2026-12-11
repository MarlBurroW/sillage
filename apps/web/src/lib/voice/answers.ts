import type { SpokenLanguage } from '@sillage/protocol'
import { VOCABULARY, type Vocabulary } from './phrases'

/**
 * What a few spoken words mean to Sillage itself. Everything else goes to the agent as it was said:
 * these only cover what cannot wait for it, or what a request in the thread expects in a fixed form.
 */

/** Lower case, no accents nor punctuation: transcriptions vary on all three. */
export function plain(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’']/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

export type VoiceCommand = 'quiet' | 'stop' | 'close'

interface Recognizer {
  commands: Record<VoiceCommand, RegExp>
  /** At the start of an answer, as many times as it is said. */
  yes: RegExp
  no: RegExp
  /** Anywhere after a yes: it is not a plain one. */
  doubt: RegExp
  ordinals: RegExp[]
}

const recognizers = new Map<SpokenLanguage, Recognizer>()

function recognizer(language: SpokenLanguage): Recognizer {
  const known = recognizers.get(language)
  if (known) return known
  // English on top of the language spoken: « stop » and « ok » are everyone's.
  const words = (pick: (vocabulary: Vocabulary) => string) =>
    `(?:${[...new Set([language, 'en'] as const)].map((code) => pick(VOCABULARY[code])).join('|')})`
  const alone = (command: VoiceCommand) => {
    const said = words((vocabulary) => vocabulary[command])
    return new RegExp(`^${said}(?: ${said})*(?: ${words(({ please }) => please)})?$`)
  }
  const made: Recognizer = {
    commands: { quiet: alone('quiet'), stop: alone('stop'), close: alone('close') },
    yes: new RegExp(`^${words(({ yes }) => yes)}(?: ${words(({ yes }) => yes)})*\\b`),
    no: new RegExp(`^${words(({ no }) => no)}\\b`),
    doubt: new RegExp(`\\b${words(({ unless, no }) => `${unless}|${no}`)}\\b`),
    ordinals: VOCABULARY.en.ordinals.map((_, index) => new RegExp(`^${words(({ ordinals }) => ordinals[index]!)}$`)),
  }
  recognizers.set(language, made)
  return made
}

/** Only when it is all that was said: « arrête de tester ça » is for the agent. */
export function voiceCommand(text: string, language: SpokenLanguage): VoiceCommand | null {
  const said = plain(text)
  const { commands } = recognizer(language)
  return (Object.keys(commands) as VoiceCommand[]).find((command) => commands[command].test(said)) ?? null
}

/**
 * Consent to a permission request, null when in doubt: the question is asked again rather than
 * guessed, since what follows may not be undone. « Je l'autorise ? Oui ou non. », which is how it
 * was asked and may come back through a loudspeaker, says both.
 */
export function spokenConsent(text: string, language: SpokenLanguage): boolean | null {
  const said = plain(text)
  const { yes, no, doubt } = recognizer(language)
  if (no.test(said)) return false
  return yes.test(said) && !doubt.test(said.replace(yes, '')) && said.split(' ').length <= 8 ? true : null
}

/**
 * The option someone picked by its name or its number, null for an answer of their own: agents take
 * free text too, and a long sentence says more than the option it mentions.
 */
export function spokenOption(text: string, labels: string[], language: SpokenLanguage): string | null {
  const said = plain(text)
  const named = labels.filter((label) => said === plain(label) || (said.length <= plain(label).length + 25 && ` ${said} `.includes(` ${plain(label)} `)))
  if (named.length === 1) return named[0]!
  const spoken = said.split(' ')
  if (spoken.length > 5) return null
  const numbers = recognizer(language).ordinals.flatMap((ordinal, index) => (spoken.some((word) => ordinal.test(word)) ? [index] : []))
  // « la deuxième option » names one number; « une des deux » names two, and means neither.
  return numbers.length === 1 ? labels[numbers[0]!] ?? null : null
}

/** What Whisper-family models write over noise: they learned it from subtitles. */
const PHANTOMS = new RegExp(`^(?:${[
  'sous titr(?:es|age)\\b.*',
  '.*\\bamara org\\b.*',
  'merci d avoir regarde.*',
  'abonnez vous.*',
  'thanks? (?:you )?for watching.*',
  'please subscribe.*',
  'subtitles by .*',
  'untertitel(?:ung)?\\b.*',
  'vielen dank furs zuschauen.*',
  'subtitulos\\b.*',
  'gracias por ver.*',
  'sottotitoli\\b.*',
  'grazie per (?:la visione|aver guardato).*',
  'ondertitel(?:ing|d)\\b.*',
  'legendas?\\b.*',
  'obrigad[oa] por assistir.*',
  '(?:musique|music|musik|musica|muziek|bruit|noise)',
].join('|')})$`)

/** Words nobody said, to drop before they reach the agent. */
export function isPhantom(text: string): boolean {
  const said = plain(text)
  return said === '' || PHANTOMS.test(said)
}
