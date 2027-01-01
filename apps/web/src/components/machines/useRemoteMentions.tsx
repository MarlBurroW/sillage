import { sessionMentionAt, type MachineFollowed } from '@sillage/protocol'
import { useState, type KeyboardEvent, type RefObject } from 'react'
import { matchCommands, sigilAt, type PickerEntry } from '../../lib/composer-tokens'
import { useTranslate } from '../../lib/i18n'
import { useMachineCommands, type CommandSource } from '../../lib/machine-commands'
import { TokenPicker } from '../chat/TokenPicker'
import { replaceEntity, type EntitySpan } from '../../lib/composer-references'
import { mentionAt, mentionPath, type FileMatchDto, type MentionToken } from '../../lib/files'
import { referenceAgents } from '../../lib/machine-activity'
import { useRemoteFileSearch } from '../../lib/machine-files'
import { useRemoteReferences } from '../../lib/machine-follow'
import { useRemoteFiles } from '../../lib/remote-file-space'
import { matchSessions } from '../../lib/session-references'
import { usePhoneLayout } from '../../lib/viewport'
import { MentionPicker } from '../chat/MentionPicker'
import { SessionChoices } from '../chat/SessionPicker'
import { suggestionField } from '../chat/SuggestionList'
import { Banner } from '../ui'
import { RemoteAgentIcon, remoteAgentLabel } from './RemoteAgent'

type Token = MentionToken & { prefix: '@' | '@@' | '/' }

export function useRemoteMentions(input: RefObject<HTMLTextAreaElement | null>, text: string, spans: EntitySpan[],
  change: (value: string, path?: string, spans?: EntitySpan[]) => void, source?: CommandSource) {
  const t = useTranslate()
  const phone = usePhoneLayout()
  const scope = useRemoteFiles()?.scope
  const [active, hover] = useState(0)
  const [token, show] = useState<Token | null>(null)
  const current = token && text.slice(token.start, token.end) === token.prefix + token.query ? token : null
  const slash = current?.prefix === '/' && !!source
  const suggestions = useMachineCommands(source, slash)
  const commands = slash ? matchCommands(suggestions.commands, current.query) : []
  const sessions = current?.prefix === '@@'
  const book = useRemoteReferences(sessions)
  const canCite = !!book.scope
  const choices = sessions && book.sessions ? matchSessions(book.sessions, current.query, book.scope?.sessionId) : []
  const files = useRemoteFileSearch(scope ?? null, 'mention', current?.prefix === '@' ? current.query : null)
  const count = slash ? commands.length : sessions ? choices.length : files.entries.length
  const index = Math.min(active, Math.max(0, count - 1))
  const suggest = (field: HTMLTextAreaElement) => {
    const caret = field.selectionStart
    if (caret !== field.selectionEnd) return show(null)
    const session = canCite && sessionMentionAt(field.value, caret)
    const file = scope?.projectId && !session && mentionAt(field.value, caret)
    const sigil = source && sigilAt(field.value, caret)
    const next: Token | null = sigil?.sigil === '/' ? { ...sigil, prefix: '/' } : session ? { ...session, prefix: '@@' } : file ? { ...file, prefix: '@' } : null
    if (next?.prefix === current?.prefix && next?.start === current?.start && next?.query === current?.query) return
    show(next)
    hover(0)
  }
  const place = (next: string, caret: number, path?: string, open = false, entities?: EntitySpan[]) => {
    const field = input.current
    if (!current || !field || field.readOnly) return
    change(next, open ? undefined : path, entities)
    show(open && path ? { prefix: '@', query: path, start: current.start, end: caret } : null)
    hover(0)
    field.focus({ preventScroll: true })
    requestAnimationFrame(() => { if (field.value === next) field.setSelectionRange(caret, caret) })
  }
  const pick = (file: FileMatchDto, open = false) => {
    if (!current) return
    const path = mentionPath(file)
    const inserted = '@' + path + (open ? '' : ' ')
    place(text.slice(0, current.start) + inserted + text.slice(current.end), current.start + inserted.length, path, open)
  }
  const command = ({ name }: PickerEntry) => {
    if (!slash) return
    place('/' + name + ' ' + text.slice(current.end), name.length + 2)
  }
  const cite = (row: MachineFollowed) => {
    if (!current || !book.scope || row.projectId !== book.scope.projectId) return
    const next = replaceEntity(text, spans, current, { kind: 'session', id: row.id, title: row.title })
    place(next.text, next.caret, undefined, false, next.spans)
  }
  const handle = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!current || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false
    const { key } = event
    if (key === 'Escape') show(null)
    else if (key === 'ArrowUp' || key === 'ArrowDown') {
      if (count) hover((index + (key === 'ArrowUp' ? -1 : 1) + count) % count)
    } else if (key === 'Enter' || key === 'Tab') {
      if (!count && !(slash ? suggestions.loading : sessions ? book.loading : files.loading)) return false
      if (slash) {
        const entry = commands[index]
        if (entry) command(entry)
      } else if (sessions) {
        const row = choices[index]
        if (row) cite(row)
      } else {
        const file = files.entries[index]
        if (file) pick(file, key === 'Tab' && file.isDirectory)
      }
    } else return false
    event.preventDefault()
    return true
  }
  return {
    suggest, handle, canCite, commands: suggestions.commands.map(row => row.name), close: () => show(null),
    aria: suggestionField(current && count ? index : null),
    picker: current && <div className={phone ? 'px-2' : 'absolute inset-x-0 bottom-full z-30'}>
      {slash ? <>
        {suggestions.more && <Banner tone="caution">{t('machines.commands.partial')}</Banner>}
        <TokenPicker entries={commands} active={index} sigil="/" label={t('command.picker.aria')}
          emptyLabel={t(suggestions.loading ? 'machines.commands.loading' : suggestions.failed ? 'draft.commands.unavailable' : 'command.picker.empty')}
          onPick={command} onHover={hover} />
      </> : sessions ? book.error ? <Banner tone="caution">{book.error.message}</Banner> :
        <SessionChoices sessions={choices} active={index} loading={book.loading} onPick={cite} onHover={hover}
          projectName={() => undefined} agentName={row => remoteAgentLabel(row.agent, referenceAgents(row))}
          icon={(row, size) => <RemoteAgentIcon agent={row.agent} names={referenceAgents(row)} size={size} />} />
        : <MentionPicker files={files.entries} active={index} loading={files.loading} failed={files.failed}
          onPick={file => pick(file)} onOpen={file => pick(file, true)} onHover={hover} />}
    </div>,
  }
}
