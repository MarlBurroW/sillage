import { AudioLines, BookOpen, FileCode, Hash, MessagesSquare, Mic, Paperclip, Plus, Terminal, type LucideIcon } from 'lucide-react'
import type { ReactNode, RefObject } from 'react'
import type { ConversationStatus } from '@sillage/protocol'
import { useTranslate } from '../../lib/i18n'
import { SettingsSurface } from './ComposerSettings'
import { usePhoneLayout } from '../../lib/viewport'
import { Tooltip, TooltipButton } from '../ui/Tooltip'
import { InfoHint } from '../ui/InfoHint'
import { SettingsHeading, SettingsList } from './SettingsPanel'

export type ComposerPrefix = '@' | '@@' | '#' | '/' | '$'

export function prefixAtCaret(node: HTMLTextAreaElement, text: string, prefix: ComposerPrefix) {
  // Commands start the message; preserve the draft as arguments. Other references replace only
  // the selection and retain the caret captured by the textarea while the help panel was open.
  const start = prefix === '/' ? 0 : node.selectionStart
  const end = prefix === '/' ? 0 : node.selectionEnd
  const before = text.slice(0, start)
  const inserted = `${before && !/\s$/.test(before) ? ' ' : ''}${prefix}`
  const next = before + inserted + text.slice(end)
  const caret = start + inserted.length
  return { next, caret }
}

/** `status`, on a phone: its field says alone what a message would do now, without the buttons that do beside a larger one. */
export function useComposerPlaceholder({ disabled, status }: { disabled: boolean; status?: ConversationStatus }): string {
  const t = useTranslate()
  if (disabled) return t('composer.placeholder.readonly')
  return t(status === 'awaiting_input' ? 'composer.placeholder.awaiting' : status === 'running' ? 'composer.placeholder.running' : 'composer.placeholder.write')
}

/** One entry point for attachments and the same suggestions that typing a prefix opens. */
export function ComposerInsert({ inputRef, disabled, project, commands, skills, combinedCommands, onInsert, onAttach, onDictate, onTalk }: {
  inputRef: RefObject<HTMLTextAreaElement | null>
  disabled: boolean
  project: boolean | { files: boolean; sessions: boolean; cards: boolean }
  commands: boolean
  skills: boolean
  combinedCommands: boolean
  onInsert: (prefix: ComposerPrefix) => void
  onAttach?: (() => void) | null
  onDictate?: () => void
  onTalk?: () => void
}) {
  const t = useTranslate()
  const entries: { prefix: ComposerPrefix; label: string; hint: string; icon: LucideIcon }[] = []
  if (project === true || (project && project.files)) entries.push(
    { prefix: '@', label: t('composer.insert.file'), hint: t('composer.insert.fileHint'), icon: FileCode },
  )
  if (project === true || (project && project.sessions)) entries.push(
    { prefix: '@@', label: t('composer.insert.session'), hint: t('composer.insert.sessionHint'), icon: MessagesSquare },
  )
  if (project === true || (project && project.cards)) entries.push(
    { prefix: '#', label: t('composer.insert.card'), hint: t('composer.insert.cardHint'), icon: Hash },
  )
  if (commands) entries.push({ prefix: '/', label: t(combinedCommands ? 'composer.insert.commandsSkills' : 'composer.insert.command'), hint: t('composer.insert.commandHint'), icon: Terminal })
  if (skills) entries.push({ prefix: '$', label: t('composer.insert.skill'), hint: t('composer.insert.skillHint'), icon: BookOpen })
  const title = t('composer.insert.trigger')
  const phone = usePhoneLayout()
  const size = phone ? 17 : 16
  const ink = phone ? undefined : 'shrink-0 text-ink-faint'
  const Lines = phone ? SheetLines : KeyLines
  const row = !phone ? 'set-opt' : 'flex min-h-11 w-full items-center gap-3 rounded-md px-2 text-left text-sm hover:bg-surface-high focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-45'
  return (
    <SettingsSurface label={title} inputRef={inputRef} disabled={disabled} quick
      trigger={
        <TooltipButton type="button" disabled={disabled} aria-label={title} title={title}
          className={phone ? 'composer-tool composer-insert' : 'composer-round'}>
          <Plus size={phone ? 19 : 18} />
        </TooltipButton>
      }
    >
      {(close) => <>
        <SettingsHeading title={title} onClose={() => close()} action={
          <InfoHint label={t('composer.insert.title')}>
            {t('composer.insert.hint')} {t('composer.insert.catalogHint')} {t('composer.insert.historyHint')}
          </InfoHint>
        } />
        <Lines>
          {onAttach !== null && <button type="button" disabled={!onAttach} onClick={() => close(false, onAttach)} className={row}>
            <Paperclip size={size} className={ink} />{t('composer.attach.label')}
          </button>}
          {entries.map(({ prefix, label, hint, icon: Icon }) => phone ? (
            <button key={prefix} type="button" aria-label={label} title={hint} onClick={() => close(false, () => onInsert(prefix))} className={row}>
              <Icon size={size} />{label}
              <code aria-hidden className="ml-auto min-w-6 rounded border border-line bg-surface-high px-1 text-center text-xs leading-5 text-ink-soft">{prefix}</code>
            </button>
          ) : (
            <Tooltip key={prefix} label={hint} side="right">
              <button type="button" aria-label={label} onClick={() => close(false, () => onInsert(prefix))} className={row}>
                <Icon size={size} className={ink} />{label}
                <span aria-hidden="true" className="desk-caps ml-auto"><kbd>{prefix}</kbd></span>
              </button>
            </Tooltip>
          ))}
          {onDictate || onTalk ? <div className="mt-1 border-t border-line pt-1">
            {onDictate ? <button type="button" onClick={() => close(false, onDictate)} className={row}><Mic size={size} className={ink} />{t('composer.dictate.start')}</button> : null}
            {onTalk ? <button type="button" onClick={() => close(false, onTalk)} className={row}><AudioLines size={size} className={ink} />{t('voice.open')}</button> : null}
          </div> : null}
        </Lines>
      </>}
    </SettingsSurface>
  )
}

const SheetLines = ({ children }: { children: ReactNode }) => <div className="min-h-0 overflow-y-auto overscroll-contain px-2 pt-1 pb-[max(0.5rem,var(--sg-safe-bottom))]">{children}</div>
const KeyLines = ({ children }: { children: ReactNode }) => <SettingsList items=".set-opt">{children}</SettingsList>
