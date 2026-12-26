import type { PermissionOption } from '@sillage/protocol'
import type { MessageKey, useTranslate } from './i18n'

/** Names that only say yes or no, or their kind, as goose's do (`allow_always`). */
const PLAIN = /^(?:allow|approve|accept|yes|reject|deny|refuse|no)(?:[ _](?:once|(always)))?$/i

/** Whether the agent's words say no more than what the choice is. One for once that speaks of always does. */
export function isPlainChoice({ label, scope }: PermissionOption): boolean {
  const said = PLAIN.exec(label)
  return said !== null && !(said[1] && scope === 'once')
}

const WORDS: Record<PermissionOption['behavior'], { once: MessageKey; lasting: MessageKey }> = {
  allow: { once: 'permission.allow', lasting: 'permission.allowAlways' },
  deny: { once: 'permission.deny', lasting: 'permission.denyAlways' },
}

/**
 * An added agent's own choices, as its card words them: allowing once first, refusing once last,
 * and between them what it keeps. A name that says nothing more, or that is one of Sillage's words,
 * reads as what the choice does: "Allow" is never a button that allows for good. Any other stays as
 * the agent wrote it, so that nobody gives more than what they read.
 */
export function ownChoices(options: PermissionOption[], t: ReturnType<typeof useTranslate>): PermissionOption[] {
  const of = (behavior: PermissionOption['behavior'], once: boolean) => options.filter((option) => option.behavior === behavior && (option.scope === 'once') === once)
  const no = of('deny', true)
  // Refusing is always possible, even when the agent does not offer it.
  const refusals = no.length > 0 ? no : [{ id: '', label: 'reject_once', scope: 'once', behavior: 'deny' } as const]
  const ours = [t('permission.allow'), t('permission.deny')]
  const worded = [...of('allow', true), ...of('allow', false), ...of('deny', false), ...refusals].map((option) =>
    isPlainChoice(option) || ours.includes(option.label) ? { ...option, label: t(WORDS[option.behavior][option.scope === 'once' ? 'once' : 'lasting']) } : option)
  return worded.map((option) => (worded.filter(({ label }) => label === option.label).length > 1 ? { ...option, label: `${option.label} (${option.id})` } : option))
}
